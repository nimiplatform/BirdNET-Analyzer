import { formatTimeSec } from './fft';
import { findSpeciesByCode, findSpeciesByName } from './species';
import type {
  AcousticDetection,
  FieldSighting,
  HabitatType,
  SeasonType,
} from './types';

/**
 * Exact upstream BirdNET-Analyzer Raven Selection Table columns
 * (`birdnet_analyzer/analyze/core.py`).
 */
export const RAVEN_TSV_HEADERS = [
  'Selection',
  'Begin Time (s)',
  'End Time (s)',
  'Common Name',
  'Scientific Name',
  'Species Code',
  'Confidence',
  'View',
  'Channel',
  'File Offset (s)',
  'Low Freq (Hz)',
  'High Freq (Hz)',
  'Begin Path',
] as const;

export const EBIRD_CSV_HEADERS = [
  'Common Name',
  'Genus',
  'Species',
  'Number',
  'Species Comments',
  'Location Name',
  'Latitude',
  'Longitude',
  'Date',
  'Start Time',
  'State/Province',
  'Country Code',
  'Protocol',
  'Number of Observers',
  'Duration',
  'All observations reported?',
  'Effort Distance Miles',
  'Effort area acres',
  'Submission Comments',
] as const;

function sanitizeTsvCell(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ').trim();
}

export function exportDetectionsToRavenTsv(
  detections: readonly AcousticDetection[],
): string {
  const lines: string[] = [RAVEN_TSV_HEADERS.join('\t')];
  detections.forEach((det, index) => {
    lines.push(
      [
        String(index + 1),
        det.beginTimeSec.toFixed(2),
        det.endTimeSec.toFixed(2),
        sanitizeTsvCell(det.commonName),
        sanitizeTsvCell(det.scientificName),
        sanitizeTsvCell(det.speciesCode),
        det.confidence.toFixed(4),
        'Spectrogram 1',
        '1',
        det.beginTimeSec.toFixed(2),
        String(Math.round(det.lowFreqHz)),
        String(Math.round(det.highFreqHz)),
        sanitizeTsvCell(det.recordingFileName),
      ].join('\t'),
    );
  });
  return `${lines.join('\n')}\n`;
}

function parseTimeWindowBounds(label: string): { begin: number; end: number } {
  const match = /(\d+):(\d+(?:\.\d+)?)\s*[–-]\s*(\d+):(\d+(?:\.\d+)?)/.exec(label);
  if (!match) return { begin: 0, end: 3 };
  const begin = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  return {
    begin: Number.isFinite(begin) ? begin : 0,
    end: Number.isFinite(end) && end > begin ? end : begin + 3,
  };
}

export function exportSightingsToRavenTsv(
  sightings: readonly FieldSighting[],
): string {
  const lines: string[] = [RAVEN_TSV_HEADERS.join('\t')];
  sightings.forEach((s, index) => {
    const bounds = parseTimeWindowBounds(s.timeWindowLabel);
    const speciesMeta = findSpeciesByCode(s.speciesCode);
    const lowFreq = speciesMeta
      ? speciesMeta.freqMinHz
      : Math.max(500, (s.peakFreqHz ?? 3000) - 900);
    const highFreq = speciesMeta
      ? speciesMeta.freqMaxHz
      : (s.peakFreqHz ?? 3000) + 1200;

    lines.push(
      [
        String(index + 1),
        bounds.begin.toFixed(2),
        bounds.end.toFixed(2),
        sanitizeTsvCell(s.commonName),
        sanitizeTsvCell(s.scientificName),
        sanitizeTsvCell(s.speciesCode),
        (s.confidence ?? 0.85).toFixed(4),
        'Spectrogram 1',
        '1',
        bounds.begin.toFixed(2),
        String(Math.round(lowFreq)),
        String(Math.round(highFreq)),
        sanitizeTsvCell(s.recordingName || `${s.observedDate}_${s.speciesCode}.wav`),
      ].join('\t'),
    );
  });
  return `${lines.join('\n')}\n`;
}

export function deriveSeasonFromDate(isoDate: string): SeasonType {
  const match = /^\d{4}-(\d{2})-\d{2}/.exec(isoDate.trim());
  const month = match ? Number(match[1]) : new Date().getMonth() + 1;
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  if (month >= 9 && month <= 11) return 'autumn';
  return 'winter';
}

export function parseRavenTsvToSightings(tsvText: string): FieldSighting[] {
  const lines = tsvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headerCells = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const colIndex = (candidates: readonly string[]): number =>
    headerCells.findIndex((h) => candidates.includes(h));

  const idxCommon = colIndex(['common name', 'species', 'common_name']);
  const idxSci = colIndex(['scientific name', 'scientific_name']);
  const idxCode = colIndex(['species code', 'species_code']);
  const idxConf = colIndex(['confidence', 'score']);
  const idxBegin = colIndex(['begin time (s)', 'start time', 'start_time']);
  const idxEnd = colIndex(['end time (s)', 'end time', 'end_time']);
  const idxLowFreq = colIndex(['low freq (hz)', 'low_freq']);
  const idxHighFreq = colIndex(['high freq (hz)', 'high_freq']);
  const idxPath = colIndex(['begin path', 'begin file', 'file', 'path']);

  if (idxCommon === -1 && idxSci === -1 && idxCode === -1) {
    throw new Error('Invalid Raven Selection Table (.tsv): missing species columns.');
  }

  const today = new Date().toISOString().slice(0, 10);
  const nowTime = new Date().toTimeString().slice(0, 5);
  const imported: FieldSighting[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cells = lines[i].split('\t');
    const rawCommon = idxCommon >= 0 ? (cells[idxCommon] ?? '').trim() : '';
    const rawSci = idxSci >= 0 ? (cells[idxSci] ?? '').trim() : '';
    const rawCode = idxCode >= 0 ? (cells[idxCode] ?? '').trim() : '';

    if (!rawCommon && !rawSci && !rawCode) continue;

    const matched =
      findSpeciesByCode(rawCode) ??
      findSpeciesByName(rawCommon) ??
      findSpeciesByName(rawSci);

    const commonName = rawCommon || matched?.commonName || rawSci || rawCode;
    const scientificName = rawSci || matched?.scientificName || 'Aves sp.';
    const speciesCode =
      rawCode ||
      matched?.speciesCode ||
      commonName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) ||
      'aves01';

    const confRaw = idxConf >= 0 ? Number.parseFloat(cells[idxConf] ?? '') : Number.NaN;
    const confidence =
      Number.isFinite(confRaw) && confRaw >= 0
        ? Number((confRaw > 1 ? confRaw / 100 : confRaw).toFixed(2))
        : null;

    const beginSec = idxBegin >= 0 ? Number.parseFloat(cells[idxBegin] ?? '') : Number.NaN;
    const endSec = idxEnd >= 0 ? Number.parseFloat(cells[idxEnd] ?? '') : Number.NaN;
    const lowHz = idxLowFreq >= 0 ? Number.parseFloat(cells[idxLowFreq] ?? '') : Number.NaN;
    const highHz = idxHighFreq >= 0 ? Number.parseFloat(cells[idxHighFreq] ?? '') : Number.NaN;
    const peakFreqHz =
      Number.isFinite(lowHz) && Number.isFinite(highHz)
        ? Math.round((lowHz + highHz) * 0.5)
        : (matched?.peakFreqHz ?? null);

    const timeWindowLabel =
      Number.isFinite(beginSec) && Number.isFinite(endSec)
        ? `${formatTimeSec(beginSec)} – ${formatTimeSec(endSec)}`
        : '00:00.0 – 00:03.0';

    const recordingName =
      idxPath >= 0 && (cells[idxPath] ?? '').trim()
        ? (cells[idxPath] ?? '').trim()
        : 'imported_raven_selection.tsv';

    imported.push({
      id: `raven-${Date.now()}-${i}-${speciesCode}`,
      speciesCode,
      commonName,
      scientificName,
      count: 1,
      confidence,
      observedDate: today,
      observedTime: nowTime,
      season: deriveSeasonFromDate(today),
      habitat: matched?.habitat ?? 'woodland',
      locationName: 'Imported Raven Selection Table',
      latitude: 0,
      longitude: 0,
      peakFreqHz,
      timeWindowLabel,
      recordingName,
      source: 'imported',
      notes: `Imported from Raven Selection Table (${recordingName}).`,
      ecologicalTags: ['raven-import'],
      createdAt: new Date().toISOString(),
    });
  }

  return imported;
}

export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Formats YYYY-MM-DD into eBird MM/DD/YYYY date convention.
 */
function toEbirdDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[2]}/${m[3]}/${m[1]}`;
}

function fromEbirdDate(raw: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (m) {
    return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Exports sightings in authentic eBird Record Format CSV.
 */
export function exportSightingsToEbirdCsv(
  sightings: readonly FieldSighting[],
): string {
  const rows: string[] = [EBIRD_CSV_HEADERS.map(escapeCsvField).join(',')];

  for (const s of sightings) {
    const parts = s.scientificName.trim().split(/\s+/);
    const genus = parts[0] ?? '';
    const species = parts.slice(1).join(' ');
    const commentParts = [
      s.notes,
      s.confidence !== null ? `BirdNET confidence ${Math.round(s.confidence * 100)}%` : '',
      s.peakFreqHz !== null ? `Peak ${(s.peakFreqHz / 1000).toFixed(2)} kHz` : '',
      s.timeWindowLabel ? `Window ${s.timeWindowLabel}` : '',
    ].filter(Boolean);

    const cols = [
      s.commonName,
      genus,
      species,
      String(Math.max(1, s.count)),
      commentParts.join(' · '),
      s.locationName,
      s.latitude ? s.latitude.toFixed(4) : '',
      s.longitude ? s.longitude.toFixed(4) : '',
      toEbirdDate(s.observedDate),
      s.observedTime,
      '',
      '',
      'Stationary',
      '1',
      '10',
      'Y',
      '',
      '',
      `Logged via BirdNET-Analyzer (${s.habitat}, ${s.season})`,
    ];
    rows.push(cols.map((c) => escapeCsvField(c)).join(','));
  }

  return `${rows.join('\n')}\n`;
}

export function parseEbirdCsvToSightings(csvText: string): FieldSighting[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idxCommon = headers.indexOf('common name');
  const idxGenus = headers.indexOf('genus');
  const idxSpecies = headers.indexOf('species');
  const idxNumber = headers.indexOf('number');
  const idxComments = headers.indexOf('species comments');
  const idxLoc = headers.indexOf('location name');
  const idxLat = headers.indexOf('latitude');
  const idxLon = headers.indexOf('longitude');
  const idxDate = headers.indexOf('date');
  const idxTime = headers.indexOf('start time');

  if (idxCommon === -1) {
    throw new Error('Invalid eBird CSV: missing "Common Name" column.');
  }

  const out: FieldSighting[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const commonName = (cols[idxCommon] ?? '').trim();
    if (!commonName) continue;

    const genus = idxGenus >= 0 ? (cols[idxGenus] ?? '').trim() : '';
    const sp = idxSpecies >= 0 ? (cols[idxSpecies] ?? '').trim() : '';
    const matched = findSpeciesByName(commonName) ?? findSpeciesByName(`${genus} ${sp}`);
    const scientificName =
      genus && sp ? `${genus} ${sp}` : (matched?.scientificName ?? 'Aves sp.');
    const speciesCode =
      matched?.speciesCode ??
      commonName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);

    const parsedCount = idxNumber >= 0 ? Number.parseInt(cols[idxNumber] ?? '1', 10) : 1;
    const lat = idxLat >= 0 ? Number.parseFloat(cols[idxLat] ?? '0') : 0;
    const lon = idxLon >= 0 ? Number.parseFloat(cols[idxLon] ?? '0') : 0;
    const observedDate = idxDate >= 0 ? fromEbirdDate(cols[idxDate] ?? '') : new Date().toISOString().slice(0, 10);
    const observedTime = idxTime >= 0 && (cols[idxTime] ?? '').trim() ? (cols[idxTime] ?? '').trim() : '06:00';
    const notes = idxComments >= 0 ? (cols[idxComments] ?? '').trim() : '';
    const locationName =
      idxLoc >= 0 && (cols[idxLoc] ?? '').trim()
        ? (cols[idxLoc] ?? '').trim()
        : 'eBird Imported Location';

    out.push({
      id: `ebird-${Date.now()}-${i}-${speciesCode}`,
      speciesCode,
      commonName,
      scientificName,
      count: Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 1,
      confidence: null,
      observedDate,
      observedTime,
      season: deriveSeasonFromDate(observedDate),
      habitat: matched?.habitat ?? 'woodland',
      locationName,
      latitude: Number.isFinite(lat) ? lat : 0,
      longitude: Number.isFinite(lon) ? lon : 0,
      peakFreqHz: matched?.peakFreqHz ?? null,
      timeWindowLabel: '',
      recordingName: '',
      source: 'imported',
      notes: notes || 'Imported from eBird CSV checklist.',
      ecologicalTags: ['ebird-import'],
      createdAt: new Date().toISOString(),
    });
  }

  return out;
}

const VALID_HABITATS = new Set<HabitatType>([
  'forest',
  'woodland',
  'wetland',
  'garden',
  'meadow',
  'coastal',
]);

const VALID_SEASONS = new Set<SeasonType>(['spring', 'summer', 'autumn', 'winter']);

export function exportSightingsToJson(sightings: readonly FieldSighting[]): string {
  return JSON.stringify(
    {
      format: 'birdnet-analyzer-journal',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      sightings,
    },
    null,
    2,
  );
}

export function parseSightingsJson(jsonText: string): FieldSighting[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText) as unknown;
  } catch {
    throw new Error('Invalid JSON file: could not parse JSON syntax.');
  }

  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { sightings?: unknown }).sightings)
      ? (raw as { sightings: unknown[] }).sightings
      : null;

  if (!arr) {
    throw new Error('Invalid BirdNET JSON: expected an array or { "sightings": [...] }.');
  }

  const parsed: FieldSighting[] = [];
  for (let i = 0; i < arr.length; i += 1) {
    const item = arr[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const commonName = typeof obj.commonName === 'string' ? obj.commonName.trim() : '';
    if (!commonName) continue;

    const matched = findSpeciesByName(commonName);
    const observedDate =
      typeof obj.observedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.observedDate)
        ? obj.observedDate
        : new Date().toISOString().slice(0, 10);

    const habitat =
      typeof obj.habitat === 'string' && VALID_HABITATS.has(obj.habitat as HabitatType)
        ? (obj.habitat as HabitatType)
        : (matched?.habitat ?? 'woodland');

    const season =
      typeof obj.season === 'string' && VALID_SEASONS.has(obj.season as SeasonType)
        ? (obj.season as SeasonType)
        : deriveSeasonFromDate(observedDate);

    parsed.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `json-${Date.now()}-${i}`,
      speciesCode:
        typeof obj.speciesCode === 'string' && obj.speciesCode.trim()
          ? obj.speciesCode.trim()
          : (matched?.speciesCode ?? commonName.toLowerCase().slice(0, 6)),
      commonName,
      scientificName:
        typeof obj.scientificName === 'string' && obj.scientificName.trim()
          ? obj.scientificName.trim()
          : (matched?.scientificName ?? 'Aves sp.'),
      count:
        typeof obj.count === 'number' && Number.isFinite(obj.count) && obj.count > 0
          ? Math.round(obj.count)
          : 1,
      confidence:
        typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
          ? Math.max(0, Math.min(1, Number(obj.confidence.toFixed(2))))
          : null,
      observedDate,
      observedTime:
        typeof obj.observedTime === 'string' && obj.observedTime.trim()
          ? obj.observedTime.trim()
          : '06:00',
      season,
      habitat,
      locationName:
        typeof obj.locationName === 'string' && obj.locationName.trim()
          ? obj.locationName.trim()
          : 'Field Site',
      latitude: typeof obj.latitude === 'number' && Number.isFinite(obj.latitude) ? obj.latitude : 0,
      longitude:
        typeof obj.longitude === 'number' && Number.isFinite(obj.longitude) ? obj.longitude : 0,
      peakFreqHz:
        typeof obj.peakFreqHz === 'number' && Number.isFinite(obj.peakFreqHz)
          ? Math.round(obj.peakFreqHz)
          : null,
      timeWindowLabel: typeof obj.timeWindowLabel === 'string' ? obj.timeWindowLabel : '',
      recordingName: typeof obj.recordingName === 'string' ? obj.recordingName : '',
      source:
        obj.source === 'acoustic' ||
        obj.source === 'manual' ||
        obj.source === 'ai-guide' ||
        obj.source === 'imported'
          ? obj.source
          : 'imported',
      notes: typeof obj.notes === 'string' ? obj.notes : '',
      ecologicalTags: Array.isArray(obj.ecologicalTags)
        ? obj.ecologicalTags.filter((t): t is string => typeof t === 'string').slice(0, 8)
        : [],
      createdAt:
        typeof obj.createdAt === 'string' && obj.createdAt.trim()
          ? obj.createdAt
          : new Date().toISOString(),
    });
  }

  return parsed;
}
