"use client";

import { useEffect, useRef } from "react";
import { ArrowUp, AudioLines, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function Composer({
  value,
  onChange,
  onSend,
  onStartVoice,
  isStreaming,
  autoFocus = false,
  placeholder = "Ask about HR policies, benefits, or leave…",
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStartVoice: () => void;
  isStreaming: boolean;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Grow with content, up to a ceiling.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  }, [value]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  }

  const hasText = value.trim().length > 0;

  return (
    <div className="flex items-end gap-2 rounded-2xl border border-input bg-card p-2 shadow-sm transition-shadow focus-within:border-ring/40 focus-within:shadow-md">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        placeholder={placeholder}
        className="max-h-44 flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
      />

      {hasText ? (
        <Button
          type="button"
          size="icon"
          onClick={onSend}
          disabled={isStreaming}
          aria-label="Send message"
          className="shrink-0"
        >
          {isStreaming ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      ) : (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          onClick={onStartVoice}
          aria-label="Start voice conversation"
          className="shrink-0"
        >
          <AudioLines />
        </Button>
      )}
    </div>
  );
}
