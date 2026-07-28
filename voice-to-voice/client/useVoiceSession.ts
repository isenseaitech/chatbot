import { useCallback, useEffect, useRef, useState } from 'react';
import { createAudioInput, AudioInputController } from './audioInput';
import { createAudioOutput, AudioOutputController } from './audioOutput';
import { createVoiceSocket, VoiceSocketController } from './voiceSocket';

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * Configuration for a voice session. Everything is optional except `serverUrl`.
 * `instructions` / `voice` are pushed to the relay live, so you can change them
 * between renders and the running session updates.
 */
export interface VoiceSessionOptions {
  /** ws:// or wss:// URL of the relay server (e.g. ws://localhost:8787/voice). */
  serverUrl: string;
  /** Optional system prompt override sent to the model. */
  instructions?: string;
  /** Optional voice name (e.g. 'verse', 'alloy', 'nova'). */
  voice?: string;
}

export interface VoiceSession {
  state: VoiceState;
  transcript: string;
  partialTranscript: string;
  botText: string;
  inputLevel: number;
  outputLevel: number;
  error?: string | null;
  start: () => Promise<void>;
  stop: () => void;
  interrupt: () => void;
  isActive: boolean;
}

// Client-side voice-activity detection. When the mic level crosses
// SPEECH_THRESHOLD we treat it as speech; once it stays below SILENCE_THRESHOLD
// for SILENCE_TIMEOUT_MS we commit the utterance and ask for a response.
const SPEECH_THRESHOLD = 0.08;
const SILENCE_THRESHOLD = 0.04;
const SILENCE_TIMEOUT_MS = 900;
const INPUT_FRAME_FALLBACK_MS = 32;

export function useVoiceSession(options: VoiceSessionOptions): VoiceSession {
  const [state, setState] = useState<VoiceState>('idle');
  const [partialTranscript, setPartialTranscript] = useState('');
  const [transcript, setTranscript] = useState('');
  const [botText, setBotText] = useState('');
  const [inputLevel, setInputLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isActive, setActive] = useState(false);

  const audioInputRef = useRef<AudioInputController | null>(null);
  const audioOutputRef = useRef<AudioOutputController | null>(null);
  const voiceSocketRef = useRef<VoiceSocketController | null>(null);

  const activeRef = useRef(false);
  const hasSpeechRef = useRef(false);
  const silenceMsRef = useRef(0);
  const commitInFlightRef = useRef(false);
  const playbackActiveRef = useRef(false);
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const setVoiceState = useCallback((next: VoiceState) => {
    setState(prev => (prev === next ? prev : next));
  }, []);

  const pushSessionSettings = useCallback(() => {
    const socket = voiceSocketRef.current;
    if (!socket || !socket.isReady()) {
      return;
    }
    const sessionUpdate: Record<string, unknown> = {};
    const prompt = optionsRef.current.instructions?.trim();
    if (prompt) {
      sessionUpdate.instructions = prompt;
    }
    const desiredVoice = optionsRef.current.voice?.trim();
    if (desiredVoice) {
      sessionUpdate.voice = desiredVoice;
    }
    if (Object.keys(sessionUpdate).length > 0) {
      socket.sessionUpdate(sessionUpdate);
    }
  }, []);

  useEffect(() => {
    pushSessionSettings();
  }, [pushSessionSettings, options.instructions, options.voice]);

  const resetMetersAndText = useCallback(() => {
    setPartialTranscript('');
    setTranscript('');
    setBotText('');
    setInputLevel(0);
    setOutputLevel(0);
  }, []);

  const dispose = useCallback(() => {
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
    setActive(false);
    setVoiceState('idle');
    resetMetersAndText();
  }, [resetMetersAndText, setVoiceState]);

  const commitAudio = useCallback(() => {
    const socket = voiceSocketRef.current;
    if (!socket || !socket.isReady()) {
      return;
    }
    commitInFlightRef.current = true;
    hasSpeechRef.current = false;
    silenceMsRef.current = 0;
    setBotText('');
    audioInputRef.current?.flush();
    socket.commitAudio();
    setVoiceState('thinking');
  }, [setVoiceState]);

  const interrupt = useCallback(() => {
    audioOutputRef.current?.stop();
    setBotText('');
    setOutputLevel(0);
    commitInFlightRef.current = false;
    hasSpeechRef.current = false;
    silenceMsRef.current = 0;
    voiceSocketRef.current?.interrupt();
    setVoiceState('listening');
  }, [setVoiceState]);

  const handleInputLevel = useCallback((level: number, frameMs = INPUT_FRAME_FALLBACK_MS) => {
    const clamped = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    setInputLevel(clamped);

    if (!activeRef.current) {
      return;
    }

    if (clamped > SPEECH_THRESHOLD) {
      // Barge-in: if the bot is speaking and the user starts talking, cut it off.
      if (playbackActiveRef.current) {
        interrupt();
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
  }, [commitAudio, interrupt]);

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
    setVoiceState('listening');

    try {
      const audioOutput = createAudioOutput({
        onLevel: peak => setOutputLevel(peak),
        onPlaybackStateChange: next => {
          playbackActiveRef.current = next === 'playing';
          if (next === 'playing') {
            setVoiceState('speaking');
            return;
          }
          setOutputLevel(0);
          if (!commitInFlightRef.current) {
            setVoiceState('listening');
          }
        },
      });
      audioOutputRef.current = audioOutput;

      const audioInput = await createAudioInput({
        onChunk: chunk => {
          if (!activeRef.current) return;
          voiceSocketRef.current?.sendAudioChunk(chunk);
        },
        onLevel: (level, frameMs) => handleInputLevel(level, frameMs ?? INPUT_FRAME_FALLBACK_MS),
        onError: inputError => {
          setError(inputError.message);
          dispose();
        },
      });
      audioInputRef.current = audioInput;

      const url = optionsRef.current.serverUrl;
      let socket: VoiceSocketController;
      try {
        socket = createVoiceSocket(url, {
          onReady: () => {
            pushSessionSettings();
            setVoiceState('listening');
          },
          onClosed: reason => {
            setError(reason ? `Voice server closed: ${reason}` : 'Voice server closed.');
            dispose();
          },
          onError: message => {
            setError(message);
            dispose();
          },
          onPartialTranscript: text => {
            if (!activeRef.current) return;
            setPartialTranscript(text ?? '');
          },
          onFinalTranscript: text => {
            if (!activeRef.current) return;
            const cleanText = (text ?? '').trim();
            if (cleanText) {
              setTranscript(prev => (prev ? `${prev}\n${cleanText}` : cleanText));
            }
            setPartialTranscript('');
            commitInFlightRef.current = false;
          },
          onBotTextDelta: delta => {
            if (!delta) return;
            setBotText(prev => prev + delta);
          },
          onBotTextComplete: () => {
            /* no-op */
          },
          onBotAudioChunk: (audio, peak) => {
            audioOutputRef.current?.enqueue(audio, peak).catch(() => undefined);
          },
          onBotResponseComplete: () => {
            commitInFlightRef.current = false;
            setBotText('');
            if (!playbackActiveRef.current) {
              setVoiceState('listening');
            }
          },
          onCommitRejected: () => {
            commitInFlightRef.current = false;
            setVoiceState('listening');
          },
        });
      } catch (socketError) {
        throw socketError instanceof Error ? socketError : new Error('Unable to connect to voice server');
      }

      voiceSocketRef.current = socket;
      await audioInput.start();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start voice session');
      dispose();
    }
  }, [dispose, handleInputLevel, pushSessionSettings, resetMetersAndText, setVoiceState]);

  const stop = useCallback(() => {
    dispose();
  }, [dispose]);

  useEffect(() => () => {
    dispose();
  }, [dispose]);

  return {
    state,
    transcript,
    partialTranscript,
    botText,
    inputLevel,
    outputLevel,
    error,
    start,
    stop,
    interrupt,
    isActive,
  };
}
