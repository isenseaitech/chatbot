"use client";

// Plays back streamed PCM16 audio chunks (base64 or ArrayBuffer) gap-free by
// scheduling each buffer on a shared playhead. Reports playback state and peak
// level so the UI can animate while the bot speaks.
//
// Ported from the proven voice-to-voice/client implementation.

export type AudioOutputCallbacks = {
  onLevel?: (peak: number) => void;
  onPlaybackStateChange?: (state: "idle" | "playing") => void;
};

export type AudioChunk = string | ArrayBuffer;

export type AudioOutputController = {
  enqueue: (chunk: AudioChunk, peak?: number) => Promise<void>;
  /** Stop whatever is playing right now (barge-in) but keep accepting new audio. */
  flush: () => void;
  stop: () => void;
  reset: () => void;
  dispose: () => void;
};

const OUTPUT_SAMPLE_RATE = 24000;

export function createAudioOutput({
  onLevel,
  onPlaybackStateChange,
}: AudioOutputCallbacks = {}): AudioOutputController {
  const audioContext = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
  const gainNode = audioContext.createGain();
  gainNode.connect(audioContext.destination);

  const activeSources = new Set<AudioBufferSourceNode>();
  let playhead = audioContext.currentTime;
  let playbackState: "idle" | "playing" = "idle";
  let stopped = false;

  const resumeIfNeeded = async () => {
    if (audioContext.state === "suspended") {
      await audioContext.resume();
    }
  };

  const setPlaybackState = (next: "idle" | "playing") => {
    if (playbackState === next) return;
    playbackState = next;
    onPlaybackStateChange?.(next);
  };

  const enqueue = async (chunk: AudioChunk, peak = 0) => {
    if (!chunk || stopped) return;

    const buildAudioBuffer = async () => {
      if (chunk instanceof ArrayBuffer) {
        return await audioContext.decodeAudioData(chunk.slice(0));
      }

      const pcm = base64ToPCM16(chunk);
      if (!pcm.length) return null;
      const floatBuffer = pcm16ToFloat32(pcm);
      const buffer = audioContext.createBuffer(1, floatBuffer.length, OUTPUT_SAMPLE_RATE);
      buffer.getChannelData(0).set(floatBuffer);
      return buffer;
    };

    const audioBuffer = await buildAudioBuffer();
    if (!audioBuffer) return;

    const source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(gainNode);

    const startAt = Math.max(playhead, audioContext.currentTime + 0.02);
    source.start(startAt);
    playhead = startAt + audioBuffer.duration;

    activeSources.add(source);
    setPlaybackState("playing");
    source.onended = () => {
      activeSources.delete(source);
      if (activeSources.size === 0) {
        playhead = audioContext.currentTime;
        setPlaybackState("idle");
      }
    };

    resumeIfNeeded().catch(() => undefined);
    onLevel?.(peak);
  };

  // Barge-in: stop what's playing now, but stay ready for the next response.
  // (Unlike stop(), this does NOT latch the `stopped` flag — that latch was
  // silently dropping every subsequent chunk for the rest of the session.)
  const flush = () => {
    playhead = audioContext.currentTime;
    activeSources.forEach((source) => {
      try {
        source.stop();
      } catch {
        /* noop */
      }
    });
    activeSources.clear();
    setPlaybackState("idle");
  };

  const stop = () => {
    stopped = true;
    flush();
  };

  const reset = () => {
    stopped = false;
  };

  const dispose = () => {
    stop();
    gainNode.disconnect();
    audioContext.close().catch(() => undefined);
  };

  return { enqueue, flush, stop, reset, dispose };
}

function base64ToPCM16(base64: string): Int16Array {
  const binary = atob(base64);
  const evenLength = binary.length - (binary.length % 2);
  const buffer = new ArrayBuffer(evenLength);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < evenLength; i += 1) {
    view[i] = binary.charCodeAt(i);
  }
  return new Int16Array(buffer);
}

function pcm16ToFloat32(data: Int16Array): Float32Array {
  const result = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    result[i] = Math.max(-1, Math.min(1, data[i] / 0x8000));
  }
  return result;
}
