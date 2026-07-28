"use client";

import { useState } from "react";
import { Lock, Plus, Search } from "lucide-react";
import { Seal } from "@/components/seal";
import { ThemeToggle } from "@/components/theme-toggle";
import { SettingsMenu } from "@/components/settings-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Thread } from "@/lib/use-chats";
import type { Provider } from "@/lib/use-settings";

function isSameDay(ts: number, ref: Date): boolean {
  const d = new Date(ts);
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

function HistoryGroup({
  label,
  threads,
  activeId,
  onSelect,
}: {
  label: string;
  threads: Thread[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  if (threads.length === 0) return null;
  return (
    <div className="mb-4">
      <p className="px-2 pb-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <ul className="flex flex-col gap-0.5">
        {threads.map((t) => {
          const active = t.id === activeId;
          return (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onSelect(t.id)}
                className={cn(
                  "group relative flex w-full items-center rounded-md py-1.5 pl-3 pr-2 text-left text-sm transition-colors",
                  active
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                )}
              >
                <span
                  className={cn(
                    "absolute left-0 top-1/2 h-4 -translate-y-1/2 rounded-full bg-gold transition-all",
                    active ? "w-0.5 opacity-100" : "w-0 opacity-0"
                  )}
                />
                <span className="truncate">{t.title || "New conversation"}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Sidebar({
  threads,
  activeId,
  chatProvider,
  voiceProvider,
  onNewChat,
  onSelect,
  onChatProviderChange,
  onVoiceProviderChange,
}: {
  threads: Thread[];
  activeId: string;
  chatProvider: Provider;
  voiceProvider: Provider;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onChatProviderChange: (p: Provider) => void;
  onVoiceProviderChange: (p: Provider) => void;
}) {
  const [query, setQuery] = useState("");
  const now = new Date();

  const visible = query
    ? threads.filter((t) =>
        t.title.toLowerCase().includes(query.toLowerCase())
      )
    : threads;
  const today = visible.filter((t) => isSameDay(t.createdAt, now));
  const earlier = visible.filter((t) => !isSameDay(t.createdAt, now));

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand lockup */}
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
        <Seal size={30} />
        <div className="leading-tight">
          <div className="font-serif text-base font-semibold text-foreground">
            Helpdesk
          </div>
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Assistant
          </div>
        </div>
      </div>

      <div className="px-3">
        <Button
          type="button"
          variant="outline"
          onClick={onNewChat}
          className="w-full justify-start gap-2 border-sidebar-border bg-background/60 font-normal text-foreground hover:bg-background"
        >
          <Plus className="text-gold" />
          New chat
        </Button>

        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="h-9 w-full rounded-md border border-sidebar-border bg-transparent pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
      </div>

      {/* History */}
      <nav className="mt-4 flex-1 overflow-y-auto px-3">
        <HistoryGroup
          label="Today"
          threads={today}
          activeId={activeId}
          onSelect={onSelect}
        />
        <HistoryGroup
          label="Earlier"
          threads={earlier}
          activeId={activeId}
          onSelect={onSelect}
        />
        {visible.length === 0 && (
          <p className="px-2 pt-2 text-sm text-muted-foreground">
            No chats match “{query}”.
          </p>
        )}
      </nav>

      {/* Footer */}
      <div className="mt-auto border-t border-sidebar-border px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 pl-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <Lock className="h-3 w-3" />
            Secure session
          </span>
          <div className="flex items-center">
            <SettingsMenu
              chatProvider={chatProvider}
              voiceProvider={voiceProvider}
              onChatChange={onChatProviderChange}
              onVoiceChange={onVoiceProviderChange}
            />
            <ThemeToggle />
          </div>
        </div>
      </div>
    </div>
  );
}
