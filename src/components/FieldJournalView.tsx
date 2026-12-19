import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Binoculars,
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  MapPin,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deriveSeasonFromDate,
  exportSightingsToEbirdCsv,
  exportSightingsToJson,
  exportSightingsToRavenTsv,
  parseEbirdCsvToSightings,
  parseRavenTsvToSightings,
  parseSightingsJson,
} from '@/core/export-import';
import { BIRD_SPECIES_CATALOG, findSpeciesByName } from '@/core/species';
import type { FieldSighting, HabitatType, SeasonType } from '@/core/types';

interface FieldJournalViewProps {
  readonly sightings: readonly FieldSighting[];
  readonly onAddSighting: (sighting: FieldSighting) => void;
  readonly onImportSightings: (incoming: readonly FieldSighting[]) => void;
  readonly onDeleteSighting: (id: string) => void;
}

const HABITATS: readonly HabitatType[] = [
  'woodland',
  'forest',
  'wetland',
  'garden',
  'meadow',
  'coastal',
];
const SEASONS: readonly SeasonType[] = ['spring', 'summer', 'autumn', 'winter'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function FieldJournalView({
  sightings,
  onAddSighting,
  onImportSightings,
  onDeleteSighting,
}: FieldJournalViewProps) {
  const [habitatFilter, setHabitatFilter] = useState<HabitatType | 'all'>('all');
  const [seasonFilter, setSeasonFilter] = useState<SeasonType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [importBanner, setImportBanner] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  // Manual sighting form state
  const [speciesInput, setSpeciesInput] = useState(BIRD_SPECIES_CATALOG[0].commonName);
  const [countInput, setCountInput] = useState('1');
  const [habitatInput, setHabitatInput] = useState<HabitatType>('woodland');
  const [locationInput, setLocationInput] = useState('Sapsucker Woods Trail');
  const [latInput, setLatInput] = useState('42.4796');
  const [lonInput, setLonInput] = useState('-76.4508');
  const [dateInput, setDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [notesInput, setNotesInput] = useState('');

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const filteredSightings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sightings.filter((item) => {
      if (habitatFilter !== 'all' && item.habitat !== habitatFilter) return false;
      if (seasonFilter !== 'all' && item.season !== seasonFilter) return false;
      if (q) {
        const hay =
          `${item.commonName} ${item.scientificName} ${item.speciesCode} ${item.locationName} ${item.notes} ${item.ecologicalTags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sightings, habitatFilter, seasonFilter, searchQuery]);

  const lifeListCount = useMemo(
    () => new Set(sightings.map((s) => s.speciesCode.toLowerCase())).size,
    [sightings],
  );
  const acousticCount = useMemo(
    () => sightings.filter((s) => s.source === 'acoustic').length,
    [sightings],
  );
  const habitatCount = useMemo(
    () => new Set(sightings.map((s) => s.habitat)).size,
    [sightings],
  );

  // Compute 12-month migration phenology SVG bar chart data
  // Combines expected vocal phenology of logged life-list species + actual logged counts per month
  const phenologyData = useMemo(() => {
    const loggedPerMonth = new Array<number>(12).fill(0);
    const speciesSeen = new Set<string>();

    for (const s of sightings) {
      speciesSeen.add(s.speciesCode.toLowerCase());
      const m = /^\d{4}-(\d{2})-\d{2}/.exec(s.observedDate);
      if (m) {
        const monthIdx = Math.max(0, Math.min(11, Number(m[1]) - 1));
        loggedPerMonth[monthIdx] += s.count;
      }
    }

    const expectedActivity = new Array<number>(12).fill(0);
    const activeCatalog = BIRD_SPECIES_CATALOG.filter((sp) =>
      speciesSeen.size > 0 ? speciesSeen.has(sp.speciesCode.toLowerCase()) : true,
    );
    const catalogSet = activeCatalog.length > 0 ? activeCatalog : BIRD_SPECIES_CATALOG;

    for (const sp of catalogSet) {
      for (let i = 0; i < 12; i += 1) {
        expectedActivity[i] += sp.peakMonths[i];
      }
    }

    const maxExpected = Math.max(1, ...expectedActivity);
    const maxLogged = Math.max(1, ...loggedPerMonth);

    return MONTHS.map((label, i) => ({
      label,
      expectedNorm: expectedActivity[i] / maxExpected,
      loggedCount: loggedPerMonth[i],
      loggedNorm: loggedPerMonth[i] / maxLogged,
    }));
  }, [sightings]);

  const handleManualSubmit = (event: FormEvent) => {
    event.preventDefault();
    const common = speciesInput.trim();
    if (!common) return;
    const matched = findSpeciesByName(common);
    const now = new Date();
    const entry: FieldSighting = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      speciesCode:
        matched?.speciesCode ??
        common.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6),
      commonName: matched?.commonName ?? common,
      scientificName: matched?.scientificName ?? 'Aves sp.',
      count: Math.max(1, Number.parseInt(countInput, 10) || 1),
      confidence: null,
      observedDate: dateInput || now.toISOString().slice(0, 10),
      observedTime: now.toTimeString().slice(0, 5),
      season: deriveSeasonFromDate(dateInput || now.toISOString().slice(0, 10)),
      habitat: habitatInput,
      locationName: locationInput.trim() || 'Field Transect',
      latitude: Number.parseFloat(latInput) || 0,
      longitude: Number.parseFloat(lonInput) || 0,
      peakFreqHz: matched?.peakFreqHz ?? null,
      timeWindowLabel: '',
      recordingName: '',
      source: 'manual',
      notes: notesInput.trim() || 'Visual / auditory field observation.',
      ecologicalTags: [habitatInput, 'field-check'],
      createdAt: now.toISOString(),
    };
    onAddSighting(entry);
    setNotesInput('');
    setShowAddForm(false);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      let imported: FieldSighting[];
      if (lower.endsWith('.tsv') || lower.endsWith('.txt')) {
        imported = parseRavenTsvToSightings(text);
      } else if (lower.endsWith('.csv')) {
        imported = parseEbirdCsvToSightings(text);
      } else {
        imported = parseSightingsJson(text);
      }

      if (imported.length === 0) {
        setImportBanner({ kind: 'error', text: `No valid sightings found in ${file.name}.` });
        return;
      }

      onImportSightings(imported);
      setImportBanner({
        kind: 'ok',
        text: `Imported ${imported.length} sighting${imported.length === 1 ? '' : 's'} from ${file.name}.`,
      });
    } catch (err) {
      setImportBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to import file.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Overview Row */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="text-[11px] font-semibold tracking-wider text-[var(--bn-text-muted)] uppercase">
            Total Sightings
          </div>
          <div className="mt-1 text-2xl font-bold text-[var(--bn-text)]">{sightings.length}</div>
          <div className="mt-0.5 text-[11px] text-[var(--bn-text-muted)]">
            Persisted in local journal
          </div>
        </div>
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="text-[11px] font-semibold tracking-wider text-[var(--bn-text-muted)] uppercase">
            Life List Species
          </div>
          <div className="mt-1 text-2xl font-bold text-[var(--bn-accent-strong)]">
            {lifeListCount}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--bn-text-muted)]">
            Distinct avian taxa
          </div>
        </div>
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="text-[11px] font-semibold tracking-wider text-[var(--bn-text-muted)] uppercase">
            Acoustic Detections
          </div>
          <div className="mt-1 text-2xl font-bold text-[var(--bn-amber)]">{acousticCount}</div>
          <div className="mt-0.5 text-[11px] text-[var(--bn-text-muted)]">
            Logged from spectrogram
          </div>
        </div>
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
          <div className="text-[11px] font-semibold tracking-wider text-[var(--bn-text-muted)] uppercase">
            Habitats Surveyed
          </div>
          <div className="mt-1 text-2xl font-bold text-[var(--bn-text)]">{habitatCount}</div>
          <div className="mt-0.5 text-[11px] text-[var(--bn-text-muted)]">
            Across 6 biome classes
          </div>
        </div>
      </section>

      {/* Migration Phenology SVG Bar Chart */}
      <section className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[var(--bn-text)]">
              Seasonal Migration &amp; Vocal Phenology
            </h2>
            <p className="text-xs text-[var(--bn-text-muted)]">
              Expected annual vocal activity index (emerald) compared with your logged journal
              observations (amber) by month.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[var(--bn-text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500/75" />
              <span>Vocal Phenology</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
              <span>Logged Count</span>
            </span>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <svg
            viewBox="0 0 720 155"
            role="img"
            aria-label="12-month bird migration phenology bar chart"
            className="h-36 w-full min-w-[520px]"
          >
            {/* Baseline */}
            <line
              x1="24"
              y1="126"
              x2="704"
              y2="126"
              stroke="currentColor"
              strokeOpacity="0.18"
              strokeWidth="1"
            />
            {phenologyData.map((m, idx) => {
              const xBase = 34 + idx * 56;
              const expH = Math.max(4, Math.round(m.expectedNorm * 98));
              const logH = m.loggedCount > 0 ? Math.max(8, Math.round(m.loggedNorm * 98)) : 0;
              return (
                <g key={m.label}>
                  <rect
                    x={xBase}
                    y={126 - expH}
                    width={18}
                    height={expH}
                    rx={4}
                    fill="#10b981"
                    fillOpacity="0.55"
                  />
                  {logH > 0 && (
                    <rect
                      x={xBase + 20}
                      y={126 - logH}
                      width={14}
                      height={logH}
                      rx={4}
                      fill="#f59e0b"
                    />
                  )}
                  {m.loggedCount > 0 && (
                    <text
                      x={xBase + 27}
                      y={120 - logH}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="#f59e0b"
                    >
                      {m.loggedCount}
                    </text>
                  )}
                  <text
                    x={xBase + 16}
                    y={144}
                    textAnchor="middle"
                    fontSize="11"
                    fill="currentColor"
                    opacity="0.7"
                  >
                    {m.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Toolbar: Filters + Portability Export/Import + Add Sighting */}
      <section className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--bn-text-muted)]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search species, binomial, site, tags…"
                aria-label="Filter sightings"
                className="w-full rounded-xl border border-[var(--bn-border)] bg-[var(--bn-bg)] py-1.5 pr-3 pl-8 text-xs text-[var(--bn-text)] outline-none focus:border-[var(--bn-accent)]"
              />
            </div>

            <select
              aria-label="Filter by habitat"
              value={habitatFilter}
              onChange={(e) => setHabitatFilter(e.target.value as HabitatType | 'all')}
              className="rounded-xl border border-[var(--bn-border)] bg-[var(--bn-bg)] px-2.5 py-1.5 text-xs text-[var(--bn-text)] outline-none"
            >
              <option value="all">All Habitats</option>
              {HABITATS.map((h) => (
                <option key={h} value={h}>
                  {h[0].toUpperCase() + h.slice(1)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by season"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value as SeasonType | 'all')}
              className="rounded-xl border border-[var(--bn-border)] bg-[var(--bn-bg)] px-2.5 py-1.5 text-xs text-[var(--bn-text)] outline-none"
            >
              <option value="all">All Seasons</option>
              {SEASONS.map((s) => (
                <option key={s} value={s}>
                  {s[0].toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-xl bg-[var(--bn-accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--bn-accent-strong)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Sighting</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  'birdnet-field-journal.selection.table.tsv',
                  exportSightingsToRavenTsv(filteredSightings),
                  'text/tab-separated-values;charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Raven .tsv</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  'birdnet-ebird-checklist.csv',
                  exportSightingsToEbirdCsv(filteredSightings),
                  'text/csv;charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>eBird CSV</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  'birdnet-journal-backup.json',
                  exportSightingsToJson(sightings),
                  'application/json;charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>JSON</span>
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--bn-accent-strong)] hover:bg-[var(--bn-accent-soft)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".tsv,.csv,.json,.txt"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
              aria-label="Import Raven TSV, eBird CSV, or BirdNET JSON file"
            />
          </div>
        </div>

        {importBanner && (
          <div
            role={importBanner.kind === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-xl px-3 py-2 text-xs ${
              importBanner.kind === 'error'
                ? 'border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            {importBanner.text}
          </div>
        )}

        {/* Inline Manual Sighting Composer */}
        {showAddForm && (
          <form
            onSubmit={handleManualSubmit}
            className="mt-4 grid grid-cols-1 gap-3 rounded-2xl border border-[var(--bn-border-strong)] bg-[var(--bn-bg)]/60 p-4 sm:grid-cols-3"
          >
            <div>
              <label className="block text-[11px] font-semibold text-[var(--bn-text-muted)]">
                Species
              </label>
              <input
                list="bn-species-options"
                required
                value={speciesInput}
                onChange={(e) => setSpeciesInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--bn-text)]"
              />
              <datalist id="bn-species-options">
                {BIRD_SPECIES_CATALOG.map((sp) => (
                  <option key={sp.speciesCode} value={sp.commonName} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--bn-text-muted)]">
                Habitat &amp; Count
              </label>
              <div className="mt-1 flex gap-2">
                <select
                  value={habitatInput}
                  onChange={(e) => setHabitatInput(e.target.value as HabitatType)}
                  className="flex-1 rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2 py-1.5 text-xs text-[var(--bn-text)]"
                >
                  {HABITATS.map((h) => (
                    <option key={h} value={h}>
                      {h[0].toUpperCase() + h.slice(1)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={countInput}
                  onChange={(e) => setCountInput(e.target.value)}
                  className="w-16 rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2 py-1.5 text-xs text-[var(--bn-text)]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--bn-text-muted)]">
                Date
              </label>
              <input
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--bn-text)]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--bn-text-muted)]">
                Location Name
              </label>
              <input
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--bn-text)]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--bn-text-muted)]">
                GPS (Lat, Lon)
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  placeholder="Lat"
                  className="w-1/2 rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2 py-1.5 font-mono text-xs text-[var(--bn-text)]"
                />
                <input
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  placeholder="Lon"
                  className="w-1/2 rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2 py-1.5 font-mono text-xs text-[var(--bn-text)]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--bn-text-muted)]">
                Field Notes
              </label>
              <input
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="Perch behavior, plumage, vocal cadence…"
                className="mt-1 w-full rounded-lg border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--bn-text)]"
              />
            </div>
            <div className="flex justify-end gap-2 sm:col-span-3">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg border border-[var(--bn-border)] px-3 py-1.5 text-xs font-semibold text-[var(--bn-text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--bn-accent)] px-4 py-1.5 text-xs font-semibold text-white"
              >
                Save Field Sighting
              </button>
            </div>
          </form>
        )}

        {/* Sightings Ledger List */}
        <div className="mt-4 space-y-2.5">
          {filteredSightings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--bn-border-strong)] p-8 text-center text-xs text-[var(--bn-text-muted)]">
              No sightings match your current habitat/season filter.
            </div>
          ) : (
            filteredSightings.map((item) => (
              <article
                key={item.id}
                className="rounded-xl border border-[var(--bn-border)] bg-[var(--bn-bg)]/45 p-3.5 transition hover:border-[var(--bn-border-strong)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Binoculars className="h-4 w-4 text-[var(--bn-accent)]" />
                      <h3 className="text-sm font-bold text-[var(--bn-text)]">
                        {item.commonName}
                      </h3>
                      <span className="text-xs italic text-[var(--bn-text-muted)]">
                        {item.scientificName}
                      </span>
                      <span className="rounded-md bg-[var(--bn-bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bn-text-muted)]">
                        ×{item.count}
                      </span>
                      {item.confidence !== null && (
                        <span className="rounded-full bg-[var(--bn-accent-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--bn-accent-strong)]">
                          {Math.round(item.confidence * 100)}% conf
                        </span>
                      )}
                      {item.peakFreqHz !== null && (
                        <span className="rounded-full bg-[var(--bn-amber-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--bn-amber)]">
                          {(item.peakFreqHz / 1000).toFixed(2)} kHz
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--bn-text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {item.observedDate} {item.observedTime} ({item.season})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3 text-[var(--bn-amber)]" />
                        {item.locationName}
                        {(item.latitude !== 0 || item.longitude !== 0) && (
                          <span className="font-mono opacity-80">
                            ({item.latitude.toFixed(3)}, {item.longitude.toFixed(3)})
                          </span>
                        )}
                      </span>
                      <span className="rounded-full bg-[var(--bn-bg-elevated)] px-2 py-0.5 capitalize text-[var(--bn-text-secondary)]">
                        {item.habitat}
                      </span>
                      <span className="rounded-full border border-[var(--bn-border)] px-2 py-0.5 text-[10px] uppercase">
                        {item.source}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteSighting(item.id)}
                    aria-label={`Remove ${item.commonName} sighting`}
                    className="rounded-lg p-1.5 text-[var(--bn-text-muted)] transition hover:bg-rose-500/10 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {item.notes && (
                  <p className="mt-2 text-xs leading-relaxed text-[var(--bn-text-secondary)]">
                    {item.notes}
                  </p>
                )}

                {item.ecologicalTags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {item.ecologicalTags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-[var(--bn-bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--bn-text-muted)]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
