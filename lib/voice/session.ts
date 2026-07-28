"use client";

import type {
  VoiceProvider,
  VoiceSession,
  VoiceSessionHandlers,
  VoiceSessionState,
  VoiceTransport,
} from "./types";
import { AudioInput, AudioOutput } from "./audio-io";
import { OpenAIRealtimeTransport } from "./openai-realtime";
import { GeminiLiveTransport } from "./gemini-live";

const VOICE_INSTRUCTIONS =
  "You are the UBL Knowledge Assistant, a friendly voice support agent. " +
  "Keep spoken replies concise and conversational. If you don't know something, say so.";

/**
 * Wires a provider transport to the browser's mic and speakers. This is the only
 * place that touches audio hardware; provider adapters only move bytes. The UI
 * sees just start()/end() and state/level callbacks.
 */
class RealtimeVoiceSession implements VoiceSession {
  private input: AudioInput | null = null;
  private output: AudioOutput | null = null;
  private state: VoiceSessionState = "idle";
  private inputLevel = 0;
  private outputLevel = 0;

  constructor(
    private transport: VoiceTransport,
    private handlers: VoiceSessionHandlers
  ) {}

  async start(): Promise<void> {
    this.setState("connecting");

    this.output = new AudioOutput(this.transport.outputSampleRate, (l) => {
      this.outputLevel = l;
      if (this.state === "speaking") this.handlers.onLevel(l);
    });

    this.input = new AudioInput(
      this.transport.inputSampleRate,
      (pcm16) => this.transport.sendAudio(pcm16),
      (l) => {
        this.inputLevel = l;
        if (this.state === "listening") this.handlers.onLevel(l);
      }
    );

    this.transport.onAudio = (pcm16) => this.output?.enqueue(pcm16);
    this.transport.onSpeakingStart = () => this.setState("speaking");
    this.transport.onSpeakingEnd = () => this.setState("listening");
    this.transport.onInterrupt = () => {
      this.output?.flush();
      this.setState("listening");
    };
    this.transport.onError = (err) => {
      this.setState("error");
      this.handlers.onError(err);
    };
    this.transport.onClose = () => {
      if (this.state !== "error") this.setState("closed");
    };

    try {
      this.output.start();
      await this.transport.connect();
      await this.input.start();
      this.setState("listening");
    } catch (err) {
      this.setState("error");
      this.handlers.onError(err as Error);
      await this.end();
    }
  }

  async end(): Promise<void> {
    this.input?.stop();
    this.output?.stop();
    this.transport.close();
    this.input = null;
    this.output = null;
    if (this.state !== "error") this.setState("closed");
  }

  private setState(state: VoiceSessionState): void {
    this.state = state;
    this.handlers.onState(state);
    // Keep the visualizer amplitude tied to whoever is active.
    if (state === "listening") this.handlers.onLevel(this.inputLevel);
    else if (state === "speaking") this.handlers.onLevel(this.outputLevel);
    else this.handlers.onLevel(0);
  }
}

async function mintToken(
  provider: VoiceProvider
): Promise<{ token: string; model?: string; voice?: string }> {
  const res = await fetch(`/api/voice/${provider}-token`, { method: "POST" });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Could not start ${provider} voice session. ${detail}`);
  }
  return res.json();
}

/**
 * The single entry point the app uses. Mints an ephemeral token, builds the
 * right provider transport, and returns a ready-to-start session — the caller
 * never learns which provider is active.
 */
export async function createVoiceSession(
  provider: VoiceProvider,
  handlers: VoiceSessionHandlers
): Promise<VoiceSession> {
  const { token, model, voice } = await mintToken(provider);
  const config = { token, model, voice, instructions: VOICE_INSTRUCTIONS };

  const transport: VoiceTransport =
    provider === "gemini"
      ? new GeminiLiveTransport(config)
      : new OpenAIRealtimeTransport(config);

  return new RealtimeVoiceSession(transport, handlers);
}
