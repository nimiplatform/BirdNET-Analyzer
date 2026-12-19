import { describe, expect, it, vi } from 'vitest';
import {
  computeStftSpectrogram,
  createHannWindow,
  fftRadix2,
  formatTimeSec,
  nextPowerOfTwo,
  renderSpectrogramToCanvas,
  sampleColorMap,
} from '@/core/fft';
import { PRELOADED_RECORDINGS } from '@/core/species';
import {
  decodeWavBuffer,
  encodeMonoWavBuffer,
  synthesizeRecordingPcm,
} from '@/core/synth';

describe('FFT, STFT Spectrogram & Birdsong PCM Synthesis', () => {
  it('computes exact radix-2 Cooley-Tukey FFT peak bin and Parseval energy for a pure sine wave', () => {
    const n = 512;
    const targetBin = 48;
    const re = new Float32Array(n);
    const im = new Float32Array(n);

    let timeEnergy = 0;
    for (let i = 0; i < n; i += 1) {
      const val = Math.cos((2 * Math.PI * targetBin * i) / n);
      re[i] = val;
      timeEnergy += val * val;
    }

    fftRadix2(re, im);

    let peakBin = 0;
    let peakMag = 0;
    let freqEnergy = 0;
    for (let k = 0; k < n; k += 1) {
      const magSq = re[k] * re[k] + im[k] * im[k];
      freqEnergy += magSq / n;
      if (k <= n / 2 && Math.sqrt(magSq) > peakMag) {
        peakMag = Math.sqrt(magSq);
        peakBin = k;
      }
    }

    expect(peakBin).toBe(targetBin);
    expect(peakMag).toBeCloseTo(n / 2, 1);
    expect(freqEnergy).toBeCloseTo(timeEnergy, 2);
  });

  it('rejects non-power-of-two FFT sizes and computes valid Hann windows', () => {
    expect(nextPowerOfTwo(300)).toBe(512);
    expect(() => fftRadix2(new Float32Array(100), new Float32Array(100))).toThrow(/power of 2/i);

    const win = createHannWindow(64);
    expect(win[0]).toBeCloseTo(0, 5);
    expect(win[63]).toBeCloseTo(0, 5);
    expect(win[32]).toBeGreaterThan(0.99);
  });

  it('identifies the exact frequency bin in STFT spectrogram for a 3,445 Hz test tone', () => {
    const sampleRate = 22050;
    const durationSec = 0.5;
    const toneHz = 3445;
    const samples = new Float32Array(Math.floor(sampleRate * durationSec));
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = 0.8 * Math.sin((2 * Math.PI * toneHz * i) / sampleRate);
    }

    const spec = computeStftSpectrogram(samples, sampleRate, { fftSize: 512, hopSize: 256 });
    expect(spec.numBins).toBe(257);
    expect(spec.numFrames).toBeGreaterThan(30);

    const midFrame = Math.floor(spec.numFrames / 2);
    let maxDb = -Infinity;
    let maxBin = 0;
    for (let b = 0; b < spec.numBins; b += 1) {
      const db = spec.magnitudesDb[midFrame * spec.numBins + b];
      if (db > maxDb) {
        maxDb = db;
        maxBin = b;
      }
    }

    const detectedHz = (maxBin / (spec.numBins - 1)) * spec.maxFreqHz;
    expect(Math.abs(detectedHz - toneHz)).toBeLessThan(65);
    expect(maxDb).toBeGreaterThan(-15);
  });

  it('samples perceptual color maps cleanly across [0, 1] and formats timestamps', () => {
    for (const map of ['inferno', 'viridis', 'dawn-slate'] as const) {
      const lo = sampleColorMap(map, -0.5);
      const mid = sampleColorMap(map, 0.5);
      const hi = sampleColorMap(map, 1.5);
      expect(lo).toHaveLength(3);
      expect(mid.every((c) => c >= 0 && c <= 255)).toBe(true);
      expect(hi[0] + hi[1] + hi[2]).toBeGreaterThan(lo[0] + lo[1] + lo[2]);
    }
    expect(formatTimeSec(2.4)).toBe('00:02.4');
    expect(formatTimeSec(65.1)).toBe('01:05.1');
  });

  it('synthesizes deterministic non-clipped PCM for all 4 preloaded recordings and round-trips WAV', () => {
    for (const rec of PRELOADED_RECORDINGS) {
      const pcmA = synthesizeRecordingPcm(rec);
      const pcmB = synthesizeRecordingPcm(rec);
      expect(pcmA.length).toBe(Math.floor(rec.durationSec * rec.sampleRate));
      expect(pcmA[1200]).toBe(pcmB[1200]);

      let peak = 0;
      for (let i = 0; i < pcmA.length; i += 1) {
        const a = Math.abs(pcmA[i]);
        if (a > peak) peak = a;
      }
      expect(peak).toBeGreaterThan(0.2);
      expect(peak).toBeLessThanOrEqual(0.95);
    }

    // WAV 16-bit mono encode/decode round-trip
    const snippet = synthesizeRecordingPcm(PRELOADED_RECORDINGS[0]).slice(0, 2048);
    const wavBuf = encodeMonoWavBuffer(snippet, 22050);
    const decoded = decodeWavBuffer(wavBuf);
    expect(decoded).not.toBeNull();
    expect(decoded?.sampleRate).toBe(22050);
    expect(decoded?.samples.length).toBe(2048);
    expect(decoded?.samples[500]).toBeCloseTo(snippet[500], 3);
  });

  it('renders STFT spectrogram onto a mocked HTML5 canvas 2D context without errors', () => {
    const pcm = synthesizeRecordingPcm(PRELOADED_RECORDINGS[0]).slice(0, 22050);
    const spec = computeStftSpectrogram(pcm, 22050, { fftSize: 512, hopSize: 256 });

    const putImageData = vi.fn();
    const fillRect = vi.fn();
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      fillRect,
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 60 })),
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData,
    };

    const fakeCanvas = {
      width: 640,
      height: 240,
      getContext: vi.fn(() => mockCtx),
    } as unknown as HTMLCanvasElement;

    const rendered = renderSpectrogramToCanvas(fakeCanvas, spec, {
      colorMap: 'inferno',
      minFreqHz: 0,
      maxFreqHz: 10000,
      playbackProgress: 0.4,
      hoverPoint: { timeSec: 0.5, freqHz: 3200 },
    });

    expect(rendered).toBe(true);
    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(fillRect).toHaveBeenCalled();
  });
});
