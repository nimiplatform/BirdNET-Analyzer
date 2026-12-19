import { BIRD_SPECIES_CATALOG } from './species';
import type {
  AcousticDetection,
  BirdSpeciesProfile,
  FieldRecording,
  HabitatType,
  SpectrogramData,
} from './types';

export interface DetectionOptions {
  readonly sensitivity: number; // 0.1..0.95 (higher = more sensitive / lower confidence floor)
  readonly minFreqHz: number;
  readonly maxFreqHz: number;
  readonly recording: Pick<FieldRecording, 'id' | 'fileName' | 'habitat'>;
}

interface BurstWindow {
  readonly startFrame: number;
  readonly endFrame: number;
}

interface SegmentFeatures {
  readonly beginTimeSec: number;
  readonly endTimeSec: number;
  readonly peakFreqHz: number;
  readonly centroidHz: number;
  readonly lowFreqHz: number;
  readonly highFreqHz: number;
  readonly peakDb: number;
  readonly snrDb: number;
  readonly onsetRateHz: number;
  readonly freqSlopeHzPerSec: number;
  readonly peakStdHz: number;
}

export function sensitivityToMinConfidence(sensitivity: number): number {
  const clamped = Math.max(0.1, Math.min(0.95, sensitivity));
  return Number(Math.max(0.15, Math.min(0.92, 1.08 - clamped * 0.92)).toFixed(2));
}

function scoreSpeciesMatch(
  species: BirdSpeciesProfile,
  feat: SegmentFeatures,
  habitat: HabitatType | undefined,
): number {
  const bandCenter = (species.freqMinHz + species.freqMaxHz) * 0.5;
  const bandHalfWidth = Math.max(450, (species.freqMaxHz - species.freqMinHz) * 0.5);

  // 1. Peak frequency proximity to species peak & fundamental band
  const peakDist = Math.abs(feat.peakFreqHz - species.peakFreqHz) / (bandHalfWidth * 1.15);
  const peakScore = Math.exp(-0.5 * peakDist * peakDist);

  const centroidDist = Math.abs(feat.centroidHz - bandCenter) / (bandHalfWidth * 1.15);
  const centroidScore = Math.exp(-0.5 * centroidDist * centroidDist);

  // 2. Band overlap IoU between detected [lowFreqHz, highFreqHz] and species [freqMinHz, freqMaxHz]
  const interLo = Math.max(feat.lowFreqHz, species.freqMinHz);
  const interHi = Math.min(feat.highFreqHz, species.freqMaxHz);
  const inter = Math.max(0, interHi - interLo);
  const union =
    Math.max(feat.highFreqHz, species.freqMaxHz) -
    Math.min(feat.lowFreqHz, species.freqMinHz);
  const overlapScore = union > 0 ? inter / union : 0;

  // 3. Acoustic call-pattern signature match (modulation cadence, slope, frequency span)
  let patternScore = 0.55;
  switch (species.callPattern) {
    case 'flute-phrase': {
      // Moderate cadence (1–3.2 notes/s), mellow moderate spread, mid-low register
      const cadence = Math.exp(-Math.pow((feat.onsetRateHz - 2.0) / 1.4, 2));
      const register = feat.peakFreqHz <= 3500 ? 1.0 : 0.45;
      patternScore = 0.6 * cadence + 0.4 * register;
      break;
    }
    case 'two-tone-saw': {
      // Steady alternating cadence (~2.8–4.8 notes/s), near-zero net slope, clean bimodal std
      const cadence = Math.exp(-Math.pow((feat.onsetRateHz - 3.6) / 1.5, 2));
      const flatSlope = Math.exp(-Math.pow(feat.freqSlopeHzPerSec / 650, 2));
      patternScore = 0.55 * cadence + 0.45 * flatSlope;
      break;
    }
    case 'descending-trill': {
      // Negative frequency slope + brisk cadence
      const descending =
        feat.freqSlopeHzPerSec < -250
          ? 1.0
          : feat.freqSlopeHzPerSec < -80
            ? 0.72
            : 0.25;
      const brisk = Math.exp(-Math.pow((feat.onsetRateHz - 4.8) / 2.4, 2));
      patternScore = 0.65 * descending + 0.35 * brisk;
      break;
    }
    case 'rapid-chatter': {
      // High syllable onset rate (>3.6/s) and wide frequency excursion
      const rapid = feat.onsetRateHz >= 3.2 ? Math.min(1, feat.onsetRateHz / 4.8) : 0.35;
      const wide = Math.min(1, feat.peakStdHz / 750);
      patternScore = 0.65 * rapid + 0.35 * wide;
      break;
    }
    case 'liquid-warble': {
      // High peak frequency (>4.5 kHz) with wide frequency sweeps
      const highReg = feat.highFreqHz >= 6000 ? 1.0 : 0.45;
      const sweep = Math.min(1, feat.peakStdHz / 650);
      patternScore = 0.55 * highReg + 0.45 * sweep;
      break;
    }
    case 'melodic-repeat': {
      const cadence = Math.exp(-Math.pow((feat.onsetRateHz - 2.8) / 1.6, 2));
      patternScore = 0.7 * cadence + 0.3;
      break;
    }
  }

  // 4. Signal-to-noise clarity factor
  const snrScore = Math.max(0.25, Math.min(1, feat.snrDb / 28));

  // 5. Gentle habitat prior (does not override acoustic mismatch)
  const habitatBonus = habitat && species.habitat === habitat ? 0.06 : 0;

  const raw =
    peakScore * 0.34 +
    centroidScore * 0.20 +
    overlapScore * 0.22 +
    patternScore * 0.18 +
    snrScore * 0.06 +
    habitatBonus;

  return Math.max(0.05, Math.min(0.99, raw));
}

function extractSegmentFeatures(
  spec: SpectrogramData,
  burst: BurstWindow,
  binLo: number,
  binHi: number,
  noiseFloorDb: number,
): SegmentFeatures {
  const freqPerBin = spec.maxFreqHz / Math.max(spec.numBins - 1, 1);
  const frameDur = spec.hopSize / Math.max(spec.sampleRate, 1);

  const beginTimeSec = Number((burst.startFrame * frameDur).toFixed(2));
  const endTimeSec = Number(
    Math.min(spec.durationSec, (burst.endFrame + 1) * frameDur).toFixed(2),
  );

  let weightedFreqSum = 0;
  let totalWeight = 0;
  let peakDb = spec.minDb;
  let peakFreqHz = (binLo + binHi) * 0.5 * freqPerBin;

  const framePeaksHz: number[] = [];
  const frameTimesSec: number[] = [];
  const frameEnergies: number[] = [];

  for (let f = burst.startFrame; f <= burst.endFrame; f += 1) {
    const rowOff = f * spec.numBins;
    let fPeakDb = spec.minDb;
    let fPeakBin = binLo;
    let fEnergy = 0;

    for (let b = binLo; b <= binHi; b += 1) {
      const db = spec.magnitudesDb[rowOff + b];
      if (db > fPeakDb) {
        fPeakDb = db;
        fPeakBin = b;
      }
      const excess = Math.max(0, db - (noiseFloorDb + 8));
      if (excess > 0) {
        fEnergy += excess * excess;
      }
    }

    if (fPeakDb > peakDb) {
      peakDb = fPeakDb;
      peakFreqHz = fPeakBin * freqPerBin;
    }

    frameEnergies.push(fEnergy);
    if (fPeakDb > noiseFloorDb + 12) {
      const fHz = fPeakBin * freqPerBin;
      const w = Math.max(1, fPeakDb - noiseFloorDb);
      framePeaksHz.push(fHz);
      frameTimesSec.push((f - burst.startFrame) * frameDur);
      weightedFreqSum += fHz * w;
      totalWeight += w;
    }
  }

  // Compute fundamental vocalization band from per-frame fundamental peaks
  // (ignores faint 2nd/3rd overtone harmonics that sit an octave above the true pitch)
  let lowFreqHz = peakFreqHz - 500;
  let highFreqHz = peakFreqHz + 500;
  if (framePeaksHz.length >= 2) {
    const sortedPeaks = [...framePeaksHz].sort((a, b) => a - b);
    const p05 = sortedPeaks[Math.floor((sortedPeaks.length - 1) * 0.05)];
    const p95 = sortedPeaks[Math.floor((sortedPeaks.length - 1) * 0.95)];
    lowFreqHz = Math.max(200, Math.round(p05 - 250));
    highFreqHz = Math.max(lowFreqHz + 400, Math.round(p95 + 250));
  } else {
    lowFreqHz = Math.max(200, Math.round(lowFreqHz));
    highFreqHz = Math.max(lowFreqHz + 400, Math.round(highFreqHz));
  }

  const centroidHz = Math.round(
    totalWeight > 0 ? weightedFreqSum / totalWeight : peakFreqHz,
  );
  // Use dominant fundamental frequency near weighted centroid if peak jumped to an isolated spike
  const dominantPeakHz =
    framePeaksHz.length >= 3 ? Math.round(centroidHz * 0.65 + peakFreqHz * 0.35) : Math.round(peakFreqHz);

  // Count distinct syllable peaks (local energy maxima separated by >= 70ms)
  const minPeakGapFrames = Math.max(2, Math.round(0.075 / Math.max(frameDur, 0.005)));
  const maxFrameEnergy = frameEnergies.reduce((m, v) => (v > m ? v : m), 0);
  const energyThresh = maxFrameEnergy * 0.22;
  let onsetCount = 0;
  let lastOnsetFrame = -minPeakGapFrames;
  for (let i = 1; i < frameEnergies.length - 1; i += 1) {
    if (
      frameEnergies[i] > energyThresh &&
      frameEnergies[i] >= frameEnergies[i - 1] &&
      frameEnergies[i] >= frameEnergies[i + 1] &&
      i - lastOnsetFrame >= minPeakGapFrames
    ) {
      onsetCount += 1;
      lastOnsetFrame = i;
    }
  }
  const dur = Math.max(0.25, endTimeSec - beginTimeSec);
  const onsetRateHz = Math.max(1, onsetCount) / dur;

  // Compute frequency contour linear slope and std deviation across active frames
  let freqSlopeHzPerSec = 0;
  let peakStdHz = 0;
  if (framePeaksHz.length >= 3) {
    const n = framePeaksHz.length;
    let meanT = 0;
    let meanF = 0;
    for (let i = 0; i < n; i += 1) {
      meanT += frameTimesSec[i];
      meanF += framePeaksHz[i];
    }
    meanT /= n;
    meanF /= n;

    let num = 0;
    let den = 0;
    let varF = 0;
    for (let i = 0; i < n; i += 1) {
      const dt = frameTimesSec[i] - meanT;
      const df = framePeaksHz[i] - meanF;
      num += dt * df;
      den += dt * dt;
      varF += df * df;
    }
    freqSlopeHzPerSec = den > 1e-6 ? num / den : 0;
    peakStdHz = Math.sqrt(varF / n);
  }

  return {
    beginTimeSec,
    endTimeSec,
    peakFreqHz: dominantPeakHz,
    centroidHz,
    lowFreqHz,
    highFreqHz,
    peakDb: Number(peakDb.toFixed(1)),
    snrDb: Math.max(0, peakDb - noiseFloorDb),
    onsetRateHz,
    freqSlopeHzPerSec,
    peakStdHz,
  };
}

/**
 * Deterministic acoustic peak & birdsong species detector operating directly on
 * real STFT spectrogram data. Works identically for preloaded field recordings
 * and uploaded user WAV/MP3/OGG files.
 */
export function detectAcousticSpecies(
  spec: SpectrogramData,
  options: DetectionOptions,
): AcousticDetection[] {
  if (spec.numFrames === 0 || spec.numBins === 0) return [];

  const freqPerBin = spec.maxFreqHz / Math.max(spec.numBins - 1, 1);
  const minBandHz = Math.max(800, options.minFreqHz);
  const maxBandHz = Math.max(minBandHz + 500, Math.min(options.maxFreqHz, spec.maxFreqHz));

  const binLo = Math.max(1, Math.floor(minBandHz / freqPerBin));
  const binHi = Math.min(spec.numBins - 1, Math.ceil(maxBandHz / freqPerBin));
  if (binLo >= binHi) return [];

  // Estimate per-frame max dB inside the avian bandpass
  const frameMaxDb = new Float32Array(spec.numFrames);
  const sortedDb: number[] = [];

  for (let f = 0; f < spec.numFrames; f += 1) {
    const rowOff = f * spec.numBins;
    let maxVal = spec.minDb;
    for (let b = binLo; b <= binHi; b += 1) {
      const db = spec.magnitudesDb[rowOff + b];
      if (db > maxVal) maxVal = db;
    }
    frameMaxDb[f] = maxVal;
    sortedDb.push(maxVal);
  }

  sortedDb.sort((a, b) => a - b);
  const noiseFloorDb = sortedDb[Math.floor(sortedDb.length * 0.25)] ?? spec.minDb;
  const peakGlobalDb = sortedDb[sortedDb.length - 1] ?? spec.minDb;
  if (peakGlobalDb - noiseFloorDb < 8) {
    // Recording is essentially flat noise / silence
    return [];
  }

  const activeThreshDb = Math.max(noiseFloorDb + 11, peakGlobalDb - 24);
  const frameDur = spec.hopSize / Math.max(spec.sampleRate, 1);
  const maxGapFrames = Math.max(4, Math.round(0.42 / Math.max(frameDur, 0.005)));
  const minBurstFrames = Math.max(3, Math.round(0.18 / Math.max(frameDur, 0.005)));

  // Collect contiguous vocalization phrase bursts
  const bursts: BurstWindow[] = [];
  let inBurst = false;
  let burstStart = 0;
  let lastActive = 0;

  for (let f = 0; f < spec.numFrames; f += 1) {
    const active = frameMaxDb[f] >= activeThreshDb;
    if (active) {
      if (!inBurst) {
        inBurst = true;
        burstStart = f;
      }
      lastActive = f;
    } else if (inBurst && f - lastActive > maxGapFrames) {
      if (lastActive - burstStart + 1 >= minBurstFrames) {
        bursts.push({ startFrame: burstStart, endFrame: lastActive });
      }
      inBurst = false;
    }
  }
  if (inBurst && lastActive - burstStart + 1 >= minBurstFrames) {
    bursts.push({ startFrame: burstStart, endFrame: lastActive });
  }

  const minConf = sensitivityToMinConfidence(options.sensitivity);
  const detections: AcousticDetection[] = [];

  for (let i = 0; i < bursts.length; i += 1) {
    const burst = bursts[i];
    const feat = extractSegmentFeatures(spec, burst, binLo, binHi, noiseFloorDb);

    let bestSpecies = BIRD_SPECIES_CATALOG[0];
    let bestScore = -1;

    for (const species of BIRD_SPECIES_CATALOG) {
      const score = scoreSpeciesMatch(species, feat, options.recording.habitat);
      if (score > bestScore) {
        bestScore = score;
        bestSpecies = species;
      }
    }

    const confidence = Number(bestScore.toFixed(2));
    if (confidence >= minConf) {
      detections.push({
        id: `${options.recording.id}-det-${i + 1}-${bestSpecies.speciesCode}`,
        recordingId: options.recording.id,
        recordingFileName: options.recording.fileName,
        speciesCode: bestSpecies.speciesCode,
        commonName: bestSpecies.commonName,
        scientificName: bestSpecies.scientificName,
        confidence,
        beginTimeSec: feat.beginTimeSec,
        endTimeSec: feat.endTimeSec,
        lowFreqHz: feat.lowFreqHz,
        highFreqHz: feat.highFreqHz,
        peakFreqHz: feat.peakFreqHz,
        peakDb: feat.peakDb,
        habitat: bestSpecies.habitat,
      });
    }
  }

  return detections.sort((a, b) => a.beginTimeSec - b.beginTimeSec);
}
