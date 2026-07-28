import OpenAI from "openai";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const CHAT_MODEL = "gpt-4o-mini";
export const TRANSCRIBE_MODEL = "whisper-1";

let client: OpenAI | null = null;

/**
 * Lazily construct the OpenAI client. Kept lazy so importing this module (e.g.
 * during `next build` page-data collection) doesn't throw when the key is unset.
 */
export function getOpenAI(): OpenAI {
  if (!client) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is not set.");
    }
    client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return client;
}
