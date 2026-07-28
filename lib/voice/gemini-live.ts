"use client";

import type { VoiceTransport, VoiceTransportConfig } from "./types";
import { base64ToPcm16, pcm16ToBase64 } from "./encoding";

/**
 * Gemini Live API transport — native audio-to-audio over a browser WebSocket
 * (BidiGenerateContent). Auth uses an ephemeral token minted server-side and
 * passed as the `access_token` query param.
 *
 * Docs: https://ai.google.dev/gemini-api/docs/live
 */
export class GeminiLiveTransport implements VoiceTransport {
  readonly inputSampleRate = 16000; // Gemini expects 16 kHz PCM input
  readonly outputSampleRate = 24000; // and returns 24 kHz PCM output

  onAudio?: (pcm16: Int16Array) => void;
  onSpeakingStart?: () => void;
  onSpeakingEnd?: () => void;
  onInterrupt?: () => void;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (error: Error) => void;

  private ws: WebSocket | null = null;
  private speaking = false;

  constructor(private config: VoiceTransportConfig) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const host = "generativelanguage.googleapis.com";
      const path =
        "/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent";
      const url = `wss://${host}${path}?access_token=${encodeURIComponent(this.config.token)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        // First message must be the setup frame.
        this.send({
          setup: {
            model: `models/${this.config.model ?? "gemini-live-2.5-flash-preview"}`,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: this.config.instructions
              ? { parts: [{ text: this.config.instructions }] }
              : undefined,
          },
        });
        this.onOpen?.();
        resolve();
      };

      ws.onmessage = (e) => this.handleMessage(e.data);
      ws.onerror = () => {
        const err = new Error("Gemini live socket error");
        this.onError?.(err);
        reject(err);
      };
      ws.onclose = () => this.onClose?.();
    });
  }

  sendAudio(pcm16: Int16Array): void {
    this.send({
      realtimeInput: {
        mediaChunks: [
          {
            mimeType: `audio/pcm;rate=${this.inputSampleRate}`,
            data: pcm16ToBase64(pcm16),
          },
        ],
      },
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

  private async handleMessage(data: unknown): Promise<void> {
    // Live API frames arrive as JSON, sometimes wrapped in a Blob.
    let text: string;
    if (data instanceof Blob) text = await data.text();
    else if (typeof data === "string") text = data;
    else return;

    let msg: GeminiServerMessage;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    const content = msg.serverContent;
    if (!content) return;

    if (content.interrupted) {
      this.onInterrupt?.();
      this.speaking = false;
      return;
    }

    const parts = content.modelTurn?.parts ?? [];
    for (const part of parts) {
      const audio = part.inlineData?.data;
      if (audio) {
        if (!this.speaking) {
          this.speaking = true;
          this.onSpeakingStart?.();
        }
        this.onAudio?.(base64ToPcm16(audio));
      }
    }

    if (content.turnComplete) {
      this.speaking = false;
      this.onSpeakingEnd?.();
    }
  }
}

type GeminiServerMessage = {
  serverContent?: {
    interrupted?: boolean;
    turnComplete?: boolean;
    modelTurn?: {
      parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
    };
  };
};
