"use client";

/**
 * Browser audio plumbing shared by every provider: capture mic → mono PCM16 at a
 * target rate, and play back queued PCM16 chunks gaplessly. Also exposes a
 * normalized 0..1 amplitude for the visualizer. Deliberately provider-agnostic.
 */

function floatToPCM16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function pcm16ToFloat(input: Int16Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] / 0x8000;
  return out;
}

/** Naive linear-interpolation resampler (fine for speech). */
function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (to === from) return input;
  const ratio = from / to;
  const length = Math.round(input.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const idx = i * ratio;
    const low = Math.floor(idx);
    const high = Math.min(low + 1, input.length - 1);
    const frac = idx - low;
    out[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return out;
}

function rms(input: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
  return Math.sqrt(sum / input.length);
}

export class AudioInput {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;

  constructor(
    private targetRate: number,
    private onChunk: (pcm16: Int16Array) => void,
    private onLevel: (level: number) => void
  ) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    this.ctx = new AudioContext();
    // The context is created after awaits, so it's detached from the original
    // user gesture and starts suspended on Chrome — resume it or no mic audio
    // is ever processed.
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);

    this.processor.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      this.onLevel(Math.min(1, rms(input) * 4));
      const resampled = downsample(input, this.ctx!.sampleRate, this.targetRate);
      this.onChunk(floatToPCM16(resampled));
    };

    // A muted gain node keeps the processor pulling audio without echoing the
    // mic back to the speakers.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.source.connect(this.processor);
    this.processor.connect(mute);
    mute.connect(this.ctx.destination);
  }

  stop(): void {
    this.processor?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close();
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
  }
}

export class AudioOutput {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private levelTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private rate: number,
    private onLevel: (level: number) => void
  ) {}

  start(): void {
    this.ctx = new AudioContext({ sampleRate: this.rate });
    this.nextStartTime = 0;
    // Created after awaits (fetch/token mint), so it's detached from the user
    // gesture and starts suspended on Chrome. Without resuming, scheduled audio
    // never plays — the assistant looks mute ("listening but not responding").
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  /** Queue a PCM16 chunk to play immediately after whatever is scheduled. */
  enqueue(pcm16: Int16Array): void {
    if (!this.ctx) return;
    // Defensive: if the context was suspended (autoplay policy), resume so the
    // buffered response actually reaches the speakers.
    if (this.ctx.state === "suspended") void this.ctx.resume();
    const float = pcm16ToFloat(pcm16);
    const buffer = this.ctx.createBuffer(1, float.length, this.rate);
    buffer.getChannelData(0).set(float);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.ctx.destination);

    const now = this.ctx.currentTime;
    const startAt = Math.max(now, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.sources.add(src);
    src.onended = () => this.sources.delete(src);

    // Emit a coarse amplitude for the visualizer from the chunk itself.
    this.onLevel(Math.min(1, rms(float) * 4));
    this.pokeDecay();
  }

  /** Stop everything currently scheduled (barge-in / interruption). */
  flush(): void {
    this.sources.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    });
    this.sources.clear();
    this.nextStartTime = this.ctx?.currentTime ?? 0;
    this.onLevel(0);
  }

  private pokeDecay(): void {
    if (this.levelTimer) return;
    this.levelTimer = setInterval(() => {
      if (this.sources.size === 0) {
        this.onLevel(0);
        if (this.levelTimer) clearInterval(this.levelTimer);
        this.levelTimer = null;
      }
    }, 120);
  }

  stop(): void {
    this.flush();
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.levelTimer = null;
    this.ctx?.close();
    this.ctx = null;
  }
}

export { floatToPCM16, pcm16ToFloat };
