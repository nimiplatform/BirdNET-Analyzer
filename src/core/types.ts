export type ColorMapName = 'inferno' | 'viridis' | 'dawn-slate';

export type HabitatType =
  | 'forest'
  | 'woodland'
  | 'wetland'
  | 'garden'
  | 'meadow'
  | 'coastal';

export type SeasonType = 'spring' | 'summer' | 'autumn' | 'winter';

export type CallPatternKind =
  | 'flute-phrase'
  | 'two-tone-saw'
  | 'descending-trill'
  | 'rapid-chatter'
  | 'liquid-warble'
  | 'melodic-repeat';

export interface BirdSpeciesProfile {
  readonly speciesCode: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly family: string;
  readonly freqMinHz: number;
  readonly freqMaxHz: number;
  readonly peakFreqHz: number;
  readonly callPattern: CallPatternKind;
  readonly habitat: HabitatType;
  readonly migrationStatus: 'Resident' | 'Short-distance Migrant' | 'Long-distance Migrant';
  /** 12 monthly relative acoustic activity values (0..10), Jan..Dec */
  readonly peakMonths: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  readonly vocalDescription: string;
  readonly accentColor: string;
}

export interface SynthSyllable {
  readonly speciesCode: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly fStartHz: number;
  readonly fEndHz: number;
  readonly vibratoHz?: number;
  readonly vibratoDepthHz?: number;
  /** Relative amplitudes of 1st, 2nd, 3rd harmonics */
  readonly harmonics?: readonly number[];
  readonly amplitude: number;
  /** Optional FM chirp bend (-1..1): positive = arch, negative = scoop */
  readonly arch?: number;
}

export interface FieldRecording {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly fileName: string;
  readonly locationName: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly habitat: HabitatType;
  readonly season: SeasonType;
  readonly recordedAt: string;
  readonly durationSec: number;
  readonly sampleRate: number;
  readonly sourceType: 'preset' | 'upload';
  readonly notes: string;
  readonly syllables?: readonly SynthSyllable[];
  readonly ambientSeed?: number;
}

export interface SpectrogramData {
  readonly sampleRate: number;
  readonly fftSize: number;
  readonly hopSize: number;
  readonly durationSec: number;
  readonly numFrames: number;
  readonly numBins: number;
  readonly maxFreqHz: number;
  /** Row-major Float32Array of length numFrames * numBins, values in dB */
  readonly magnitudesDb: Float32Array;
  readonly minDb: number;
  readonly maxDb: number;
}

export interface AcousticDetection {
  readonly id: string;
  readonly recordingId: string;
  readonly recordingFileName: string;
  readonly speciesCode: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly confidence: number;
  readonly beginTimeSec: number;
  readonly endTimeSec: number;
  readonly lowFreqHz: number;
  readonly highFreqHz: number;
  readonly peakFreqHz: number;
  readonly peakDb: number;
  readonly habitat: HabitatType;
}

export type SightingSource = 'acoustic' | 'manual' | 'ai-guide' | 'imported';

export interface FieldSighting {
  readonly id: string;
  readonly speciesCode: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly count: number;
  readonly confidence: number | null;
  readonly observedDate: string;
  readonly observedTime: string;
  readonly season: SeasonType;
  readonly habitat: HabitatType;
  readonly locationName: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly peakFreqHz: number | null;
  readonly timeWindowLabel: string;
  readonly recordingName: string;
  readonly source: SightingSource;
  readonly notes: string;
  readonly ecologicalTags: readonly string[];
  readonly createdAt: string;
}

export interface SpectrogramSettings {
  readonly minFreqHz: number;
  readonly maxFreqHz: number;
  readonly sensitivity: number;
  readonly colorMap: ColorMapName;
}

export interface BirdNetStudioState {
  readonly version: 1;
  readonly activeRecordingId: string;
  readonly sightings: readonly FieldSighting[];
  readonly settings: SpectrogramSettings;
}
