// OCR the scanned "UBL Employee Benefits E-Book" using Gemini Vision.
// scripts/extract_knowledge.py rasterizes its pages to data/_benefits_pages/*.png;
// this reads each page image, asks Gemini to transcribe it to clean markdown
// (preserving headings and tables), and writes data/knowledge/employee-benefits.md.
//
//   node scripts/ocr-benefits.mjs
//
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config({ path: ".env.local" });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const IMG_DIR = path.join(ROOT, "data", "_benefits_pages");
const OUT_FILE = path.join(ROOT, "data", "knowledge", "employee-benefits.md");
const MODEL = process.env.GEMINI_OCR_MODEL || "gemini-flash-latest";

if (!process.env.GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY. Set it in .env or .env.local first.");
  process.exit(1);
}
if (!fs.existsSync(IMG_DIR)) {
  console.error(`No page images at ${IMG_DIR}. Run: python scripts/extract_knowledge.py`);
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const PROMPT = `You are transcribing one page of the "UBL Employee Benefits" handbook.
Extract ALL readable text from this page as clean GitHub-flavored markdown.
Rules:
- Preserve structure: use ## / ### for section titles, bullet lists for lists,
  and markdown tables for any tabular data (benefit grids, eligibility, amounts).
- Keep numbers, amounts, grades, and eligibility rules exactly as shown.
- Do NOT invent or summarize; transcribe only what is visible.
- Ignore decorative graphics, page numbers, headers/footers, and cover art.
- If the page has no meaningful text (pure cover/graphic), output exactly: [NO_TEXT]`;

async function ocrPage(file) {
  const data = fs.readFileSync(path.join(IMG_DIR, file)).toString("base64");
  const res = await ai.models.generateContent({
    model: MODEL,
    contents: [
      { inlineData: { mimeType: "image/png", data } },
      { text: PROMPT },
    ],
  });
  return (res.text || "").trim();
}

async function main() {
  const files = fs.readdirSync(IMG_DIR).filter((f) => f.endsWith(".png")).sort();
  if (files.length === 0) {
    console.error("No PNG pages found to OCR.");
    process.exit(1);
  }
  console.log(`OCR ${files.length} page(s) with ${MODEL}…`);

  const parts = ["# UBL Employee Benefits\n"];
  for (let i = 0; i < files.length; i++) {
    let text = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        text = await ocrPage(files[i]);
        break;
      } catch (err) {
        if (attempt === 3) throw err;
        console.warn(`  page ${i + 1}: retry ${attempt} (${err.message})`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    if (text && text !== "[NO_TEXT]") {
      parts.push(text);
      console.log(`  page ${i + 1}/${files.length}: ${text.length} chars`);
    } else {
      console.log(`  page ${i + 1}/${files.length}: (no text)`);
    }
  }

  fs.writeFileSync(OUT_FILE, parts.join("\n\n") + "\n");
  console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} (${parts.length - 1} page section(s))`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
