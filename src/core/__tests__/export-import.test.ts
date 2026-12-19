import { describe, expect, it } from 'vitest';
import {
  EBIRD_CSV_HEADERS,
  exportDetectionsToRavenTsv,
  exportSightingsToEbirdCsv,
  exportSightingsToJson,
  exportSightingsToRavenTsv,
  parseEbirdCsvToSightings,
  parseRavenTsvToSightings,
  parseSightingsJson,
  RAVEN_TSV_HEADERS,
} from '@/core/export-import';
import { SEED_FIELD_SIGHTINGS } from '@/core/species';
import {
  BIRDNET_STORAGE_KEY,
  createDefaultStudioState,
  loadStudioState,
  saveStudioState,
} from '@/core/storage';
import type { AcousticDetection } from '@/core/types';

describe('Raven .tsv, eBird CSV, JSON Export/Import & Storage', () => {
  it('exports and round-trip imports authentic BirdNET Raven Selection Tables (.tsv)', () => {
    const detections: AcousticDetection[] = [
      {
        id: 'det-1',
        recordingId: 'dawn-chorus-blackbird',
        recordingFileName: 'dawn_chorus.wav',
        speciesCode: 'eurbla',
        commonName: 'Common Blackbird',
        scientificName: 'Turdus merula',
        confidence: 0.9234,
        beginTimeSec: 0.45,
        endTimeSec: 2.5,
        lowFreqHz: 1800,
        highFreqHz: 3900,
        peakFreqHz: 2680,
        peakDb: -16.2,
        habitat: 'woodland',
      },
    ];

    const tsv = exportDetectionsToRavenTsv(detections);
    const [headerLine, rowLine] = tsv.trim().split('\n');
    expect(headerLine.split('\t')).toEqual([...RAVEN_TSV_HEADERS]);
    expect(rowLine).toContain('Common Blackbird\tTurdus merula\teurbla\t0.9234');
    expect(rowLine).toContain('Spectrogram 1\t1\t0.45\t1800\t3900\tdawn_chorus.wav');

    const imported = parseRavenTsvToSightings(tsv);
    expect(imported).toHaveLength(1);
    expect(imported[0].commonName).toBe('Common Blackbird');
    expect(imported[0].scientificName).toBe('Turdus merula');
    expect(imported[0].speciesCode).toBe('eurbla');
    expect(imported[0].confidence).toBeCloseTo(0.92, 2);
    expect(imported[0].peakFreqHz).toBe(2850);

    // Export full sightings to Raven TSV & re-parse
    const sightingsTsv = exportSightingsToRavenTsv(SEED_FIELD_SIGHTINGS);
    const reimported = parseRavenTsvToSightings(sightingsTsv);
    expect(reimported).toHaveLength(SEED_FIELD_SIGHTINGS.length);
  });

  it('rejects malformed Raven TSV missing species headers', () => {
    expect(() => parseRavenTsvToSightings('ColA\tColB\n1\t2\n')).toThrow(/missing species columns/i);
  });

  it('exports and round-trip imports eBird Record Format CSV with quoted commas', () => {
    const customSighting = {
      ...SEED_FIELD_SIGHTINGS[0],
      locationName: 'Sapsucker Woods, North Loop "A"',
      notes: 'Fluted song, clear dawn, perched high',
    };

    const csv = exportSightingsToEbirdCsv([customSighting, SEED_FIELD_SIGHTINGS[3]]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe(EBIRD_CSV_HEADERS.join(','));
    expect(lines[1]).toContain('"Sapsucker Woods, North Loop ""A"""');
    expect(lines[1]).toContain('04/18/2026');

    const parsed = parseEbirdCsvToSightings(csv);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].commonName).toBe('Common Blackbird');
    expect(parsed[0].scientificName).toBe('Turdus merula');
    expect(parsed[0].locationName).toBe('Sapsucker Woods, North Loop "A"');
    expect(parsed[0].observedDate).toBe('2026-04-18');
    expect(parsed[1].commonName).toBe('Eurasian Reed Warbler');
  });

  it('rejects invalid eBird CSV and invalid JSON cleanly', () => {
    expect(() => parseEbirdCsvToSightings('Foo,Bar\n1,2\n')).toThrow(/Common Name/i);
    expect(() => parseSightingsJson('{broken')).toThrow(/Invalid JSON/i);
    expect(() => parseSightingsJson('{"hello":"world"}')).toThrow(/Invalid BirdNET JSON/i);
  });

  it('round-trips Studio JSON backups and handles corrupt localStorage safely', () => {
    const json = exportSightingsToJson(SEED_FIELD_SIGHTINGS);
    const parsed = parseSightingsJson(json);
    expect(parsed).toHaveLength(SEED_FIELD_SIGHTINGS.length);
    expect(parsed[0].speciesCode).toBe(SEED_FIELD_SIGHTINGS[0].speciesCode);

    const backing = new Map<string, string>();
    const fakeStore = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
    };

    const initial = createDefaultStudioState();
    saveStudioState({ ...initial, settings: { ...initial.settings, colorMap: 'viridis' } }, fakeStore);
    const loaded = loadStudioState(fakeStore);
    expect(loaded.settings.colorMap).toBe('viridis');

    backing.set(BIRDNET_STORAGE_KEY, '{corrupt json');
    const recovered = loadStudioState(fakeStore);
    expect(recovered.sightings.length).toBe(SEED_FIELD_SIGHTINGS.length);
  });
});
