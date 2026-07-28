export type VoiceProvider = "openai" | "gemini";

/**
 * High-level state the UI reacts to during a voice session.
 * - connecting: opening the realtime connection
 * - listening:  mic is open, waiting for / hearing the user
 * - speaking:   the assistant is producing audio
 * - closed:     session ended
 * - error:      session failed
 */
export type VoiceSessionState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "error"
  | "closed";

/** Events the session surfaces to the UI. */
export interface VoiceSessionHandlers {
  onState: (state: VoiceSessionState) => void;
  /** Normalized 0..1 amplitude of whoever is currently active (for the visualizer). */
  onLevel: (level: number) => void;
  onError: (error: Error) => void;
}

/**
 * The single interface the rest of the app talks to. Provider implementations
 * (OpenAI Realtime, Gemini Live) sit behind this — start/stop a full-duplex
 * speech-to-speech session; audio in/out is handled internally.
 */
export interface VoiceSession {
  start(): Promise<void>;
  end(): Promise<void>;
}

/**
 * Low-level, provider-specific transport. Handles ONLY the realtime connection
 * and audio framing — "send audio" / "receive audio" / open / close. The shared
 * session layer wires it to the browser's mic and speakers, so each provider
 * adapter stays small and the UI never sees provider details.
 */
export interface VoiceTransport {
  /** Sample rate (Hz) the transport expects for outgoing mic audio. */
  readonly inputSampleRate: number;
  /** Sample rate (Hz) of the incoming assistant audio. */
  readonly outputSampleRate: number;

  connect(): Promise<void>;
  /** Send a chunk of captured mic audio as mono PCM16. */
  sendAudio(pcm16: Int16Array): void;
  close(): void;

  /** Received a chunk of assistant audio (mono PCM16 at outputSampleRate). */
  onAudio?: (pcm16: Int16Array) => void;
  /** Assistant started a speaking turn. */
  onSpeakingStart?: () => void;
  /** Assistant finished / turn complete. */
  onSpeakingEnd?: () => void;
  /** User started talking — barge-in; playback should be flushed. */
  onInterrupt?: () => void;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (error: Error) => void;
}

export interface VoiceTransportConfig {
  /** Ephemeral, short-lived credential minted by our server. */
  token: string;
  model?: string;
  voice?: string;
  instructions?: string;
}
