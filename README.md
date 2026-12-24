> **Independent Nimi adaptation** of [birdnet-team/BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# BirdNET-Analyzer (Nimi Adaptation)

Local-first acoustic birdsong spectrogram studio and ornithology field journal adapted for [Nimi](https://github.com/nimiplatform/nimi) (`managed-web` + `web` carriers).

- **Upstream project**: [birdnet-team/BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer) (baseline commit `3601cb64bf53dbd3c8c1373d3355d244b256ee37`)
- **Upstream origin**: K. Lisa Yang Center for Conservation Bioacoustics at the Cornell Lab of Ornithology & Chemnitz University of Technology
- **License**: MIT (preserved verbatim in [LICENSE](./LICENSE))
- **App ID**: `io.github.nimiplatform.birdnet-analyzer`

## Highlights

- **Acoustic Spectrogram & Birdsong Synth Studio**: Real client-side radix-2 Cooley-Tukey FFT / STFT spectrogram rendering on HTML5 `<canvas>`, four playable Web Audio harmonic birdsong recordings (*Dawn Chorus — Common Blackbird*, *Pine Ridge — Great Tit & Chaffinch*, *Wetland Dusk — Eurasian Reed Warbler*, *Backyard — European Robin*), local `.wav`/`.mp3`/`.ogg` audio upload decoding, adjustable 0–12 kHz ceiling, sensitivity threshold, Inferno / Viridis / Dawn-Slate color maps, and deterministic acoustic peak/chirp detection.
- **Species Ledger & Seasonal Checklist**: Persistent `localStorage` ornithology field journal with habitat/season filters, 12-month migration phenology chart, life-list metrics, and authentic BirdNET Raven Selection Table (`.tsv`), eBird Record Format CSV, and JSON export/import.
- **Non-Intrusive Nimi v2 Integration**: Passive `<nimi-shell>` sibling lifecycle, on-demand **AI Ornithologist Field Guide** drawer (`ornithology_guide` text slot via `requireNimiRuntime`), and local `io.github.nimiplatform.birdnet_analyzer.sightings.v1` integration provider (`sightings.list`, `sightings.export_ebird_csv`).

## Development

```bash
pnpm install
pnpm run dev:web          # Local Vite dev server on http://127.0.0.1:4525
pnpm run test             # Run Vitest unit and component tests
pnpm run typecheck        # TypeScript strict check
pnpm run build            # Build managed-web carrier (dist/renderer)
pnpm run build:web        # Build web carrier (dist-web)
pnpm run check            # Validate Nimi v2 manifest and carrier boundaries
pnpm run pack             # Package .nimiapp bundle
```
