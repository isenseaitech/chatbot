"use client";

import { useEffect, useRef, useState } from "react";
import { PanelLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChatMessage, type Message } from "@/components/chat-message";
import { Sidebar } from "@/components/sidebar";
import { Composer } from "@/components/composer";
import { Greeting } from "@/components/greeting";
import { VoiceOverlay } from "@/components/voice-overlay";
import { useChats } from "@/lib/use-chats";
import { createSmoothPrinter } from "@/lib/typewriter";
import { useChatProvider, useVoiceProvider } from "@/lib/use-settings";
import { useVoiceSession } from "@/lib/use-voice-session";

let idCounter = 0;
const nextId = () => `m${idCounter++}`;

const SUGGESTIONS = [
  "What is the notice period for resignation?",
  "How many annual leaves am I entitled to?",
  "What medical benefits does UBL offer?",
  "How do I apply for staff house finance?",
];

export function Chat() {
  const {
    threads,
    activeId,
    active,
    newChat,
    selectChat,
    updateActiveMessages,
    setActiveTitle,
  } = useChats();

  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const { chatProvider, setChatProvider } = useChatProvider();
  const { provider: voiceProvider, setProvider: setVoiceProvider } =
    useVoiceProvider();
  const voice = useVoiceSession(voiceProvider);

  const messages = active.messages;
  const isEmpty = messages.length === 0;

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  async function startVoice() {
    setVoiceOpen(true);
    await voice.start();
  }
  function endVoice() {
    voice.stop();
    setVoiceOpen(false);
  }

  async function send(raw?: string) {
    const text = (raw ?? input).trim();
    if (!text || isStreaming) return;

    const userMsg: Message = { id: nextId(), role: "user", content: text };
    const assistantMsg: Message = { id: nextId(), role: "assistant", content: "" };
    const history = [...messages, userMsg];

    updateActiveMessages(() => [...history, assistantMsg]);
    setActiveTitle(text.length > 48 ? `${text.slice(0, 48)}…` : text);
    setInput("");
    setIsStreaming(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: chatProvider,
          messages: history.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      if (!res.ok || !res.body) throw new Error(`Request failed: ${res.status}`);

      // Citations travel in a response header (computed before streaming starts).
      // Attach them now; the printer's updates below spread the message and keep them.
      try {
        const raw = res.headers.get("X-Sources");
        const parsed = raw ? JSON.parse(decodeURIComponent(raw)) : [];
        if (Array.isArray(parsed) && parsed.length > 0) {
          updateActiveMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsg.id ? { ...m, sources: parsed } : m
            )
          );
        }
      } catch {
        // Non-fatal: just render the answer without citations.
      }

      // Smooth the reveal so OpenAI (many tiny chunks) and Gemini (few large
      // chunks) look identical while typing.
      const printer = createSmoothPrinter((textSoFar) =>
        updateActiveMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsg.id ? { ...m, content: textSoFar } : m
          )
        )
      );

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          printer.push(decoder.decode(value, { stream: true }));
        }
        await printer.done();
      } catch (streamErr) {
        printer.cancel();
        throw streamErr;
      }
    } catch (err) {
      console.error("[chat] send failed:", err);
      updateActiveMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsg.id
            ? {
                ...m,
                content:
                  "We couldn't reach the assistant just now. Please try again.",
              }
            : m
        )
      );
    } finally {
      setIsStreaming(false);
    }
  }

  const sidebar = (
    <Sidebar
      threads={threads}
      activeId={activeId}
      chatProvider={chatProvider}
      voiceProvider={voiceProvider}
      onNewChat={() => {
        newChat();
        setMobileNav(false);
      }}
      onSelect={(id) => {
        selectChat(id);
        setMobileNav(false);
      }}
      onChatProviderChange={setChatProvider}
      onVoiceProviderChange={setVoiceProvider}
    />
  );

  return (
    <div className="flex h-dvh overflow-hidden">
      {/* Desktop sidebar */}
      <aside className="hidden w-72 border-r border-sidebar-border md:block">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {mobileNav && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-foreground/25 backdrop-blur-sm"
            onClick={() => setMobileNav(false)}
          />
          <aside className="absolute left-0 top-0 h-full w-72 border-r border-sidebar-border shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileNav(false)}
              aria-label="Close menu"
              className="absolute right-2 top-3 z-10 rounded-md p-1.5 text-muted-foreground hover:bg-accent"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      {/* Main pane */}
      <main className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 px-4 md:px-6">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="md:hidden"
            aria-label="Open menu"
            onClick={() => setMobileNav(true)}
          >
            <PanelLeft />
          </Button>
          <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground md:hidden">
            UBL Helpdesk
          </span>
        </header>

        {isEmpty ? (
          <div className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
            <div className="relative w-full max-w-xl">
              {/* Engraved seal watermark behind the greeting */}
              <div className="seal-engraving pointer-events-none absolute left-1/2 top-0 -z-10 h-64 w-64 -translate-x-1/2 -translate-y-20 rounded-full opacity-70 [mask-image:radial-gradient(circle,black,transparent_68%)]" />
              <Greeting />
              <div className="mt-8">
                <Composer
                  value={input}
                  onChange={setInput}
                  onSend={() => send()}
                  onStartVoice={startVoice}
                  isStreaming={isStreaming}
                  autoFocus
                />
              </div>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-ring/40 hover:text-foreground"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div ref={scrollRef} className="flex-1 overflow-y-auto">
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6">
                {messages.map((m) => (
                  <ChatMessage key={m.id} message={m} />
                ))}
              </div>
            </div>
            <div className="px-4 pb-4">
              <div className="mx-auto w-full max-w-2xl">
                <Composer
                  value={input}
                  onChange={setInput}
                  onSend={() => send()}
                  onStartVoice={startVoice}
                  isStreaming={isStreaming}
                />
                <p className="mt-2 text-center font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Demo · not saved · resets on refresh
                </p>
              </div>
            </div>
          </>
        )}

        {voiceOpen && (
          <VoiceOverlay
            provider={voiceProvider}
            state={voice.state}
            inputLevel={voice.inputLevel}
            outputLevel={voice.outputLevel}
            error={voice.error}
            partialTranscript={voice.partialTranscript}
            botText={voice.botText}
            muted={voice.muted}
            onToggleMute={voice.toggleMute}
            onEnd={endVoice}
          />
        )}
      </main>
    </div>
  );
}
