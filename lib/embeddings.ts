import fs from "node:fs";
import path from "node:path";

export type EmbeddedChunk = {
  source: string;
  /** The markdown heading trail this chunk lives under, e.g. "Leave › 15.5 Casual Leave". */
  heading?: string;
  text: string;
  embedding: number[];
};

export type Match = {
  source: string;
  heading?: string;
  text: string;
  score: number;
};

/**
 * The knowledge base is ONE shared set of embeddings — independent of which
 * chat/voice provider is selected. The file records which embedding model built
 * it, because a query must be embedded with that same model to be comparable.
 */
export type KnowledgeBase = {
  provider: "openai" | "gemini";
  chunks: EmbeddedChunk[];
};

/**
 * Load the single precomputed knowledge base once. Called at module level in the
 * chat route so the file is not re-read per request. Tolerates the legacy bare-
 * array format (treated as OpenAI).
 */
export function loadEmbeddings(): KnowledgeBase {
  const file = path.join(process.cwd(), "data", "embeddings.json");
  if (!fs.existsSync(file)) {
    console.warn(
      "[embeddings] data/embeddings.json not found. Run `npm run build-embeddings` (retrieval disabled until then)."
    );
    return { provider: "openai", chunks: [] };
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
  if (Array.isArray(parsed)) {
    return { provider: "openai", chunks: parsed as EmbeddedChunk[] };
  }
  return {
    provider: parsed.provider === "gemini" ? "gemini" : "openai",
    chunks: (parsed.chunks ?? []) as EmbeddedChunk[],
  };
}

/** Cosine similarity between two equal-length vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Return the top-k chunks whose similarity to `queryEmbedding` clears
 * `threshold`, sorted most-similar first.
 */
export function retrieve(
  queryEmbedding: number[],
  chunks: EmbeddedChunk[],
  { topK = 4, threshold = 0.75 }: { topK?: number; threshold?: number } = {}
): Match[] {
  return chunks
    .map((c) => ({
      source: c.source,
      heading: c.heading,
      text: c.text,
      score: cosineSimilarity(queryEmbedding, c.embedding),
    }))
    .filter((m) => m.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
