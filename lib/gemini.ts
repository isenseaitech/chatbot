import { GoogleGenAI } from "@google/genai";

// Auto-updated alias so it doesn't go stale (currently Gemini 3.5 Flash).
export const GEMINI_CHAT_MODEL = "gemini-flash-latest";
export const GEMINI_EMBED_MODEL = "gemini-embedding-001";

let client: GoogleGenAI | null = null;

/**
 * Lazily construct the Gemini client. Kept lazy so importing this module (e.g.
 * during `next build`) doesn't throw when the key is unset.
 */
export function getGemini(): GoogleGenAI {
  if (!client) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error("GEMINI_API_KEY is not set.");
    }
    client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return client;
}
