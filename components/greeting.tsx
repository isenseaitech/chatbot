"use client";

import { useEffect, useState } from "react";

// Short lines, varied in mood — welcoming, calm, direct, reassuring, steady.
// Trustworthy and plain; never playful.
const LINES = [
  "Welcome. How can HR help today?",
  "Take your time — what do you need?",
  "Ask about HR policies, benefits, or leave.",
  "Your HR questions, answered clearly.",
  "Let's sort out whatever you need today.",
];

export function Greeting() {
  // Start deterministic for SSR, then pick a fresh line after mount.
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(Math.floor(Math.random() * LINES.length));
  }, []);

  return (
    <div className="text-center animate-rise">
      <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
        UBL Helpdesk
      </p>
      <h2 className="text-balance font-serif text-3xl font-medium leading-tight text-foreground sm:text-4xl">
        {LINES[index]}
      </h2>
    </div>
  );
}
