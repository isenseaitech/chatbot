export const runtime = "nodejs";

// Realtime session settings. The client connects with the returned ephemeral
// secret, never the raw API key.
const REALTIME_MODEL = "gpt-4o-realtime-preview";
const REALTIME_VOICE = "alloy";

export async function POST() {
  if (!process.env.OPENAI_API_KEY) {
    return new Response("OPENAI_API_KEY is not set", { status: 500 });
  }

  try {
    const res = await fetch("https://api.openai.com/v1/realtime/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: REALTIME_MODEL, voice: REALTIME_VOICE }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("[openai-token] mint failed:", detail);
      return new Response("Failed to mint OpenAI realtime token", { status: 502 });
    }

    const data = await res.json();
    return Response.json({
      token: data.client_secret?.value,
      model: REALTIME_MODEL,
      voice: REALTIME_VOICE,
    });
  } catch (err) {
    console.error("[openai-token] error:", err);
    return new Response("Failed to mint OpenAI realtime token", { status: 502 });
  }
}
