"use client";

// Captures microphone audio, downsamples to 16 kHz mono PCM16, and streams it
// out as base64 chunks. Uses the modern WebCodecs MediaStreamTrackProcessor when
// available and falls back to a ScriptProcessor for older browsers.
//
// Ported from the proven voice-to-voice/client implementation.

export type AudioInputCallbacks = {
  onChunk: (chunkBase64: string) => void;
  onLevel: (level: number, frameMs?: number) => void;
  onError?: (error: Error) => void;
};

export type AudioInputController = {
  start: () => Promise<void>;
  stop: () => void;
  flush: () => void;
  dispose: () => void;
};

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_DURATION_MS = 30;

const CHUNK_SAMPLES = Math.round((TARGET_SAMPLE_RATE * CHUNK_DURATION_MS) / 1000);

type TrackProcessorCtor =
  | { new (init: { track: MediaStreamTrack }): { readable: ReadableStream<AudioData> } }
  | undefined;

const TRACK_PROCESSOR: TrackProcessorCtor = (
  globalThis as unknown as {
    MediaStreamTrackProcessor?: {
      new (init: { track: MediaStreamTrack }): { readable: ReadableStream<AudioData> };
    };
  }
).MediaStreamTrackProcessor;

export async function createAudioInput({
  onChunk,
  onLevel,
  onError,
}: AudioInputCallbacks): Promise<AudioInputController> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone not available in this environment.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const [track] = stream.getAudioTracks();
  if (!track) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("Unable to access microphone track.");
  }

  const supportsWebCodecs =
    typeof AudioData !== "undefined" && typeof ReadableStream !== "undefined" && !!TRACK_PROCESSOR;

  if (supportsWebCodecs) {
    return createTrackProcessorInput({ onChunk, onLevel, onError, stream, track });
  }

  return createScriptProcessorInput({ onChunk, onLevel, onError, stream });
}

function createTrackProcessorInput({
  onChunk,
  onLevel,
  onError,
  stream,
  track,
}: AudioInputCallbacks & { stream: MediaStream; track: MediaStreamTrack }): AudioInputController {
  const chunkBuffer: number[] = [];
  const processor = TRACK_PROCESSOR ? new TRACK_PROCESSOR({ track }) : null;
  const reader = processor?.readable?.getReader() ?? null;
  let running = false;
  let cancelled = false;

  const emitChunk = (samples: number[] | Float32Array) => {
    if (!samples.length) return;
    const buffer = samples instanceof Float32Array ? samples : Float32Array.from(samples);
    onChunk(floatToPCM16Base64(buffer));
  };

  const readLoop = async () => {
    if (!reader) return;
    try {
      while (running) {
        const { value, done } = await reader.read();
        if (done || !value) {
          break;
        }

        const { numberOfChannels, numberOfFrames, sampleRate } = value;
        const sourceRate = sampleRate || TARGET_SAMPLE_RATE;
        const monoBuffer = new Float32Array(numberOfFrames);

        if (numberOfChannels === 1) {
          value.copyTo(monoBuffer, { planeIndex: 0, format: "f32" });
        } else {
          const temp = new Float32Array(numberOfFrames);
          monoBuffer.fill(0);
          for (let channel = 0; channel < numberOfChannels; channel += 1) {
            temp.fill(0);
            value.copyTo(temp, { planeIndex: channel, format: "f32" });
            for (let frame = 0; frame < numberOfFrames; frame += 1) {
              monoBuffer[frame] += temp[frame];
            }
          }
          for (let frame = 0; frame < numberOfFrames; frame += 1) {
            monoBuffer[frame] /= numberOfChannels;
          }
        }

        const resampled = resampleBuffer(monoBuffer, sourceRate, TARGET_SAMPLE_RATE);
        const rms = rootMeanSquare(resampled);
        const frameMs = (resampled.length / TARGET_SAMPLE_RATE) * 1000;
        onLevel(Math.min(1, rms), frameMs);

        for (let i = 0; i < resampled.length; i += 1) {
          chunkBuffer.push(resampled[i]);
        }

        while (chunkBuffer.length >= CHUNK_SAMPLES) {
          const chunk = chunkBuffer.splice(0, CHUNK_SAMPLES);
          emitChunk(chunk);
        }

        value.close();
      }
    } catch (error) {
      if (!cancelled) {
        onError?.(error instanceof Error ? error : new Error("Microphone processing error"));
      }
    }
  };

  return {
    start: async () => {
      if (running) return;
      cancelled = false;
      running = true;
      readLoop().catch((err) => {
        if (!cancelled) {
          onError?.(err instanceof Error ? err : new Error("Microphone read error"));
        }
      });
    },
    stop: () => {
      running = false;
      cancelled = true;
      reader?.cancel().catch(() => undefined);
      reader?.releaseLock?.();
      chunkBuffer.length = 0;
      stream.getTracks().forEach((t) => t.stop());
    },
    flush: () => {
      if (!chunkBuffer.length) return;
      const remaining = chunkBuffer.splice(0, chunkBuffer.length);
      emitChunk(remaining);
    },
    dispose: () => {
      running = false;
      cancelled = true;
      reader?.cancel().catch(() => undefined);
      reader?.releaseLock?.();
      chunkBuffer.length = 0;
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

function createScriptProcessorInput({
  onChunk,
  onLevel,
  onError,
  stream,
}: AudioInputCallbacks & { stream: MediaStream }): AudioInputController {
  const audioContext = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  const source = audioContext.createMediaStreamSource(stream);
  const scriptNode = audioContext.createScriptProcessor(2048, 1, 1);
  const bufferAccumulator: number[] = [];
  let running = false;

  scriptNode.onaudioprocess = (event) => {
    if (!running) {
      return;
    }
    const input = event.inputBuffer.getChannelData(0);
    const downsampled = resampleBuffer(input, audioContext.sampleRate, TARGET_SAMPLE_RATE);
    const rms = rootMeanSquare(downsampled);
    const frameMs = (downsampled.length / TARGET_SAMPLE_RATE) * 1000;
    onLevel(Math.min(1, rms), frameMs);

    for (let i = 0; i < downsampled.length; i += 1) {
      bufferAccumulator.push(downsampled[i]);
    }

    while (bufferAccumulator.length >= CHUNK_SAMPLES) {
      const chunk = bufferAccumulator.splice(0, CHUNK_SAMPLES);
      onChunk(floatToPCM16Base64(chunk));
    }
  };

  source.connect(scriptNode);
  scriptNode.connect(audioContext.destination);

  return {
    start: async () => {
      if (running) return;
      running = true;
      try {
        await audioContext.resume();
      } catch (error) {
        running = false;
        onError?.(error instanceof Error ? error : new Error("Unable to start audio context"));
      }
    },
    stop: () => {
      running = false;
      try {
        scriptNode.disconnect();
      } catch {
        /* noop */
      }
      try {
        source.disconnect();
      } catch {
        /* noop */
      }
      bufferAccumulator.length = 0;
      stream.getTracks().forEach((t) => t.stop());
      audioContext.suspend().catch(() => undefined);
    },
    flush: () => {
      if (!bufferAccumulator.length) return;
      const remaining = bufferAccumulator.splice(0, bufferAccumulator.length);
      onChunk(floatToPCM16Base64(remaining));
    },
    dispose: () => {
      running = false;
      try {
        scriptNode.disconnect();
      } catch {
        /* noop */
      }
      try {
        source.disconnect();
      } catch {
        /* noop */
      }
      bufferAccumulator.length = 0;
      stream.getTracks().forEach((t) => t.stop());
      audioContext.close().catch(() => undefined);
    },
  };
}

function resampleBuffer(buffer: Float32Array, inputSampleRate: number, targetSampleRate: number) {
  if (!buffer.length) return buffer;
  if (inputSampleRate === targetSampleRate) {
    return buffer;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.floor(buffer.length / ratio));
  const result = new Float32Array(newLength);

  let offset = 0;
  for (let i = 0; i < newLength; i += 1) {
    const nextOffset = (i + 1) * ratio;
    const start = Math.floor(offset);
    const end = Math.min(Math.floor(nextOffset), buffer.length - 1);

    if (start === end) {
      result[i] = buffer[start];
    } else {
      let sum = 0;
      let count = 0;
      for (let j = start; j <= end && j < buffer.length; j += 1) {
        sum += buffer[j];
        count += 1;
      }
      result[i] = count > 0 ? sum / count : buffer[start];
    }

    offset = nextOffset;
  }

  return result;
}

function floatToPCM16Base64(chunk: number[] | Float32Array) {
  const buffer = new ArrayBuffer(chunk.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < chunk.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, chunk[i] ?? 0));
    const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    view.setInt16(i * 2, Math.round(intSample), true);
  }

  const byteArray = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < byteArray.length; i += step) {
    binary += String.fromCharCode(...byteArray.subarray(i, i + step));
  }
  return btoa(binary);
}

function rootMeanSquare(buffer: Float32Array) {
  if (!buffer.length) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    sum += buffer[i] * buffer[i];
  }
  return Math.sqrt(sum / buffer.length);
}
