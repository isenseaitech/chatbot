import { cn } from "@/lib/utils";
import { Seal } from "@/components/seal";

export type Source = { doc: string; section: string | null; score: number };

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
};

export function ChatMessage({ message }: { message: Message }) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className="flex justify-end animate-rise">
        <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-relaxed text-primary-foreground whitespace-pre-wrap">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-3 animate-rise">
      <Seal size={30} className="mt-0.5" />
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          UBL Helpdesk
        </div>
        <div className="text-sm leading-relaxed text-foreground whitespace-pre-wrap">
          {message.content || (
            <span className="inline-flex items-center gap-1 py-1 align-middle">
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground animate-pulse-dot" />
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground animate-pulse-dot [animation-delay:0.2s]" />
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground animate-pulse-dot [animation-delay:0.4s]" />
            </span>
          )}
        </div>
        {message.content && message.sources && message.sources.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Sources
            </span>
            {message.sources.map((s, i) => (
              <span
                key={i}
                className="rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                title={
                  s.section ? `${s.doc} › ${s.section}` : s.doc
                }
              >
                {s.doc}
                {s.section && (
                  <span className="opacity-70"> › {s.section}</span>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
