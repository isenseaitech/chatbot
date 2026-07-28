// One-off script: chunk data/knowledge/*.md, embed each chunk, write the single
// shared data/embeddings.json. Not run automatically — run manually when docs
// change. The embedding model is independent of the chat/voice provider you pick
// at runtime; it just needs the query embedded with the same model, which the
// route reads from the file's `provider` field.
//
//   npm run build-embeddings            # embed with Gemini (default)
//   npm run build-embeddings -- openai  # embed with OpenAI
//
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";

// Load env from .env.local (falls back to .env).
dotenv.config({ path: ".env.local" });
dotenv.config();

const PROVIDER = (process.argv[2] || process.env.PROVIDER || "gemini").toLowerCase();
if (PROVIDER !== "openai" && PROVIDER !== "gemini") {
  console.error(`Unknown provider "${PROVIDER}". Use "openai" or "gemini".`);
  process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const KNOWLEDGE_DIR = path.join(ROOT, "data", "knowledge");
const OUT_FILE = path.join(ROOT, "data", "embeddings.json");

const OPENAI_EMBED_MODEL = "text-embedding-3-small";
const GEMINI_EMBED_MODEL = "gemini-embedding-001";

// ~300-500 tokens per chunk. Tokens are approximated as words / 0.75 (roughly
// 1.33 tokens per word for English prose).
const TARGET_TOKENS = 400;
const OVERLAP_TOKENS = 50;
const WORDS_PER_CHUNK = Math.round(TARGET_TOKENS * 0.75); // ~300 words
const OVERLAP_WORDS = Math.round(OVERLAP_TOKENS * 0.75); // ~38 words
const MAX_WORDS = Math.round(WORDS_PER_CHUNK * 1.6); // hard cap before force-splitting

const isHeading = (line) => /^#{1,6}\s/.test(line);
// A new answerable unit: a numbered FAQ item ("12. ...") or a "Q:"/"Question" line.
const isQAStart = (line) => /^\s*(\d{1,3}[.)]\s+\S|Q\s*[:.]|Question\b)/i.test(line);
const words = (s) => s.split(/\s+/).filter(Boolean).length;

/** Fallback: overlapping word windows for an oversized single segment. */
function windowSplit(text) {
  const w = text.split(/\s+/).filter(Boolean);
  const step = WORDS_PER_CHUNK - OVERLAP_WORDS;
  const out = [];
  for (let s = 0; s < w.length; s += step) {
    out.push(w.slice(s, s + WORDS_PER_CHUNK).join(" "));
    if (s + WORDS_PER_CHUNK >= w.length) break;
  }
  return out;
}

/**
 * Structure-aware chunking. Splits the markdown into segments at heading and
 * Q&A boundaries so a single FAQ (or policy subsection) is never cut in half,
 * then packs adjacent segments up to the target size. Each chunk is prefixed
 * with the heading trail it lives under, so retrieval keeps its context.
 */
function chunkText(text) {
  const lines = text.split(/\r?\n/);
  // 1) Break into segments; a segment begins at a heading or a Q&A marker.
  const segments = [];
  let buf = [];
  const flush = () => {
    const s = buf.join("\n").trim();
    if (s) segments.push(s);
    buf = [];
  };
  for (const line of lines) {
    if (isHeading(line) || isQAStart(line)) flush();
    buf.push(line);
  }
  flush();

  // 2) Pack segments into chunks, tracking the current heading trail.
  const chunks = [];
  const trail = []; // [{level, text}]
  let cur = [];
  let curWords = 0;

  // The heading trail is kept as its own field (not glued onto the body) so the
  // chat route can cite the section without re-parsing the chunk text.
  const trailStr = () => trail.map((h) => h.text).join(" › ");

  const emit = () => {
    const bodyText = cur.join("\n\n").trim();
    if (!bodyText) return;
    chunks.push({ heading: trailStr(), text: bodyText });
    cur = [];
    curWords = 0;
  };

  const addBody = (body) => {
    const text = body.trim();
    if (!text) return;
    const segWords = words(text);
    if (segWords > MAX_WORDS) {
      emit();
      const h = trailStr();
      for (const w of windowSplit(text)) chunks.push({ heading: h, text: w });
      return;
    }
    if (curWords + segWords > WORDS_PER_CHUNK && curWords > 0) emit();
    cur.push(text);
    curWords += segWords;
  };

  for (const seg of segments) {
    const segLines = seg.split("\n");
    const firstLine = segLines[0];
    if (isHeading(firstLine)) {
      // A heading starts a fresh chunk and updates the trail. Any body text that
      // shares this segment (heading directly followed by a paragraph/table) is
      // kept and emitted under the new trail.
      const level = (firstLine.match(/^#+/) || ["#"])[0].length;
      const title = firstLine.replace(/^#+\s*/, "").trim();
      emit();
      while (trail.length && trail[trail.length - 1].level >= level) trail.pop();
      if (title) trail.push({ level, text: title });
      addBody(segLines.slice(1).join("\n"));
      continue;
    }
    addBody(seg);
  }
  emit();

  return chunks.filter((c) => c.text.trim().length > 0);
}

/** Returns embeddings for the chunk texts, in order, for the chosen provider. */
async function embedAll(texts) {
  if (PROVIDER === "gemini") {
    if (!process.env.GEMINI_API_KEY) {
      console.error("Missing GEMINI_API_KEY. Set it in .env.local first.");
      process.exit(1);
    }
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const out = [];
    for (const text of texts) {
      const res = await ai.models.embedContent({
        model: GEMINI_EMBED_MODEL,
        contents: text,
      });
      out.push(res.embeddings?.[0]?.values ?? []);
    }
    return out;
  }

  if (!process.env.OPENAI_API_KEY) {
    console.error("Missing OPENAI_API_KEY. Set it in .env.local first.");
    process.exit(1);
  }
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const out = [];
  const BATCH = 100; // the API accepts an array of inputs per call
  for (let i = 0; i < texts.length; i += BATCH) {
    const res = await openai.embeddings.create({
      model: OPENAI_EMBED_MODEL,
      input: texts.slice(i, i + BATCH),
    });
    res.data.forEach((d) => out.push(d.embedding));
  }
  return out;
}

async function main() {
  if (!fs.existsSync(KNOWLEDGE_DIR)) {
    console.error(`Knowledge dir not found: ${KNOWLEDGE_DIR}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(KNOWLEDGE_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort();

  if (files.length === 0) {
    console.error("No .md files found in data/knowledge.");
    process.exit(1);
  }

  const pending = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(KNOWLEDGE_DIR, file), "utf-8");
    const chunks = chunkText(raw);
    chunks.forEach((c) =>
      pending.push({ source: file, heading: c.heading, text: c.text })
    );
    console.log(`  ${file}: ${chunks.length} chunk(s)`);
  }

  const model = PROVIDER === "gemini" ? GEMINI_EMBED_MODEL : OPENAI_EMBED_MODEL;
  console.log(`Embedding ${pending.length} chunk(s) with ${model}…`);

  // Embed the heading trail together with the body so section context sharpens
  // retrieval, but persist them separately for citation.
  const vectors = await embedAll(
    pending.map((c) => (c.heading ? `${c.heading}\n\n${c.text}` : c.text))
  );
  const chunks = pending.map((c, i) => ({
    source: c.source,
    heading: c.heading,
    text: c.text,
    embedding: vectors[i],
  }));

  // Self-describing: record which model built the set so the route can embed
  // queries the same way.
  const out = { provider: PROVIDER, model, chunks };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out));
  console.log(`Wrote ${chunks.length} embeddings to ${path.relative(ROOT, OUT_FILE)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
