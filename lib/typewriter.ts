"use client";

/**
 * Smooths streamed text into a steady typewriter reveal, so the UI looks the
 * same regardless of how the provider chunks its stream. OpenAI sends many tiny
 * per-token chunks; Gemini sends a few large sentence-sized chunks after a
 * higher time-to-first-token. Feeding both through here makes them identical
 * from the client's perspective — reveal 2–8 chars per animation frame, speeding
 * up when a burst leaves a backlog so it never lags far behind the network.
 */
export function createSmoothPrinter(onUpdate: (text: string) => void) {
  let target = "";
  let shown = 0;
  let raf: number | null = null;
  let finished = false;
  let resolveDone: (() => void) | null = null;

  const tick = () => {
    const backlog = target.length - shown;
    if (backlog > 0) {
      const step = Math.min(8, Math.max(2, Math.ceil(backlog / 6)));
      shown = Math.min(target.length, shown + step);
      onUpdate(target.slice(0, shown));
    }
    if (!finished || shown < target.length) {
      raf = requestAnimationFrame(tick);
    } else {
      raf = null;
      resolveDone?.();
    }
  };

  return {
    /** Append a network chunk; it will be revealed smoothly. */
    push(chunk: string) {
      if (!chunk) return;
      target += chunk;
      if (raf === null && !finished) raf = requestAnimationFrame(tick);
    },
    /** Resolves once every character received so far has been revealed. */
    done(): Promise<void> {
      finished = true;
      if (shown >= target.length) {
        if (raf !== null) cancelAnimationFrame(raf);
        raf = null;
        return Promise.resolve();
      }
      return new Promise((r) => (resolveDone = r));
    },
    /** Stop immediately (e.g. on error) without draining. */
    cancel() {
      finished = true;
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
    },
  };
}
