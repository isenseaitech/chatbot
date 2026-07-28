"use client";

import { useEffect, useState } from "react";

export type Provider = "openai" | "gemini";

function usePersistedProvider(key: string, fallback: Provider) {
  const [provider, setProviderState] = useState<Provider>(fallback);

  useEffect(() => {
    const saved = localStorage.getItem(key);
    if (saved === "openai" || saved === "gemini") setProviderState(saved);
  }, [key]);

  const setProvider = (next: Provider) => {
    setProviderState(next);
    localStorage.setItem(key, next);
  };

  return [provider, setProvider] as const;
}

/** Provider used for text chat (embeddings + completion). Persisted separately. */
export function useChatProvider() {
  const [chatProvider, setChatProvider] = usePersistedProvider(
    "chat-provider",
    "openai"
  );
  return { chatProvider, setChatProvider };
}

/** Provider used for the speech-to-speech voice session. Persisted separately. */
export function useVoiceProvider() {
  const [provider, setProvider] = usePersistedProvider("voice-provider", "gemini");
  return { provider, setProvider };
}
