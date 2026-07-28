"use client";

import { useMemo, useState } from "react";
import type { Message } from "@/components/chat-message";

export type Thread = {
  id: string;
  title: string;
  messages: Message[];
  createdAt: number;
};

// Module-level counter (not Date/random) so server and client agree on ids.
let seq = 0;
const newId = () => `t${seq++}`;

function createThread(): Thread {
  return { id: newId(), title: "", messages: [], createdAt: Date.now() };
}

/**
 * Session-only conversation threads. No persistence — everything lives in React
 * state and is gone on refresh, by design. Powers the sidebar's history list.
 */
export function useChats() {
  const first = useMemo(() => createThread(), []);
  const [threads, setThreads] = useState<Thread[]>([first]);
  const [activeId, setActiveId] = useState(first.id);

  const active = threads.find((t) => t.id === activeId) ?? threads[0];

  function newChat() {
    // Don't stack empty drafts — reuse the current one if it's untouched.
    const current = threads.find((t) => t.id === activeId);
    if (current && current.messages.length === 0) return;
    const t = createThread();
    setThreads((prev) => [t, ...prev]);
    setActiveId(t.id);
  }

  function selectChat(id: string) {
    setActiveId(id);
  }

  function updateActiveMessages(updater: (prev: Message[]) => Message[]) {
    setThreads((prev) =>
      prev.map((t) =>
        t.id === activeId ? { ...t, messages: updater(t.messages) } : t
      )
    );
  }

  function setActiveTitle(title: string) {
    setThreads((prev) =>
      prev.map((t) => (t.id === activeId && !t.title ? { ...t, title } : t))
    );
  }

  return {
    threads,
    activeId,
    active,
    newChat,
    selectChat,
    updateActiveMessages,
    setActiveTitle,
  };
}
