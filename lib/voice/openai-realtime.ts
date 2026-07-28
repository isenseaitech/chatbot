"use client";

import type { VoiceTransport, VoiceTransportConfig } from "./types";
import { base64ToPcm16, pcm16ToBase64 } from "./encoding";

/**
 * OpenAI Realtime API transport — full-duplex voice-to-voice over a browser
 * WebSocket. Auth uses an ephemeral client secret (minted server-side) passed
 * via the subprotocol, since browsers can't set Authorization headers.
 *
 * Docs: https://platform.openai.com/docs/guides/realtime
 */
export class OpenAIRealtimeTransport implements VoiceTransport {
  readonly inputSampleRate = 24000;
  readonly outputSampleRate = 24000;

  onAudio?: (pcm16: Int16Array) => void;
  onSpeakingStart?: () => void;
  onSpeakingEnd?: () => void;
  onInterrupt?: () => void;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (error: Error) => void;

  private ws: WebSocket | null = null;

  constructor(private config: VoiceTransportConfig) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const model = this.config.model ?? "gpt-4o-realtime-preview";
      const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`;
      const ws = new WebSocket(url, [
        "realtime",
        `openai-insecure-api-key.${this.config.token}`,
        "openai-beta.realtime-v1",
      ]);
      this.ws = ws;

      ws.onopen = () => {
        // Configure the session: PCM16 in/out, server-side voice activity
        // detection so turns are handled automatically.
        this.send({
          type: "session.update",
          session: {
            modalities: ["audio", "text"],
            voice: this.config.voice ?? "alloy",
            instructions: this.config.instructions,
            input_audio_format: "pcm16",
            output_audio_format: "pcm16",
            turn_detection: { type: "server_vad" },
          },
        });
        this.onOpen?.();
        resolve();
      };

      ws.onmessage = (e) => this.handleMessage(e.data);
      ws.onerror = () => {
        const err = new Error("OpenAI realtime socket error");
        this.onError?.(err);
        reject(err);
      };
      ws.onclose = () => this.onClose?.();
    });
  }

  sendAudio(pcm16: Int16Array): void {
    this.send({
      type: "input_audio_buffer.append",
      audio: pcm16ToBase64(pcm16),
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }

  private send(msg: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private handleMessage(raw: string): void {
    let event: { type?: string; delta?: string };
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }

    switch (event.type) {
      case "input_audio_buffer.speech_started":
        // User barged in — flush any assistant audio still playing.
        this.onInterrupt?.();
        break;
      case "response.created":
      case "response.output_audio.delta":
      case "response.audio.delta":
        if (event.type === "response.created") {
          this.onSpeakingStart?.();
        } else if (event.delta) {
          this.onAudio?.(base64ToPcm16(event.delta));
        }
        break;
      case "response.audio.done":
      case "response.output_audio.done":
      case "response.done":
        this.onSpeakingEnd?.();
        break;
      case "error":
        this.onError?.(new Error(`OpenAI realtime error: ${raw}`));
        break;
    }
  }
}
