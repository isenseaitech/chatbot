import { loadEmbeddings, retrieve } from "@/lib/embeddings";
import {
  embedQuery,
  streamChat,
  isChatProvider,
  type ChatProvider,
} from "@/lib/server-chat";

export const runtime = "nodejs";

// One shared knowledge base, loaded once at module init — not per request. The
// query is embedded with the model that built it (KB.provider), which is
// independent of the chat/voice provider the user picked.
const KB = loadEmbeddings();

const MAX_TURNS = 12; // cap on history sent to the model
const TOP_K = 5;
// gemini-embedding-001 scores relevant Q&A matches around 0.65–0.80 (lower than
// OpenAI's text-embedding-3-small), so use a gentler floor for the Gemini index
// to avoid dropping genuinely on-topic chunks. Kept stricter for OpenAI.
const SIMILARITY_THRESHOLD = KB.provider === "gemini" ? 0.6 : 0.75;

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

type Source = { doc: string; section: string | null; score: number };

// Human-readable names for the knowledge-base files, used in citations.
const DOC_NAMES: Record<string, string> = {
  "hr-policy-manual.md": "HR Policy Manual",
  "hr-faqs.md": "HR FAQs",
  "hr-helpline-queries-1.md": "HR Helpline Queries (Set 1)",
  "hr-helpline-queries-2.md": "HR Helpline Queries (Set 2)",
  "employee-benefits.md": "Employee Benefits",
};
const docName = (src: string) => DOC_NAMES[src] ?? src.replace(/\.md$/, "");

// Drop the top-level title (which just echoes the document) from the heading
// trail so a citation shows the meaningful sub-section, or nothing. Also drop
// short all-alpha stubs like "HOW"/"WHAT" that OCR split off from headings such
// as "HOW TO APPLY", while keeping tokens with digits (e.g. "13.2").
function sectionOf(heading?: string): string | null {
  if (!heading) return null;
  const parts = heading
    .split(" › ")
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(1) // drop the document title
    .filter((p) => !/^[A-Za-z]{1,4}$/.test(p));
  return parts.length > 0 ? parts.join(" › ") : null;
}

const BASE_SYSTEM_PROMPT = `You are the UBL Helpdesk Chatbot, a helpful HR helpdesk
assistant for UBL (United Bank Limited) employees. You answer questions about HR
policies, employee benefits, leave, offboarding/settlement, and other HR helpline
topics, based on UBL's official HR documents.

Answer clearly and concisely, in a professional and supportive tone. Prefer the
provided context and cite the relevant policy or FAQ when helpful. If the answer
is not covered by the provided context, say you don't have that information and
suggest the employee contact the HR helpline, rather than guessing. Do not invent
policy details, amounts, or dates.`;

function buildSystemPrompt(context: string | null): string {
  if (!context) return BASE_SYSTEM_PROMPT;
  return `${BASE_SYSTEM_PROMPT}

Use the following context from the knowledge base to answer the user's latest
question. Prefer this context over prior assumptions.

--- CONTEXT ---
${context}
--- END CONTEXT ---`;
}

export async function POST(req: Request) {
  let messages: ChatMessage[];
  let provider: ChatProvider = "openai";
  try {
    const body = await req.json();
    messages = Array.isArray(body?.messages) ? body.messages : [];
    if (isChatProvider(body?.provider)) provider = body.provider;
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }

  // Cap history to the last ~10-12 turns.
  const history = messages.slice(-MAX_TURNS);
  const latestUser = [...history].reverse().find((m) => m.role === "user");

  if (!latestUser) {
    return new Response("No user message provided", { status: 400 });
  }

  // Embed the latest user message with the KB's embedding model and retrieve.
  let context: string | null = null;
  const sources: Source[] = [];
  if (KB.chunks.length > 0) {
    try {
      const queryEmbedding = await embedQuery(KB.provider, latestUser.content);
      const matches = retrieve(queryEmbedding, KB.chunks, {
        topK: TOP_K,
        threshold: SIMILARITY_THRESHOLD,
      });
      if (matches.length > 0) {
        context = matches
          .map((m) => {
            const label = docName(m.source);
            const section = sectionOf(m.heading);
            const cite = section ? `${label} — ${section}` : label;
            return `[Source: ${cite}]\n${m.text}`;
          })
          .join("\n\n");

        // A deduped, human-readable citation list for the UI.
        const seen = new Set<string>();
        for (const m of matches) {
          const section = sectionOf(m.heading);
          const key = `${m.source}|${section ?? ""}`;
          if (seen.has(key)) continue;
          seen.add(key);
          sources.push({
            doc: docName(m.source),
            section,
            score: Math.round(m.score * 100) / 100,
          });
        }
      }
    } catch (err) {
      console.error("[chat] retrieval failed:", err);
      // Fall through with no context rather than failing the request.
    }
  }

  const systemPrompt = buildSystemPrompt(context);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const token of streamChat(provider, systemPrompt, history)) {
          controller.enqueue(encoder.encode(token));
        }
      } catch (err) {
        console.error("[chat] stream error:", err);
        controller.enqueue(
          encoder.encode("\n\n(The assistant was interrupted. Please try again.)")
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache",
      // Disable proxy/CDN buffering so chunks reach the client as they're sent.
      "X-Accel-Buffering": "no",
      // Citations for the answer. URI-encoded JSON so the header stays ASCII
      // even though sections contain "›" and other non-latin1 characters.
      "X-Sources": encodeURIComponent(JSON.stringify(sources)),
    },
  });
}
