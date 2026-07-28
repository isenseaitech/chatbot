import { GoogleGenAI, Modality } from "@google/genai";

export const runtime = "nodejs";

const LIVE_MODEL = "gemini-live-2.5-flash-preview";

export async function POST() {
  if (!process.env.GEMINI_API_KEY) {
    return new Response("GEMINI_API_KEY is not set", { status: 500 });
  }

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    // Short-lived, single-use token scoped to the Live API. The browser connects
    // with this token instead of the raw API key.
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        liveConnectConstraints: {
          model: LIVE_MODEL,
          config: { responseModalities: [Modality.AUDIO] },
        },
      },
    });

    if (!token.name) {
      return new Response("Failed to mint Gemini token", { status: 502 });
    }

    return Response.json({ token: token.name, model: LIVE_MODEL });
  } catch (err) {
    console.error("[gemini-token] error:", err);
    return new Response("Failed to mint Gemini live token", { status: 502 });
  }
}
