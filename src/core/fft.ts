import type { AcousticDetection, ColorMapName, SpectrogramData } from './types';

export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function createHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  if (size <= 1) {
    win.fill(1);
    return win;
  }
  const denom = size - 1;
  for (let i = 0; i < size; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
  }
  return win;
}

/**
 * In-place iterative radix-2 Cooley-Tukey Fast Fourier Transform (DIT).
 * Input arrays `re` and `im` must share an identical power-of-two length.
 */
export function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0 || im.length !== n) {
    throw new Error(`FFT length must be a power of 2 (received ${n} / ${im.length})`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  // Cooley-Tukey butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < halfLen; j += 1) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + halfLen] * wRe - im[i + j + halfLen] * wIm;
        const vIm = re[i + j + halfLen] * wIm + im[i + j + halfLen] * wRe;

        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + halfLen] = uRe - vRe;
        im[i + j + halfLen] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

export interface StftOptions {
  readonly fftSize?: number;
  readonly hopSize?: number;
  readonly minDb?: number;
  readonly maxDb?: number;
}

/**
 * Computes a real Short-Time Fourier Transform (STFT) magnitude spectrogram in dB.
 */
export function computeStftSpectrogram(
  samples: Float32Array,
  sampleRate: number,
  options: StftOptions = {},
): SpectrogramData {
  const fftSize = nextPowerOfTwo(options.fftSize ?? 512);
  const hopSize = Math.max(32, Math.floor(options.hopSize ?? fftSize / 2));
  const minDb = options.minDb ?? -88;
  const maxDb = options.maxDb ?? -8;
  const numBins = (fftSize >> 1) + 1;
  const durationSec = samples.length / Math.max(sampleRate, 1);

  const numFrames =
    samples.length >= fftSize
      ? Math.floor((samples.length - fftSize) / hopSize) + 1
      : 1;

  const win = createHannWindow(fftSize);
  // Coherent gain normalization of Hann window (~0.5 * fftSize)
  const normScale = fftSize * 0.25;
  const magnitudesDb = new Float32Array(numFrames * numBins);

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  for (let frame = 0; frame < numFrames; frame += 1) {
    const start = frame * hopSize;
    re.fill(0);
    im.fill(0);

    const copyLen = Math.min(fftSize, samples.length - start);
    for (let i = 0; i < copyLen; i += 1) {
      re[i] = samples[start + i] * win[i];
    }

    fftRadix2(re, im);

    const rowOffset = frame * numBins;
    for (let bin = 0; bin < numBins; bin += 1) {
      const mag = Math.hypot(re[bin], im[bin]) / normScale;
      const db = 20 * Math.log10(mag + 1e-7);
      magnitudesDb[rowOffset + bin] = db < minDb ? minDb : db > maxDb ? maxDb : db;
    }
  }

  return {
    sampleRate,
    fftSize,
    hopSize,
    durationSec,
    numFrames,
    numBins,
    maxFreqHz: sampleRate / 2,
    magnitudesDb,
    minDb,
    maxDb,
  };
}

type RgbStop = readonly [number, number, number, number]; // [t, r, g, b]

const COLOR_STOPS: Record<ColorMapName, readonly RgbStop[]> = {
  inferno: [
    [0.0, 6, 4, 18],
    [0.2, 42, 14, 84],
    [0.42, 126, 30, 108],
    [0.64, 203, 65, 73],
    [0.84, 248, 152, 29],
    [1.0, 252, 254, 188],
  ],
  viridis: [
    [0.0, 18, 13, 44],
    [0.22, 49, 54, 124],
    [0.45, 33, 125, 139],
    [0.68, 45, 179, 122],
    [0.88, 155, 217, 60],
    [1.0, 253, 231, 37],
  ],
  'dawn-slate': [
    [0.0, 9, 20, 18],
    [0.22, 14, 52, 46],
    [0.45, 16, 108, 86],
    [0.68, 22, 163, 114],
    [0.86, 245, 158, 11],
    [1.0, 254, 243, 199],
  ],
};

export function sampleColorMap(
  colorMap: ColorMapName,
  rawT: number,
): readonly [number, number, number] {
  const t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
  const stops = COLOR_STOPS[colorMap];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const localT = (t - a[0]) / Math.max(b[0] - a[0], 1e-6);
      return [
        Math.round(a[1] + (b[1] - a[1]) * localT),
        Math.round(a[2] + (b[2] - a[2]) * localT),
        Math.round(a[3] + (b[3] - a[3]) * localT),
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

export function formatTimeSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export interface RenderSpectrogramOptions {
  readonly colorMap: ColorMapName;
  readonly minFreqHz: number;
  readonly maxFreqHz: number;
  readonly playbackProgress?: number; // 0..1
  readonly detections?: readonly AcousticDetection[];
  readonly selectedDetectionId?: string | null;
  readonly hoverPoint?: { readonly timeSec: number; readonly freqHz: number } | null;
}

export const SPECTROGRAM_MARGINS = {
  left: 52,
  right: 16,
  top: 14,
  bottom: 28,
} as const;

export function renderSpectrogramToCanvas(
  canvas: HTMLCanvasElement,
  data: SpectrogramData,
  options: RenderSpectrogramOptions,
): boolean {
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return false;

  const width = Math.max(canvas.width || 720, 200);
  const height = Math.max(canvas.height || 300, 120);
  const { left, right, top, bottom } = SPECTROGRAM_MARGINS;
  const plotW = Math.max(1, width - left - right);
  const plotH = Math.max(1, height - top - bottom);

  // Dark acoustic studio backdrop
  ctx.fillStyle = '#071311';
  ctx.fillRect(0, 0, width, height);

  const nyquist = data.maxFreqHz;
  const minFreq = Math.max(0, Math.min(options.minFreqHz, nyquist - 500));
  const maxFreq = Math.max(minFreq + 500, Math.min(options.maxFreqHz, Math.max(nyquist, 12000)));
  const dbSpan = Math.max(data.maxDb - data.minDb, 1);

  // Render pixel-accurate STFT spectrogram heatmap
  if (typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function') {
    const img = ctx.createImageData(plotW, plotH);
    const px = img.data;
    const freqPerBin = nyquist / Math.max(data.numBins - 1, 1);

    for (let y = 0; y < plotH; y += 1) {
      const freqNorm = 1 - y / Math.max(plotH - 1, 1);
      const freqHz = minFreq + freqNorm * (maxFreq - minFreq);
      const exactBin = freqHz / freqPerBin;
      const binLo = Math.floor(exactBin);
      const binHi = Math.min(data.numBins - 1, binLo + 1);
      const binFrac = exactBin - binLo;
      const outOfBand = exactBin < 0 || exactBin > data.numBins - 1;

      for (let x = 0; x < plotW; x += 1) {
        const framePos = (x / Math.max(plotW - 1, 1)) * Math.max(data.numFrames - 1, 0);
        const frameIdx = Math.min(data.numFrames - 1, Math.round(framePos));

        let norm = 0;
        if (!outOfBand) {
          const rowOff = frameIdx * data.numBins;
          const dbLo = data.magnitudesDb[rowOff + binLo] ?? data.minDb;
          const dbHi = data.magnitudesDb[rowOff + binHi] ?? dbLo;
          const db = dbLo + (dbHi - dbLo) * binFrac;
          // Apply gentle perceptual gamma boost to emphasize harmonic chirps
          const linear = Math.max(0, Math.min(1, (db - data.minDb) / dbSpan));
          norm = Math.pow(linear, 1.15);
        }

        const [r, g, b] = sampleColorMap(options.colorMap, norm);
        const off = (y * plotW + x) * 4;
        px[off] = r;
        px[off + 1] = g;
        px[off + 2] = b;
        px[off + 3] = 255;
      }
    }
    ctx.putImageData(img, left, top);
  }

  // Frequency gridlines (every 2 kHz)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#94b8ad';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  const freqStep = maxFreq - minFreq > 8000 ? 2000 : 1000;
  for (let f = Math.ceil(minFreq / freqStep) * freqStep; f <= maxFreq; f += freqStep) {
    const y = top + (1 - (f - minFreq) / (maxFreq - minFreq)) * plotH;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${(f / 1000).toFixed(0)} kHz`, left - 7, y);
  }

  // Time axis ticks
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const tickStep = data.durationSec <= 10 ? 1 : data.durationSec <= 30 ? 5 : 10;
  for (let t = 0; t <= data.durationSec + 0.001; t += tickStep) {
    const x = left + (t / Math.max(data.durationSec, 0.001)) * plotW;
    ctx.beginPath();
    ctx.moveTo(x, top + plotH);
    ctx.lineTo(x, top + plotH + 5);
    ctx.stroke();
    ctx.fillText(`${t.toFixed(0)}s`, x, top + plotH + 8);
  }

  // Detection callout overlays
  if (options.detections && options.detections.length > 0) {
    for (const det of options.detections) {
      const isSelected = det.id === options.selectedDetectionId;
      const x1 = left + (det.beginTimeSec / Math.max(data.durationSec, 0.001)) * plotW;
      const x2 = left + (det.endTimeSec / Math.max(data.durationSec, 0.001)) * plotW;
      const clampedLow = Math.max(minFreq, Math.min(maxFreq, det.lowFreqHz));
      const clampedHigh = Math.max(minFreq, Math.min(maxFreq, det.highFreqHz));
      const yTop = top + (1 - (clampedHigh - minFreq) / (maxFreq - minFreq)) * plotH;
      const yBot = top + (1 - (clampedLow - minFreq) / (maxFreq - minFreq)) * plotH;

      const boxW = Math.max(6, x2 - x1);
      const boxH = Math.max(10, yBot - yTop);

      ctx.fillStyle = isSelected ? 'rgba(245, 158, 11, 0.18)' : 'rgba(16, 185, 129, 0.10)';
      ctx.fillRect(x1, yTop, boxW, boxH);

      ctx.strokeStyle = isSelected ? '#fbbf24' : 'rgba(52, 211, 153, 0.85)';
      ctx.lineWidth = isSelected ? 2 : 1.25;
      ctx.strokeRect(x1, yTop, boxW, boxH);

      const label = `${det.commonName} ${Math.round(det.confidence * 100)}%`;
      ctx.font = '600 10px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText ? ctx.measureText(label).width : label.length * 6;
      const pillW = tw + 10;
      const pillH = 16;
      const pillX = Math.min(left + plotW - pillW - 2, Math.max(left + 2, x1));
      const pillY = Math.max(top + 2, yTop - pillH - 2);

      ctx.fillStyle = isSelected ? 'rgba(180, 83, 9, 0.92)' : 'rgba(6, 78, 59, 0.88)';
      ctx.fillRect(pillX, pillY, pillW, pillH);
      ctx.fillStyle = '#fef3c7';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + 5, pillY + pillH / 2);
    }
  }

  // Hover inspection crosshair
  if (options.hoverPoint) {
    const hx =
      left + (options.hoverPoint.timeSec / Math.max(data.durationSec, 0.001)) * plotW;
    const hy =
      top +
      (1 - (options.hoverPoint.freqHz - minFreq) / Math.max(maxFreq - minFreq, 1)) * plotH;
    if (hx >= left && hx <= left + plotW && hy >= top && hy <= top + plotH) {
      ctx.strokeStyle = 'rgba(254, 243, 199, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, top);
      ctx.lineTo(hx, top + plotH);
      ctx.moveTo(left, hy);
      ctx.lineTo(left + plotW, hy);
      ctx.stroke();
    }
  }

  // Playback cursor line
  if (
    typeof options.playbackProgress === 'number' &&
    options.playbackProgress >= 0 &&
    options.playbackProgress <= 1
  ) {
    const px = left + options.playbackProgress * plotW;
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, top + plotH);
    ctx.stroke();
  }

  // Plot frame border
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.32)';
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, plotW, plotH);

  return true;
}
