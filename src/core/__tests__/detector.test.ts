import { describe, expect, it } from 'vitest';
import { detectAcousticSpecies, sensitivityToMinConfidence } from '@/core/detector';
import { computeStftSpectrogram } from '@/core/fft';
import { PRELOADED_RECORDINGS } from '@/core/species';
import { synthesizeRecordingPcm } from '@/core/synth';

describe('Deterministic Acoustic Peak & Species Detector', () => {
  function runDetectorForPreset(presetId: string, sensitivity = 0.62) {
    const rec = PRELOADED_RECORDINGS.find((r) => r.id === presetId);
    if (!rec) throw new Error(`Missing preset ${presetId}`);
    const pcm = synthesizeRecordingPcm(rec);
    const spec = computeStftSpectrogram(pcm, rec.sampleRate, { fftSize: 512, hopSize: 256 });
    return detectAcousticSpecies(spec, {
      sensitivity,
      minFreqHz: 0,
      maxFreqHz: 10000,
      recording: rec,
    });
  }

  it('detects Common Blackbird in Dawn Chorus recording', () => {
    const dets = runDetectorForPreset('dawn-chorus-blackbird');
    expect(dets.length).toBeGreaterThanOrEqual(2);
    const speciesCodes = dets.map((d) => d.speciesCode);
    expect(speciesCodes).toContain('eurbla');
    const blackbird = dets.find((d) => d.speciesCode === 'eurbla')!;
    expect(blackbird.commonName).toBe('Common Blackbird');
    expect(blackbird.scientificName).toBe('Turdus merula');
    expect(blackbird.confidence).toBeGreaterThanOrEqual(0.6);
    expect(blackbird.peakFreqHz).toBeGreaterThan(1500);
    expect(blackbird.peakFreqHz).toBeLessThan(4500);
  });

  it('detects Great Tit and Common Chaffinch in Pine Ridge recording', () => {
    const dets = runDetectorForPreset('pine-ridge-tit-chaffinch');
    const speciesCodes = dets.map((d) => d.speciesCode);
    expect(speciesCodes).toContain('gretit1');
    expect(speciesCodes).toContain('comcha');
  });

  it('detects Eurasian Reed Warbler in Wetland Dusk recording', () => {
    const dets = runDetectorForPreset('wetland-dusk-reed-warbler');
    const speciesCodes = dets.map((d) => d.speciesCode);
    expect(speciesCodes).toContain('eurwar1');
  });

  it('detects European Robin in Backyard recording', () => {
    const dets = runDetectorForPreset('backyard-european-robin');
    const speciesCodes = dets.map((d) => d.speciesCode);
    expect(speciesCodes).toContain('eurrob1');
  });

  it('returns zero detections on flat silent PCM audio and scales cutoff by sensitivity', () => {
    const silent = new Float32Array(22050 * 2);
    const spec = computeStftSpectrogram(silent, 22050, { fftSize: 512, hopSize: 256 });
    const dets = detectAcousticSpecies(spec, {
      sensitivity: 0.9,
      minFreqHz: 0,
      maxFreqHz: 10000,
      recording: PRELOADED_RECORDINGS[0],
    });
    expect(dets).toEqual([]);

    expect(sensitivityToMinConfidence(0.2)).toBeGreaterThan(sensitivityToMinConfidence(0.85));
    const strictDets = runDetectorForPreset('dawn-chorus-blackbird', 0.15);
    const sensitiveDets = runDetectorForPreset('dawn-chorus-blackbird', 0.9);
    expect(sensitiveDets.length).toBeGreaterThanOrEqual(strictDets.length);
  });
});
