"use client";

import { useState } from "react";
import { Check, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Provider } from "@/lib/use-settings";

type Option = { id: Provider; label: string; hint: string };

const CHAT_OPTIONS: Option[] = [
  { id: "openai", label: "OpenAI", hint: "gpt-4o-mini" },
  { id: "gemini", label: "Gemini", hint: "gemini-flash-latest" },
];

const VOICE_OPTIONS: Option[] = [
  { id: "openai", label: "OpenAI", hint: "Realtime · voice-to-voice" },
  { id: "gemini", label: "Gemini", hint: "Live · native audio" },
];

function ProviderGroup({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option[];
  value: Provider;
  onChange: (p: Provider) => void;
}) {
  return (
    <div>
      <p className="px-1 pb-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <div className="flex flex-col gap-0.5">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => onChange(o.id)}
            className={cn(
              "flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-accent",
              value === o.id && "bg-accent"
            )}
          >
            <span className="min-w-0">
              <span className="block font-medium">{o.label}</span>
              <span className="block truncate font-mono text-[11px] text-muted-foreground">
                {o.hint}
              </span>
            </span>
            {value === o.id && <Check className="h-4 w-4 shrink-0 text-gold" />}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsMenu({
  chatProvider,
  voiceProvider,
  onChatChange,
  onVoiceChange,
}: {
  chatProvider: Provider;
  voiceProvider: Provider;
  onChatChange: (p: Provider) => void;
  onVoiceChange: (p: Provider) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label="Settings"
        className="text-muted-foreground"
        onClick={() => setOpen((v) => !v)}
      >
        <Settings />
      </Button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute bottom-full left-0 z-20 mb-2 w-64 rounded-xl border bg-card p-3 shadow-lg">
            <div className="flex flex-col gap-3">
              <ProviderGroup
                label="Chat model"
                options={CHAT_OPTIONS}
                value={chatProvider}
                onChange={onChatChange}
              />
              <div className="rule-gold h-px" />
              <ProviderGroup
                label="Voice model"
                options={VOICE_OPTIONS}
                value={voiceProvider}
                onChange={onVoiceChange}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
