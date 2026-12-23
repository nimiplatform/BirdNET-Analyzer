// @vitest-environment node
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BirdNetPythonBackend } from '../../src-electron/backend';
import { PRELOADED_RECORDINGS } from '@/core/species';
import { parseRavenTsvToSightings, RAVEN_TSV_HEADERS } from '@/core/export-import';
import { encodeMonoWavBuffer, synthesizeRecordingPcm } from '@/core/synth';
import type { BirdNetEngineAnalysisResult, BirdNetEngineHealth } from '@/core/birdnetEngine';

describe('Embedded Upstream Python BirdNET-Analyzer 3.0 ONNX Engine', () => {
  const repoRoot = process.cwd();
  const modelCacheRoot = path.join(repoRoot, '.nimi', 'local', 'birdnet-test-userdata');
  let backend: BirdNetPythonBackend;

  beforeAll(async () => {
    backend = new BirdNetPythonBackend(repoRoot, modelCacheRoot);
    await backend.waitForReady();
  }, 60_000);

  afterAll(async () => {
    if (backend) {
      await backend.stop();
    }
  }, 20_000);

  it('boots portable Python 3.12 + birdnet_analyzer 3.0 + onnxruntime and rejects unauthorized requests', async () => {
    const info = await backend.waitForReady();
    const unauthorized = await fetch(`${info.origin}/health`);
    expect(unauthorized.status).toBe(401);

    const { status, data } = await backend.requestJson<BirdNetEngineHealth>('/health');
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.python).toMatch(/^3\.12\./);
    expect(data.birdnetAnalyzerVersion).toBe('3.0.0');
    expect(data.birdnetVersion.length).toBeGreaterThan(0);
    expect(data.onnxruntimeVersion.length).toBeGreaterThan(0);
    expect(data.exampleWavAvailable).toBe(true);
  });

  it('serves the official upstream Cornell soundscape.wav audio fixture', async () => {
    const res = await backend.requestBinary('/example-audio');
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(5_000_000);
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
  });

  it(
    'runs real BirdNET 3.0 ONNX species inference on upstream soundscape.wav and exports authentic Raven TSV + BirdNET CSV',
    async () => {
      const { status, data } = await backend.requestJson<BirdNetEngineAnalysisResult>(
        '/analyze',
        {
          method: 'POST',
          body: {
            example: true,
            minConf: 0.25,
            fmin: 0,
            fmax: 15000,
          },
        },
      );

      expect(status).toBe(200);
      expect(data.ok).toBe(true);
      expect(data.engine).toBe('birdnet_analyzer');
      expect(data.modelVersion).toBe('3.0');
      expect(data.birdnetAnalyzerVersion).toBe('3.0.0');
      expect(data.fileName).toBe('soundscape.wav');
      expect(data.durationSec).toBeGreaterThan(30);
      expect(data.sampleRate).toBeGreaterThan(16000);

      // Authentic neural detections from Cornell soundscape.wav
      expect(data.detections.length).toBeGreaterThan(0);
      for (const det of data.detections) {
        expect(det.commonName.length).toBeGreaterThan(0);
        expect(det.scientificName.length).toBeGreaterThan(0);
        expect(det.confidence).toBeGreaterThanOrEqual(0.25);
        expect(det.confidence).toBeLessThanOrEqual(1);
        expect(det.beginTimeSec).toBeGreaterThanOrEqual(0);
        expect(det.endTimeSec).toBeGreaterThan(det.beginTimeSec);
      }

      // Authentic upstream BirdNET 3.0 Raven Selection Table (.tsv) & BirdNET CSV + round-trip parse
      expect(data.ravenTsv).toContain(RAVEN_TSV_HEADERS.join('\t'));
      expect(data.resultsCsv).toContain('Start (s),End (s),Scientific name,Common name,Confidence');
      const parsedSightings = parseRavenTsvToSightings(data.ravenTsv);
      expect(parsedSightings.length).toBe(data.detections.length);
      expect(parsedSightings.some((s) => s.commonName === 'Black-capped Chickadee')).toBe(true);
    },
    240_000,
  );

  it(
    'analyzes a freshly encoded synthetic WAV upload through the BirdNET 3.0 ONNX pipeline',
    async () => {
      const preset = PRELOADED_RECORDINGS[0];
      const pcm = synthesizeRecordingPcm(preset);
      const wavBuf = encodeMonoWavBuffer(pcm, preset.sampleRate);
      const audioBase64 = Buffer.from(wavBuf).toString('base64');

      const { status, data } = await backend.requestJson<BirdNetEngineAnalysisResult>(
        '/analyze',
        {
          method: 'POST',
          body: {
            audioBase64,
            fileName: 'synthetic-blackbird.wav',
            minConf: 0.25,
            fmin: 500,
            fmax: 10000,
          },
        },
      );

      expect(status).toBe(200);
      expect(data.ok).toBe(true);
      expect(data.engine).toBe('birdnet_analyzer');
      expect(data.fileName).toBe('synthetic-blackbird.wav');
      expect(data.durationSec).toBeGreaterThan(3);
      expect(data.sampleRate).toBe(preset.sampleRate);
      expect(Array.isArray(data.detections)).toBe(true);
    },
    120_000,
  );
});
