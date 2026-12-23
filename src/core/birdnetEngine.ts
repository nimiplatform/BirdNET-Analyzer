/**
 * Renderer bridge to the embedded Native Electron Python `birdnet_analyzer` engine
 * (BirdNET 3.0 ONNX Runtime).
 */

import type { AcousticDetection, HabitatType } from './types';

export interface BirdNetEngineHealth {
  readonly ok: boolean;
  readonly python: string;
  readonly birdnetVersion: string;
  readonly birdnetAnalyzerVersion: string;
  readonly onnxruntimeVersion: string;
  readonly modelVersion: string;
  readonly exampleWavAvailable: boolean;
  readonly modelDir: string;
}

export interface BirdNetEngineDetectionRow {
  readonly id: string;
  readonly speciesCode: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly confidence: number;
  readonly beginTimeSec: number;
  readonly endTimeSec: number;
  readonly lowFreqHz: number;
  readonly highFreqHz: number;
  readonly peakFreqHz: number;
  readonly recordingFileName: string;
}

export interface BirdNetEngineAnalysisResult {
  readonly ok: boolean;
  readonly engine: string;
  readonly modelVersion: string;
  readonly birdnetVersion: string;
  readonly birdnetAnalyzerVersion: string;
  readonly fileName: string;
  readonly durationSec: number;
  readonly sampleRate: number;
  readonly detections: readonly BirdNetEngineDetectionRow[];
  readonly ravenTsv: string;
  readonly resultsCsv: string;
  readonly error?: string;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function fetchBirdNetEngineHealth(): Promise<BirdNetEngineHealth | null> {
  try {
    const res = await fetch('/api/nimi-birdnet/health', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as BirdNetEngineHealth;
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

export async function fetchExampleSoundscapeWav(): Promise<ArrayBuffer> {
  const res = await fetch('/api/nimi-birdnet/example-audio', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Could not load upstream example soundscape.wav (HTTP ${res.status}).`);
  }
  return res.arrayBuffer();
}

export async function runBirdNetEngineAnalysis(options: {
  readonly example?: boolean;
  readonly audioBuffer?: ArrayBuffer;
  readonly fileName?: string;
  readonly minConf?: number;
  readonly sensitivity?: number;
  readonly fmin?: number;
  readonly fmax?: number;
  readonly overlap?: number;
  readonly lat?: number | null;
  readonly lon?: number | null;
  readonly week?: number | null;
}): Promise<BirdNetEngineAnalysisResult> {
  const body = {
    ...(options.example ? { example: true } : {}),
    ...(options.audioBuffer ? { audioBase64: arrayBufferToBase64(options.audioBuffer) } : {}),
    ...(options.fileName ? { fileName: options.fileName } : {}),
    ...(options.minConf !== undefined ? { minConf: options.minConf } : {}),
    ...(options.sensitivity !== undefined ? { sensitivity: options.sensitivity } : {}),
    ...(options.fmin !== undefined ? { fmin: options.fmin } : {}),
    ...(options.fmax !== undefined ? { fmax: options.fmax } : {}),
    ...(options.overlap !== undefined ? { overlap: options.overlap } : {}),
    ...(options.lat !== undefined ? { lat: options.lat } : {}),
    ...(options.lon !== undefined ? { lon: options.lon } : {}),
    ...(options.week !== undefined ? { week: options.week } : {}),
  };

  const res = await fetch('/api/nimi-birdnet/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as BirdNetEngineAnalysisResult;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `BirdNET analysis failed (HTTP ${res.status}).`);
  }
  return data;
}

export function mapEngineDetectionsToAcousticDetections(
  rows: readonly BirdNetEngineDetectionRow[],
  recordingId: string,
  habitat: HabitatType,
): AcousticDetection[] {
  return rows.map((row) => ({
    id: `${recordingId}-${row.id}`,
    recordingId,
    recordingFileName: row.recordingFileName,
    speciesCode: row.speciesCode,
    commonName: row.commonName,
    scientificName: row.scientificName,
    confidence: row.confidence,
    beginTimeSec: row.beginTimeSec,
    endTimeSec: row.endTimeSec,
    lowFreqHz: row.lowFreqHz,
    highFreqHz: row.highFreqHz,
    peakFreqHz: row.peakFreqHz,
    peakDb: -18,
    habitat,
  }));
}
