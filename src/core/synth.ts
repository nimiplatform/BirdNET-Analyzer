import type { FieldRecording } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Synthesizes an authentic mono Float32Array harmonic birdsong PCM buffer for a
 * preset FieldRecording using frequency-modulated harmonic syllables + subtle
 * filtered woodland/wetland ambiance.
 */
export function synthesizeRecordingPcm(recording: FieldRecording): Float32Array {
  const sampleRate = recording.sampleRate || 22050;
  const totalSamples = Math.max(1, Math.floor(recording.durationSec * sampleRate));
  const pcm = new Float32Array(totalSamples);
  const rand = mulberry32(recording.ambientSeed ?? 42);

  // Subtle low-amplitude filtered ambient air floor so spectrogram looks natural
  let pinkState = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const white = rand() * 2 - 1;
    pinkState = 0.92 * pinkState + 0.08 * white;
    pcm[i] = pinkState * 0.012 + white * 0.0022;
  }

  const syllables = recording.syllables ?? [];
  for (const syl of syllables) {
    const startIdx = Math.max(0, Math.floor(syl.startSec * sampleRate));
    const endIdx = Math.min(totalSamples, Math.floor(syl.endSec * sampleRate));
    const len = endIdx - startIdx;
    if (len <= 4) continue;

    const harmonics = syl.harmonics ?? [1.0, 0.22, 0.06];
    const vibHz = syl.vibratoHz ?? 0;
    const vibDepth = syl.vibratoDepthHz ?? 0;
    const arch = syl.arch ?? 0;

    let phase = 0;
    const nyquistLimit = sampleRate * 0.48;

    for (let i = 0; i < len; i += 1) {
      const progress = i / (len - 1);
      const tLocal = i / sampleRate;

      // Smooth cosine attack/release envelope (prevents spectral clicks)
      const attack = Math.min(1, progress / 0.12);
      const release = Math.min(1, (1 - progress) / 0.15);
      const env = Math.sin(attack * Math.PI * 0.5) * Math.sin(release * Math.PI * 0.5);

      const archTerm = arch * Math.sin(progress * Math.PI) * 550;
      const vibrato = vibHz > 0 ? Math.sin(2 * Math.PI * vibHz * tLocal) * vibDepth : 0;
      const instFreq = Math.max(
        250,
        Math.min(
          nyquistLimit,
          syl.fStartHz + (syl.fEndHz - syl.fStartHz) * progress + archTerm + vibrato,
        ),
      );

      phase += (2 * Math.PI * instFreq) / sampleRate;

      let sample = 0;
      for (let h = 0; h < harmonics.length; h += 1) {
        const harmFreq = instFreq * (h + 1);
        if (harmFreq < nyquistLimit) {
          sample += Math.sin(phase * (h + 1)) * harmonics[h];
        }
      }

      pcm[startIdx + i] += sample * env * syl.amplitude * 0.65;
    }
  }

  // Soft peak limiter
  let peak = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const abs = Math.abs(pcm[i]);
    if (abs > peak) peak = abs;
  }
  if (peak > 0.92) {
    const scale = 0.92 / peak;
    for (let i = 0; i < totalSamples; i += 1) {
      pcm[i] *= scale;
    }
  }

  return pcm;
}

export interface DecodedAudioResult {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly durationSec: number;
}

/**
 * Pure TypeScript RIFF/WAVE PCM decoder (8-bit, 16-bit, 24-bit, 32-bit float)
 * used as a deterministic fallback and in headless environments without Web Audio.
 */
export function decodeWavBuffer(arrayBuffer: ArrayBuffer): DecodedAudioResult | null {
  if (arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  const riff =
    String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3),
    );
  const wave =
    String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11),
    );
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 22050;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;

  while (offset + 8 <= arrayBuffer.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && offset + 24 <= arrayBuffer.byteLength) {
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = Math.max(1, view.getUint16(offset + 10, true));
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataLength = Math.min(chunkSize, arrayBuffer.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataLength <= 0 || sampleRate <= 0) return null;
  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * numChannels;
  if (frameBytes <= 0) return null;

  const numFrames = Math.floor(dataLength / frameBytes);
  const mono = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f += 1) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch += 1) {
      const pos = dataOffset + f * frameBytes + ch * bytesPerSample;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sum += view.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        sum += view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 8) {
        sum += (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getUint8(pos + 2);
        let val = (b2 << 16) | (b1 << 8) | b0;
        if (val & 0x800000) val |= ~0xffffff;
        sum += val / 8388608;
      }
    }
    mono[f] = sum / numChannels;
  }

  return {
    samples: mono,
    sampleRate,
    durationSec: numFrames / sampleRate,
  };
}

/**
 * Encodes mono Float32Array PCM to a valid 16-bit WAV ArrayBuffer (useful for
 * clip download and WAV round-trip testing).
 */
export function encodeMonoWavBuffer(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (off: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(off + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), true);
    pos += 2;
  }

  return buffer;
}

/**
 * Decodes an uploaded .wav / .mp3 / .ogg / .flac audio file in-browser using
 * `AudioContext.decodeAudioData`, with pure-TS WAV fallback when needed.
 */
export async function decodeUploadedAudioBuffer(
  arrayBuffer: ArrayBuffer,
): Promise<DecodedAudioResult> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext)
      : undefined;

  if (AudioCtx) {
    const ctx = new AudioCtx();
    try {
      const cloned = arrayBuffer.slice(0);
      const audioBuffer = await ctx.decodeAudioData(cloned);
      const numChannels = audioBuffer.numberOfChannels;
      const length = audioBuffer.length;
      const mono = new Float32Array(length);
      for (let ch = 0; ch < numChannels; ch += 1) {
        const chData = audioBuffer.getChannelData(ch);
        for (let i = 0; i < length; i += 1) {
          mono[i] += chData[i] / numChannels;
        }
      }
      return {
        samples: mono,
        sampleRate: audioBuffer.sampleRate,
        durationSec: audioBuffer.duration,
      };
    } catch {
      const wavFallback = decodeWavBuffer(arrayBuffer);
      if (wavFallback) return wavFallback;
      throw new Error(
        'Could not decode audio file. Please upload a valid WAV, MP3, OGG, or FLAC recording.',
      );
    } finally {
      await ctx.close().catch(() => undefined);
    }
  }

  const wavFallback = decodeWavBuffer(arrayBuffer);
  if (wavFallback) return wavFallback;
  throw new Error(
    'Web Audio decoding is unavailable in this environment for non-WAV formats.',
  );
}

/**
 * Lightweight Web Audio API playback controller supporting full recording playback
 * and exact detection-window auditioning.
 */
export class BirdsongAudioPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private rafId: number | null = null;
  private playing = false;
  private startCtxTime = 0;
  private startOffsetSec = 0;
  private stopAtSec = 0;
  private durationSec = 0;

  isPlaying(): boolean {
    return this.playing;
  }

  play(
    samples: Float32Array,
    sampleRate: number,
    options: {
      readonly startSec?: number;
      readonly endSec?: number;
      readonly onProgress?: (timeSec: number, progress: number) => void;
      readonly onEnded?: () => void;
    } = {},
  ): boolean {
    this.stop();
    const AudioCtx =
      typeof window !== 'undefined'
        ? (window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext)
        : undefined;
    if (!AudioCtx) return false;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const buffer = this.ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.85;
    source.connect(gain);
    gain.connect(this.ctx.destination);

    this.durationSec = samples.length / sampleRate;
    const startSec = Math.max(0, Math.min(options.startSec ?? 0, this.durationSec));
    const endSec = Math.max(
      startSec + 0.05,
      Math.min(options.endSec ?? this.durationSec, this.durationSec),
    );
    const playLen = Math.max(0.05, endSec - startSec);

    this.source = source;
    this.playing = true;
    this.startCtxTime = this.ctx.currentTime;
    this.startOffsetSec = startSec;
    this.stopAtSec = endSec;

    source.onended = () => {
      if (this.source === source) {
        this.playing = false;
        this.source = null;
        if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        options.onEnded?.();
      }
    };

    source.start(0, startSec, playLen);

    const tick = () => {
      if (!this.playing || !this.ctx) return;
      const elapsed = this.ctx.currentTime - this.startCtxTime;
      const currentSec = Math.min(this.stopAtSec, this.startOffsetSec + elapsed);
      options.onProgress?.(currentSec, currentSec / Math.max(this.durationSec, 0.001));
      if (this.playing && typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(tick);
    }
    return true;
  }

  stop(): void {
    this.playing = false;
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
        this.source.disconnect();
      } catch {
        // Ignore already-stopped source errors.
      }
      this.source = null;
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
  }
}
