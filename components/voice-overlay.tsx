"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Seal } from "@/components/seal";
import { cn } from "@/lib/utils";
import type { VoiceProvider } from "@/lib/voice/types";
import type { VoiceState } from "@/lib/use-voice-session";

const STATUS_LABEL: Record<VoiceState, string> = {
  idle: "",
  listening: "Listening",
  thinking: "Thinking…",
  speaking: "Speaking",
};

/**
 * Eases a jumpy 0..1 amplitude toward its target on every animation frame so
 * the orb glides instead of stuttering — the same feel as a speaking bubble
 * reacting to voice.
 */
function useSmoothedLevel(target: number): number {
  const [display, setDisplay] = useState(0);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setDisplay((current) => {
        const t = targetRef.current;
        const k = t > current ? 0.3 : 0.12;
        const next = current + (t - current) * k;
        return Math.abs(next - t) < 0.001 ? t : next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return display;
}

/**
 * Full-screen voice session view — replaces the text chat while active. The
 * central seal breathes while listening and swells with the assistant's voice
 * while speaking, driven by the live mic / bot amplitude.
 */
export function VoiceOverlay({
  provider,
  state,
  inputLevel,
  outputLevel,
  error,
  partialTranscript,
  botText,
  muted,
  onToggleMute,
  onEnd,
}: {
  provider: VoiceProvider;
  state: VoiceState;
  inputLevel: number;
  outputLevel: number;
  error: string | null;
  partialTranscript?: string;
  botText?: string;
  muted: boolean;
  onToggleMute: () => void;
  onEnd: () => void;
}) {
  const speaking = state === "speaking";
  const listening = state === "listening";
  const thinking = state === "thinking";

  // The orb tracks whoever is active: mic level while listening, bot level while
  // speaking. Smoothed so it glides rather than flickers.
  const rawLevel = speaking ? outputLevel : listening ? inputLevel : 0;
  const smooth = useSmoothedLevel(rawLevel);
  const scale = 1 + Math.min(smooth, 1) * 0.5;

  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-between bg-background/96 backdrop-blur-md">
      <div className="flex w-full items-center justify-between px-5 py-4">
        <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          {provider} · voice
        </span>
        <span className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              error ? "bg-destructive" : "bg-gold"
            )}
          />
          Secure
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-12">
        <div className="relative flex h-60 w-60 items-center justify-center">
          {/* Concentric engraved rings — the seal, at scale */}
          <div className="seal-engraving pointer-events-none absolute inset-0 rounded-full opacity-50 [mask-image:radial-gradient(circle,black,transparent_70%)]" />

          {/* Ripple hairlines while the assistant speaks */}
          {speaking && (
            <>
              <span className="absolute h-44 w-44 rounded-full border border-gold/40 animate-ripple" />
              <span
                className="absolute h-44 w-44 rounded-full border border-gold/40 animate-ripple"
                style={{ animationDelay: "1s" }}
              />
            </>
          )}

          {/* Ambient breathing wrapper — a separate element from the amplitude
              scale below so the CSS animation and the inline transform never
              fight over the same property (the old flicker). */}
          <div
            className={cn(
              "flex h-44 w-44 items-center justify-center",
              (listening || speaking) && "animate-breathe"
            )}
          >
            {/* The orb — reacts to the smoothed voice amplitude. */}
            <div
              className={cn(
                "flex h-full w-full items-center justify-center rounded-full bg-primary shadow-2xl ring-1 ring-gold/50",
                thinking && "opacity-70"
              )}
              style={{
                transform: `scale(${scale.toFixed(3)})`,
                willChange: "transform",
              }}
            >
              {thinking ? (
                <span className="flex items-center gap-1.5 text-primary-foreground">
                  <span className="h-2 w-2 rounded-full bg-current animate-pulse-dot" />
                  <span
                    className="h-2 w-2 rounded-full bg-current animate-pulse-dot"
                    style={{ animationDelay: "160ms" }}
                  />
                  <span
                    className="h-2 w-2 rounded-full bg-current animate-pulse-dot"
                    style={{ animationDelay: "320ms" }}
                  />
                </span>
              ) : (
                <Seal size={64} className="bg-transparent ring-0 shadow-none" />
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center gap-2">
          <p
            className={cn(
              "font-serif text-2xl font-medium",
              error ? "text-destructive" : "text-foreground"
            )}
          >
            {error ? "Something went wrong" : STATUS_LABEL[state]}
          </p>
          {error ? (
            <p className="max-w-sm px-6 text-center text-sm text-muted-foreground">
              {error}
            </p>
          ) : (
            <>
              {partialTranscript && (
                <p className="max-w-md px-6 text-center text-sm italic text-muted-foreground">
                  {partialTranscript}
                </p>
              )}
              {botText && (
                <p className="max-w-md px-6 text-center text-sm text-foreground/80">
                  {botText}
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex items-end gap-10 pb-14">
        <div className="flex flex-col items-center gap-3">
          <Button
            type="button"
            size="icon"
            variant={muted ? "default" : "secondary"}
            aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            aria-pressed={muted}
            onClick={onToggleMute}
            className="h-16 w-16 rounded-full [&_svg]:size-6"
          >
            {muted ? <MicOff /> : <Mic />}
          </Button>
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            {muted ? "Muted" : "Mute"}
          </span>
        </div>

        <div className="flex flex-col items-center gap-3">
          <Button
            type="button"
            size="icon"
            variant="destructive"
            aria-label="End voice session"
            onClick={onEnd}
            className="h-16 w-16 rounded-full [&_svg]:size-6"
          >
            <Phone className="rotate-[135deg]" />
          </Button>
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            End call
          </span>
        </div>
      </div>
    </div>
  );
}
