import { getOpenAI, CHAT_MODEL, EMBEDDING_MODEL } from "@/lib/openai";
import { getGemini, GEMINI_CHAT_MODEL, GEMINI_EMBED_MODEL } from "@/lib/gemini";

export type ChatProvider = "openai" | "gemini";

export type ChatTurn = { role: "user" | "assistant"; content: string };

export function isChatProvider(v: unknown): v is ChatProvider {
  return v === "openai" || v === "gemini";
}

/** Embed a query with the same provider that will answer, so it matches that provider's chunk vectors. */
export async function embedQuery(
  provider: ChatProvider,
  text: string
): Promise<number[]> {
  if (provider === "gemini") {
    const res = await getGemini().models.embedContent({
      model: GEMINI_EMBED_MODEL,
      contents: text,
    });
    return res.embeddings?.[0]?.values ?? [];
  }
  const res = await getOpenAI().embeddings.create({
    model: EMBEDDING_MODEL,
    input: text,
  });
  return res.data[0].embedding;
}

/** Stream an answer token-by-token, normalizing both providers to a string generator. */
export async function* streamChat(
  provider: ChatProvider,
  systemPrompt: string,
  history: ChatTurn[]
): AsyncGenerator<string> {
  if (provider === "gemini") {
    const stream = await getGemini().models.generateContentStream({
      model: GEMINI_CHAT_MODEL,
      contents: history.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      config: { systemInstruction: systemPrompt },
    });
    for await (const chunk of stream) {
      if (chunk.text) yield chunk.text;
    }
    return;
  }

  const completion = await getOpenAI().chat.completions.create({
    model: CHAT_MODEL,
    stream: true,
    messages: [
      { role: "system", content: systemPrompt },
      ...history.map((m) => ({ role: m.role, content: m.content })),
    ],
  });
  for await (const chunk of completion) {
    const token = chunk.choices[0]?.delta?.content;
    if (token) yield token;
  }
}
