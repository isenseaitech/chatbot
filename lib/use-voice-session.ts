"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createAudioInput, type AudioInputController } from "@/lib/voice/rtc/audio-input";
import { createAudioOutput, type AudioOutputController } from "@/lib/voice/rtc/audio-output";
import { createVoiceSocket, type VoiceSocketController } from "@/lib/voice/rtc/voice-socket";
import type { VoiceProvider } from "@/lib/voice/types";

/**
 * Drives a full-duplex voice session through the voice relay server.
 *
 * The browser streams mic audio to a small Node relay (which holds the provider
 * API key and speaks the realtime speech-to-speech API — Gemini Live by
 * default), and spoken audio + transcripts stream back. Turn-taking is
 * client-side — we watch the mic level, mark speech, and commit after a short
 * silence. Speaking over the assistant cuts it off (barge-in).
 */

export type VoiceState = "idle" | "listening" | "thinking" | "speaking";

/** WebSocket URL of the relay. Configurable so prod can point at wss://. */
const SERVER_URL =
  process.env.NEXT_PUBLIC_VOICE_WS_URL ?? "ws://localhost:8787/voice";

const VOICE_INSTRUCTIONS =
  "You are the UBL Knowledge Assistant, a friendly voice support agent for United Bank Limited. " +
  "Keep spoken replies concise and conversational. If you don't know something, say so.";

// Client-side voice-activity detection. When the mic level crosses
// SPEECH_THRESHOLD we treat it as speech; once it stays below SILENCE_THRESHOLD
// for SILENCE_TIMEOUT_MS we commit the utterance and ask for a response.
const SPEECH_THRESHOLD = 0.08;
const SILENCE_THRESHOLD = 0.04;
const SILENCE_TIMEOUT_MS = 900;
const INPUT_FRAME_FALLBACK_MS = 32;
// If the model hasn't started replying within this window after a turn is
// committed, fall back to listening instead of hanging on "thinking".
const THINKING_TIMEOUT_MS = 12000;

export interface VoiceSession {
  state: VoiceState;
  transcript: string;
  partialTranscript: string;
  botText: string;
  inputLevel: number;
  outputLevel: number;
  error: string | null;
  isActive: boolean;
  muted: boolean;
  start: () => Promise<void>;
  stop: () => void;
  interrupt: () => void;
  toggleMute: () => void;
}

// The provider arg is kept for call-site compatibility; the relay is OpenAI.
export function useVoiceSession(_provider?: VoiceProvider): VoiceSession {
  const [state, setState] = useState<VoiceState>("idle");
  const [partialTranscript, setPartialTranscript] = useState("");
  const [transcript, setTranscript] = useState("");
  const [botText, setBotText] = useState("");
  const [inputLevel, setInputLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isActive, setActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);

  const audioInputRef = useRef<AudioInputController | null>(null);
  const audioOutputRef = useRef<AudioOutputController | null>(null);
  const voiceSocketRef = useRef<VoiceSocketController | null>(null);

  const activeRef = useRef(false);
  const hasSpeechRef = useRef(false);
  const silenceMsRef = useRef(0);
  const commitInFlightRef = useRef(false);
  const playbackActiveRef = useRef(false);
  const thinkingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearThinkingTimer = useCallback(() => {
    if (thinkingTimerRef.current) {
      clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = null;
    }
  }, []);

  const setVoiceState = useCallback((next: VoiceState) => {
    setState((prev) => (prev === next ? prev : next));
  }, []);

  const resetMetersAndText = useCallback(() => {
    setPartialTranscript("");
    setTranscript("");
    setBotText("");
    setInputLevel(0);
    setOutputLevel(0);
  }, []);

  const dispose = useCallback(() => {
    clearThinkingTimer();

    const input = audioInputRef.current;
    audioInputRef.current = null;
    input?.dispose();

    const socket = voiceSocketRef.current;
    voiceSocketRef.current = null;
    socket?.disconnect();

    const output = audioOutputRef.current;
    audioOutputRef.current = null;
    output?.dispose();

    playbackActiveRef.current = false;
    hasSpeechRef.current = false;
    silenceMsRef.current = 0;
    commitInFlightRef.current = false;
    activeRef.current = false;
    mutedRef.current = false;
    setMuted(false);
    setActive(false);
    setVoiceState("idle");
    resetMetersAndText();
  }, [clearThinkingTimer, resetMetersAndText, setVoiceState]);

  const commitAudio = useCallback(() => {
    const socket = voiceSocketRef.current;
    if (!socket || !socket.isReady()) {
      return;
    }
    commitInFlightRef.current = true;
    hasSpeechRef.current = false;
    silenceMsRef.current = 0;
    setBotText("");
    audioInputRef.current?.flush();
    socket.commitAudio();
    setVoiceState("thinking");

    // Safety net: never hang on "thinking" if no reply arrives.
    clearThinkingTimer();
    thinkingTimerRef.current = setTimeout(() => {
      if (commitInFlightRef.current && !playbackActiveRef.current) {
        commitInFlightRef.current = false;
        setVoiceState("listening");
      }
    }, THINKING_TIMEOUT_MS);
  }, [clearThinkingTimer, setVoiceState]);

  // Barge-in. Flush current playback (non-latching, so future responses still
  // play) and drop back to listening. Triggered by the upstream interruption
  // signal, not by local mic level — that false-fired on background noise and
  // killed the assistant's audio.
  const interrupt = useCallback(() => {
    clearThinkingTimer();
    audioOutputRef.current?.flush();
    setBotText("");
    setOutputLevel(0);
    commitInFlightRef.current = false;
    hasSpeechRef.current = false;
    silenceMsRef.current = 0;
    voiceSocketRef.current?.interrupt();
    setVoiceState("listening");
  }, [clearThinkingTimer, setVoiceState]);

  const handleInputLevel = useCallback(
    (level: number, frameMs = INPUT_FRAME_FALLBACK_MS) => {
      const clamped = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
      setInputLevel(clamped);

      if (!activeRef.current) {
        return;
      }

      if (clamped > SPEECH_THRESHOLD) {
        // Rising edge → mark the start of a user turn (manual activity
        // detection). Only fires on the transition, so steady background noise
        // doesn't keep re-triggering. We don't barge in from mic level — real
        // barge-in comes from the upstream interruption signal (onInterrupted).
        if (!hasSpeechRef.current) {
          voiceSocketRef.current?.startActivity();
        }
        hasSpeechRef.current = true;
        silenceMsRef.current = 0;
        return;
      }

      if (!hasSpeechRef.current) {
        return;
      }

      if (clamped < SILENCE_THRESHOLD) {
        silenceMsRef.current += frameMs;
        if (silenceMsRef.current >= SILENCE_TIMEOUT_MS && !commitInFlightRef.current) {
          commitAudio();
        }
        return;
      }

      silenceMsRef.current = Math.max(0, silenceMsRef.current - frameMs);
    },
    [commitAudio]
  );

  const start = useCallback(async () => {
    if (activeRef.current) {
      return;
    }

    setError(null);
    resetMetersAndText();
    silenceMsRef.current = 0;
    hasSpeechRef.current = false;
    commitInFlightRef.current = false;

    setActive(true);
    activeRef.current = true;
    setVoiceState("listening");

    try {
      const audioOutput = createAudioOutput({
        onLevel: (peak) => setOutputLevel(peak),
        onPlaybackStateChange: (next) => {
          playbackActiveRef.current = next === "playing";
          if (next === "playing") {
            // Reply has started — cancel the thinking safety timer.
            clearThinkingTimer();
            setVoiceState("speaking");
            return;
          }
          setOutputLevel(0);
          if (!commitInFlightRef.current) {
            setVoiceState("listening");
          }
        },
      });
      audioOutputRef.current = audioOutput;

      const audioInput = await createAudioInput({
        onChunk: (chunk) => {
          if (!activeRef.current || mutedRef.current) return;
          voiceSocketRef.current?.sendAudioChunk(chunk);
        },
        onLevel: (level, frameMs) => {
          // While muted, keep the meter at zero and don't run turn detection.
          if (mutedRef.current) {
            setInputLevel(0);
            return;
          }
          handleInputLevel(level, frameMs ?? INPUT_FRAME_FALLBACK_MS);
        },
        onError: (inputError) => {
          setError(inputError.message);
          dispose();
        },
      });
      audioInputRef.current = audioInput;

      const socket = createVoiceSocket(SERVER_URL, {
        onReady: () => {
          voiceSocketRef.current?.sessionUpdate({ instructions: VOICE_INSTRUCTIONS });
          setVoiceState("listening");
        },
        onClosed: (reason) => {
          setError(reason ? `Voice server closed: ${reason}` : "Voice server closed.");
          dispose();
        },
        onError: (message) => {
          setError(message);
          dispose();
        },
        onPartialTranscript: (text) => {
          if (!activeRef.current) return;
          setPartialTranscript(text ?? "");
        },
        onFinalTranscript: (text) => {
          if (!activeRef.current) return;
          const cleanText = (text ?? "").trim();
          if (cleanText) {
            setTranscript((prev) => (prev ? `${prev}\n${cleanText}` : cleanText));
          }
          setPartialTranscript("");
          commitInFlightRef.current = false;
        },
        onBotTextDelta: (delta) => {
          if (!delta) return;
          setBotText((prev) => prev + delta);
        },
        onBotTextComplete: () => {
          /* no-op */
        },
        onBotAudioChunk: (audio, peak) => {
          audioOutputRef.current?.enqueue(audio, peak).catch(() => undefined);
        },
        onBotResponseComplete: () => {
          clearThinkingTimer();
          commitInFlightRef.current = false;
          setBotText("");
          if (!playbackActiveRef.current) {
            setVoiceState("listening");
          }
        },
        onInterrupted: () => {
          // Authoritative barge-in from the model — stop playback now.
          interrupt();
        },
        onCommitRejected: () => {
          commitInFlightRef.current = false;
          setVoiceState("listening");
        },
      });

      voiceSocketRef.current = socket;
      await audioInput.start();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start voice session");
      dispose();
    }
  }, [clearThinkingTimer, dispose, handleInputLevel, interrupt, resetMetersAndText, setVoiceState]);

  const stop = useCallback(() => {
    dispose();
  }, [dispose]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (next) {
        // Muting mid-utterance: reset local turn state and meter.
        hasSpeechRef.current = false;
        silenceMsRef.current = 0;
        setInputLevel(0);
      }
      return next;
    });
  }, []);

  useEffect(
    () => () => {
      dispose();
    },
    [dispose]
  );

  return {
    state,
    transcript,
    partialTranscript,
    botText,
    inputLevel,
    outputLevel,
    error,
    isActive,
    muted,
    start,
    stop,
    interrupt,
    toggleMute,
  };
}
