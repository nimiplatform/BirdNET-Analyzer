import { useEffect, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import {
  Check,
  Cpu,
  Download,
  FileAudio2,
  MapPin,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import type { BirdNetEngineHealth } from '@/core/birdnetEngine';
import { sensitivityToMinConfidence } from '@/core/detector';
import { exportDetectionsToRavenTsv } from '@/core/export-import';
import {
  formatTimeSec,
  renderSpectrogramToCanvas,
  SPECTROGRAM_MARGINS,
} from '@/core/fft';
import { BirdsongAudioPlayer, encodeMonoWavBuffer } from '@/core/synth';
import type {
  AcousticDetection,
  ColorMapName,
  FieldRecording,
  SpectrogramData,
  SpectrogramSettings,
} from '@/core/types';

interface SpectrogramStudioProps {
  readonly recordings: readonly FieldRecording[];
  readonly activeRecording: FieldRecording;
  readonly pcmSamples: Float32Array;
  readonly spectrogram: SpectrogramData;
  readonly detections: readonly AcousticDetection[];
  readonly settings: SpectrogramSettings;
  readonly loggedDetectionIds: ReadonlySet<string>;
  readonly uploadError: string | null;
  readonly engineHealth: BirdNetEngineHealth | null;
  readonly neuralBusy: boolean;
  readonly neuralError: string | null;
  readonly neuralActiveModel: string | null;
  readonly neuralRavenTsv: string | null;
  readonly neuralResultsCsv: string | null;
  readonly onRunBirdNetNeural: () => Promise<void>;
  readonly onAnalyzeExampleSoundscape: () => Promise<void>;
  readonly onSelectRecording: (id: string) => void;
  readonly onUploadAudioFile: (file: File) => Promise<void>;
  readonly onUpdateSettings: (patch: Partial<SpectrogramSettings>) => void;
  readonly onLogDetection: (det: AcousticDetection, recording: FieldRecording) => void;
}

const COLOR_MAP_LABELS: ReadonlyArray<{ readonly id: ColorMapName; readonly label: string }> = [
  { id: 'dawn-slate', label: 'Dawn-Slate' },
  { id: 'inferno', label: 'Inferno' },
  { id: 'viridis', label: 'Viridis' },
];

const FREQ_CEILINGS = [6000, 8000, 10000, 12000] as const;

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SpectrogramStudio({
  recordings,
  activeRecording,
  pcmSamples,
  spectrogram,
  detections,
  settings,
  loggedDetectionIds,
  uploadError,
  engineHealth,
  neuralBusy,
  neuralError,
  neuralActiveModel,
  neuralRavenTsv,
  neuralResultsCsv,
  onRunBirdNetNeural,
  onAnalyzeExampleSoundscape,
  onSelectRecording,
  onUploadAudioFile,
  onUpdateSettings,
  onLogDetection,
}: SpectrogramStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playerRef = useRef<BirdsongAudioPlayer | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSec, setPlaybackSec] = useState(0);
  const [selectedDetectionId, setSelectedDetectionId] = useState<string | null>(null);
  const [hoverPoint, setHoverPoint] = useState<{ timeSec: number; freqHz: number } | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    playerRef.current = new BirdsongAudioPlayer();
    return () => {
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, []);

  // Stop audio when switching recordings
  useEffect(() => {
    playerRef.current?.stop();
    setIsPlaying(false);
    setPlaybackSec(0);
    setSelectedDetectionId(detections[0]?.id ?? null);
  }, [activeRecording.id]);

  // Render real STFT spectrogram onto the HTML5 <canvas>
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderSpectrogramToCanvas(canvas, spectrogram, {
      colorMap: settings.colorMap,
      minFreqHz: settings.minFreqHz,
      maxFreqHz: settings.maxFreqHz,
      playbackProgress:
        spectrogram.durationSec > 0 ? playbackSec / spectrogram.durationSec : 0,
      detections,
      selectedDetectionId,
      hoverPoint,
    });
  }, [spectrogram, settings, playbackSec, detections, selectedDetectionId, hoverPoint]);

  const handleTogglePlay = () => {
    const player = playerRef.current;
    if (!player) return;
    if (isPlaying) {
      player.stop();
      setIsPlaying(false);
      return;
    }
    const startAt = playbackSec >= spectrogram.durationSec - 0.15 ? 0 : playbackSec;
    const started = player.play(pcmSamples, spectrogram.sampleRate, {
      startSec: startAt,
      onProgress: (timeSec) => setPlaybackSec(timeSec),
      onEnded: () => {
        setIsPlaying(false);
        setPlaybackSec(0);
      },
    });
    if (started) {
      setIsPlaying(true);
    }
  };

  const handleStop = () => {
    playerRef.current?.stop();
    setIsPlaying(false);
    setPlaybackSec(0);
  };

  const handleAuditionDetection = (det: AcousticDetection) => {
    setSelectedDetectionId(det.id);
    const player = playerRef.current;
    if (!player) return;
    const started = player.play(pcmSamples, spectrogram.sampleRate, {
      startSec: Math.max(0, det.beginTimeSec - 0.1),
      endSec: Math.min(spectrogram.durationSec, det.endTimeSec + 0.15),
      onProgress: (timeSec) => setPlaybackSec(timeSec),
      onEnded: () => setIsPlaying(false),
    });
    if (started) {
      setIsPlaying(true);
    }
  };

  const mapPointerToSpectrogram = (event: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const cx = (event.clientX - rect.left) * scaleX;
    const cy = (event.clientY - rect.top) * scaleY;

    const { left, right, top, bottom } = SPECTROGRAM_MARGINS;
    const plotW = Math.max(1, canvas.width - left - right);
    const plotH = Math.max(1, canvas.height - top - bottom);

    if (cx < left || cx > left + plotW || cy < top || cy > top + plotH) {
      return null;
    }

    const timeNorm = (cx - left) / plotW;
    const freqNorm = 1 - (cy - top) / plotH;
    return {
      timeSec: timeNorm * spectrogram.durationSec,
      freqHz: settings.minFreqHz + freqNorm * (settings.maxFreqHz - settings.minFreqHz),
    };
  };

  const handleCanvasMove = (event: MouseEvent<HTMLCanvasElement>) => {
    setHoverPoint(mapPointerToSpectrogram(event));
  };

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const pt = mapPointerToSpectrogram(event);
    if (!pt) return;
    setPlaybackSec(pt.timeSec);
    const hit = detections.find(
      (d) => pt.timeSec >= d.beginTimeSec && pt.timeSec <= d.endTimeSec,
    );
    if (hit) {
      setSelectedDetectionId(hit.id);
    }
    if (isPlaying && playerRef.current) {
      playerRef.current.play(pcmSamples, spectrogram.sampleRate, {
        startSec: pt.timeSec,
        onProgress: (timeSec) => setPlaybackSec(timeSec),
        onEnded: () => {
          setIsPlaying(false);
          setPlaybackSec(0);
        },
      });
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      await onUploadAudioFile(file);
    } finally {
      setUploading(false);
    }
  };

  const handleExportRavenTsv = () => {
    const tsv = neuralRavenTsv || exportDetectionsToRavenTsv(detections);
    const baseName = activeRecording.fileName.replace(/\.[^.]+$/, '');
    triggerDownload(
      `${baseName}.BirdNET.selection.table.tsv`,
      new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' }),
    );
  };

  const handleExportResultsCsv = () => {
    if (!neuralResultsCsv) return;
    const baseName = activeRecording.fileName.replace(/\.[^.]+$/, '');
    triggerDownload(
      `${baseName}.BirdNET.results.csv`,
      new Blob([neuralResultsCsv], { type: 'text/csv;charset=utf-8' }),
    );
  };

  const handleDownloadWav = () => {
    const wavBuf = encodeMonoWavBuffer(pcmSamples, spectrogram.sampleRate);
    triggerDownload(
      activeRecording.fileName.endsWith('.wav')
        ? activeRecording.fileName
        : `${activeRecording.fileName}.wav`,
      new Blob([wavBuf], { type: 'audio/wav' }),
    );
  };

  const minConfPct = Math.round(sensitivityToMinConfidence(settings.sensitivity) * 100);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Rail: Field Recordings & Upload */}
      <section className="space-y-4 lg:col-span-4 xl:col-span-3">
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wider text-[var(--bn-text-muted)] uppercase">
              Field Recordings
            </h2>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--bn-accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--bn-accent-strong)] transition hover:opacity-85 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploading ? 'Decoding…' : 'Upload Audio'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".wav,.mp3,.ogg,.flac,audio/*"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
              aria-label="Upload local WAV, MP3, or OGG audio recording"
            />
          </div>

          <p className="mt-1.5 text-[11px] text-[var(--bn-text-muted)]">
            Play synthesized harmonic field clips or decode local <code>.wav</code> /{' '}
            <code>.mp3</code> / <code>.ogg</code> recordings via client-side STFT.
          </p>

          {uploadError && (
            <div
              role="alert"
              className="mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300"
            >
              {uploadError}
            </div>
          )}

          <div className="mt-3 space-y-2">
            {recordings.map((rec) => {
              const active = rec.id === activeRecording.id;
              return (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => onSelectRecording(rec.id)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    active
                      ? 'border-[var(--bn-accent)] bg-[var(--bn-accent-soft)]'
                      : 'border-[var(--bn-border)] bg-[var(--bn-bg)]/50 hover:border-[var(--bn-border-strong)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--bn-text)]">{rec.title}</span>
                    <span className="shrink-0 rounded-md bg-[var(--bn-bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bn-text-muted)]">
                      {rec.durationSec.toFixed(1)}s
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--bn-text-muted)]">{rec.subtitle}</div>
                  <div className="mt-2 flex items-center gap-2 text-[10px] font-medium text-[var(--bn-text-secondary)]">
                    <span className="rounded-full bg-[var(--bn-bg-elevated)] px-2 py-0.5 capitalize">
                      {rec.habitat}
                    </span>
                    <span className="rounded-full bg-[var(--bn-bg-elevated)] px-2 py-0.5 capitalize">
                      {rec.season}
                    </span>
                    {rec.sourceType === 'upload' && (
                      <span className="rounded-full bg-[var(--bn-amber-soft)] px-2 py-0.5 text-[var(--bn-amber)]">
                        Local Upload
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Recording Telemetry Card */}
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--bn-text)]">
            <FileAudio2 className="h-4 w-4 text-[var(--bn-accent)]" />
            <span>Acoustic Metadata</span>
          </div>
          <dl className="mt-2.5 space-y-1.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <dt className="text-[var(--bn-text-muted)]">Site</dt>
              <dd className="inline-flex items-center gap-1 text-right font-medium text-[var(--bn-text)]">
                <MapPin className="h-3 w-3 shrink-0 text-[var(--bn-amber)]" />
                <span>{activeRecording.locationName}</span>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--bn-text-muted)]">Coordinates</dt>
              <dd className="font-mono text-[11px] text-[var(--bn-text-secondary)]">
                {activeRecording.latitude.toFixed(4)}, {activeRecording.longitude.toFixed(4)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--bn-text-muted)]">Sample Rate / FFT</dt>
              <dd className="font-mono text-[11px] text-[var(--bn-text-secondary)]">
                {(spectrogram.sampleRate / 1000).toFixed(2)} kHz · {spectrogram.fftSize}-pt Hann
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--bn-text-muted)]">STFT Frames</dt>
              <dd className="font-mono text-[11px] text-[var(--bn-text-secondary)]">
                {spectrogram.numFrames} × {spectrogram.numBins} bins
              </dd>
            </div>
          </dl>
          <p className="mt-3 rounded-xl bg-[var(--bn-bg-subtle)]/70 p-2.5 text-[11px] leading-relaxed text-[var(--bn-text-secondary)]">
            {activeRecording.notes}
          </p>
        </div>
      </section>

      {/* Main Column: Real-Time Canvas Spectrogram + Controls + Detection Table */}
      <section className="space-y-4 lg:col-span-8 xl:col-span-9">
        {/* Spectrogram Card */}
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          {/* Top Playback & Readout Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause recording' : 'Play recording'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bn-accent)] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[var(--bn-accent-strong)]"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{isPlaying ? 'Pause' : 'Play Synth'}</span>
              </button>
              <button
                type="button"
                onClick={handleStop}
                aria-label="Stop playback"
                className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-3 py-2 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
              >
                <Square className="h-3 w-3" />
                <span>Stop</span>
              </button>
              <div className="ml-1 font-mono text-xs text-[var(--bn-text-secondary)]">
                {formatTimeSec(playbackSec)} / {formatTimeSec(spectrogram.durationSec)}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-lg bg-[var(--bn-bg-subtle)] px-2.5 py-1 font-mono text-[11px] text-[var(--bn-text-secondary)]">
                {hoverPoint
                  ? `Inspect: ${formatTimeSec(hoverPoint.timeSec)} · ${(hoverPoint.freqHz / 1000).toFixed(2)} kHz`
                  : `Band: ${(settings.minFreqHz / 1000).toFixed(0)}–${(settings.maxFreqHz / 1000).toFixed(0)} kHz`}
              </div>
              <button
                type="button"
                onClick={handleExportRavenTsv}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--bn-border)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Raven .tsv</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadWav}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--bn-border)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>WAV</span>
              </button>
            </div>
          </div>

          {/* HTML5 Canvas Spectrogram */}
          <div className="mt-3 overflow-hidden rounded-xl border border-emerald-900/60 bg-[#071311]">
            <canvas
              ref={canvasRef}
              data-testid="bn-spectrogram-canvas"
              width={860}
              height={310}
              onMouseMove={handleCanvasMove}
              onMouseLeave={() => setHoverPoint(null)}
              onClick={handleCanvasClick}
              aria-label={`Time-frequency spectrogram for ${activeRecording.title}`}
              className="block h-auto w-full cursor-crosshair select-none"
            />
          </div>

          {/* Spectrogram Controls Bar */}
          <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl bg-[var(--bn-bg-subtle)]/65 p-3 md:grid-cols-3">
            {/* Color Map Selector */}
            <div>
              <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-[var(--bn-text-secondary)]">
                <SlidersHorizontal className="h-3 w-3 text-[var(--bn-accent)]" />
                <span>Color Map</span>
              </div>
              <div className="flex gap-1">
                {COLOR_MAP_LABELS.map((cm) => (
                  <button
                    key={cm.id}
                    type="button"
                    onClick={() => onUpdateSettings({ colorMap: cm.id })}
                    className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                      settings.colorMap === cm.id
                        ? 'bg-[var(--bn-accent)] text-white shadow-xs'
                        : 'bg-[var(--bn-bg-elevated)] text-[var(--bn-text-secondary)] hover:opacity-85'
                    }`}
                  >
                    {cm.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Frequency Ceiling Band */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--bn-text-secondary)]">
                <span>Freq Band</span>
                <span className="font-mono text-[var(--bn-accent-strong)]">
                  0 – {(settings.maxFreqHz / 1000).toFixed(0)} kHz
                </span>
              </div>
              <div className="flex gap-1">
                {FREQ_CEILINGS.map((hz) => (
                  <button
                    key={hz}
                    type="button"
                    onClick={() => onUpdateSettings({ maxFreqHz: hz })}
                    className={`flex-1 rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition ${
                      settings.maxFreqHz === hz
                        ? 'bg-[var(--bn-amber)] text-white'
                        : 'bg-[var(--bn-bg-elevated)] text-[var(--bn-text-secondary)] hover:opacity-85'
                    }`}
                  >
                    {hz / 1000}k
                  </button>
                ))}
              </div>
            </div>

            {/* Sensitivity Threshold Slider */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--bn-text-secondary)]">
                <label htmlFor="bn-sensitivity-slider">Sensitivity</label>
                <span className="font-mono text-[var(--bn-accent-strong)]">
                  {Math.round(settings.sensitivity * 100)}% (min conf {minConfPct}%)
                </span>
              </div>
              <input
                id="bn-sensitivity-slider"
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={settings.sensitivity}
                onChange={(e) =>
                  onUpdateSettings({ sensitivity: Number.parseFloat(e.target.value) })
                }
                className="w-full cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Acoustic / BirdNET 3.0 Neural Detections Table */}
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--bn-text)]">
                  Acoustic Species Detections ({detections.length})
                </h2>
                {neuralActiveModel ? (
                  <span
                    data-testid="bn-neural-badge"
                    className="rounded-full bg-[var(--bn-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--bn-accent-strong)]"
                  >
                    BirdNET {neuralActiveModel} ONNX Engine
                  </span>
                ) : (
                  <span className="rounded-full bg-[var(--bn-bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--bn-text-muted)]">
                    Quick Client STFT Preview
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--bn-text-muted)]">
                {neuralActiveModel
                  ? `Real upstream birdnet_analyzer Python ONNX detections above ${minConfPct}% confidence.`
                  : `Detected vocalization bursts above ${minConfPct}% confidence — run BirdNET 3.0 Python ONNX for full neural species identification.`}
              </p>
            </div>

            {engineHealth && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="bn-run-neural-btn"
                  disabled={neuralBusy}
                  onClick={() => void onRunBirdNetNeural()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bn-accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--bn-accent-strong)] disabled:opacity-60"
                >
                  <Cpu className="h-3.5 w-3.5" />
                  <span>{neuralBusy ? 'Analyzing (ONNX)…' : 'Run BirdNET 3.0 (ONNX)'}</span>
                </button>
                {engineHealth.exampleWavAvailable && (
                  <button
                    type="button"
                    data-testid="bn-run-example-btn"
                    disabled={neuralBusy}
                    onClick={() => void onAnalyzeExampleSoundscape()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--bn-border)] bg-[var(--bn-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)] disabled:opacity-60"
                  >
                    <span>Analyze soundscape.wav</span>
                  </button>
                )}
                {neuralResultsCsv && (
                  <button
                    type="button"
                    data-testid="bn-export-csv-btn"
                    onClick={handleExportResultsCsv}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>BirdNET CSV</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {neuralError && (
            <div
              role="alert"
              data-testid="bn-neural-error"
              className="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {neuralError}
            </div>
          )}

          {detections.length === 0 ? (
            <div className="mt-3 rounded-xl border border-dashed border-[var(--bn-border-strong)] p-6 text-center text-xs text-[var(--bn-text-muted)]">
              No avian peaks matched above the current {minConfPct}% confidence floor. Increase
              Sensitivity or widen the frequency ceiling to inspect subtler calls.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--bn-border)] text-[11px] font-semibold text-[var(--bn-text-muted)] uppercase">
                    <th className="py-2 pr-3">Species</th>
                    <th className="py-2 pr-3">Confidence</th>
                    <th className="py-2 pr-3">Time Window</th>
                    <th className="py-2 pr-3">Peak Freq</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--bn-border)]/70">
                  {detections.map((det) => {
                    const selected = det.id === selectedDetectionId;
                    const alreadyLogged = loggedDetectionIds.has(det.id);
                    const confPct = Math.round(det.confidence * 100);
                    return (
                      <tr
                        key={det.id}
                        onClick={() => setSelectedDetectionId(det.id)}
                        className={`cursor-pointer transition ${
                          selected
                            ? 'bg-[var(--bn-accent-soft)]'
                            : 'hover:bg-[var(--bn-bg-subtle)]/50'
                        }`}
                      >
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-[var(--bn-text)]">{det.commonName}</div>
                          <div className="text-[11px] italic text-[var(--bn-text-muted)]">
                            {det.scientificName}{' '}
                            <span className="not-italic font-mono opacity-75">
                              [{det.speciesCode}]
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--bn-bg-subtle)]">
                              <div
                                className="h-full rounded-full bg-[var(--bn-accent)]"
                                style={{ width: `${confPct}%` }}
                              />
                            </div>
                            <span className="font-mono font-semibold text-[var(--bn-accent-strong)]">
                              {confPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--bn-text-secondary)]">
                          {formatTimeSec(det.beginTimeSec)} – {formatTimeSec(det.endTimeSec)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="rounded-md bg-[var(--bn-amber-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--bn-amber)]">
                            {(det.peakFreqHz / 1000).toFixed(2)} kHz
                          </span>
                          <span className="ml-1.5 font-mono text-[10px] text-[var(--bn-text-muted)]">
                            ({(det.lowFreqHz / 1000).toFixed(1)}–
                            {(det.highFreqHz / 1000).toFixed(1)})
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <div
                            className="inline-flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => handleAuditionDetection(det)}
                              aria-label={`Audition ${det.commonName} segment`}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--bn-border)] px-2 py-1 text-[11px] font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
                            >
                              <Play className="h-3 w-3" />
                              <span>Listen</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onLogDetection(det, activeRecording)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                alreadyLogged
                                  ? 'bg-[var(--bn-accent-soft)] text-[var(--bn-accent-strong)]'
                                  : 'bg-[var(--bn-accent)] text-white hover:bg-[var(--bn-accent-strong)]'
                              }`}
                            >
                              {alreadyLogged ? (
                                <>
                                  <Check className="h-3 w-3" />
                                  <span>Logged</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="h-3 w-3" />
                                  <span>Log Sighting</span>
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
