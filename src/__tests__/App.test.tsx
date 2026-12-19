import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NimiLocalAppTextTurnEvent } from '@nimiplatform/sdk/app';
import App from '@/App';
import { setRequireRuntimeOverride } from '@/nimi/runtime';

describe('BirdNET-Analyzer Studio App', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    setRequireRuntimeOverride(null);
  });

  it('renders offline without login, displays spectrogram canvas, and logs acoustic detections', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByTestId('bn-nav-analyzer')).toBeInTheDocument();
    expect(screen.getByTestId('bn-nav-journal')).toBeInTheDocument();
    expect(screen.getByTestId('bn-spectrogram-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('bn-open-ai-btn')).toBeInTheDocument();
    expect(screen.getByTestId('bn-sighting-count')).toHaveTextContent('5');

    // No AI drawer or model pill permanently mounted in main chrome
    expect(screen.queryByTestId('bn-ai-drawer')).not.toBeInTheDocument();

    // Switch to Pine Ridge preset and verify detections update
    await user.click(screen.getByRole('button', { name: /Pine Ridge — Great Tit & Chaffinch/i }));
    expect(screen.getAllByText('Great Tit').length).toBeGreaterThan(0);

    // Log first detection to Field Journal and verify bn-sighting-count increments
    const logButtons = screen.getAllByRole('button', { name: /Log Sighting/i });
    expect(logButtons.length).toBeGreaterThan(0);
    await user.click(logButtons[0]);
    expect(screen.getByTestId('bn-sighting-count')).toHaveTextContent('6');

    // Navigate to Field Journal & verify phenology chart + filters work
    await user.click(screen.getByTestId('bn-nav-journal'));
    expect(screen.getByRole('img', { name: /migration phenology bar chart/i })).toBeInTheDocument();
    const habitatSelect = screen.getByLabelText(/Filter by habitat/i);
    await user.selectOptions(habitatSelect, 'wetland');
    expect(screen.getByText('Eurasian Reed Warbler')).toBeInTheDocument();
  });

  it('opens on-demand AI Ornithologist Drawer, runs structured generation, and saves dossier to journal', async () => {
    const user = userEvent.setup();
    setRequireRuntimeOverride(async () => {
      const events: NimiLocalAppTextTurnEvent[] = [
        {
          type: 'delta',
          text: JSON.stringify({
            fieldNoteTitle: 'Dawn Woodland Blackbird Survey',
            commonName: 'Common Blackbird',
            scientificName: 'Turdus merula',
            speciesCode: 'eurbla',
            habitat: 'woodland',
            season: 'spring',
            peakFreqHz: 2680,
            acousticSignature: 'Mellow unrepeated 2–3.3 kHz fluted phrases.',
            behaviorSummary:
              'Resident territorial male broadcasting from canopy edge at civil twilight.',
            lookAlikes: ['Song Thrush — repeats phrases 2–4 times cleanly'],
            fieldChecklistTips: ['Verify unrepeated phrase cadence on spectrogram'],
            ecologicalTags: ['dawn-chorus', 'woodland-edge'],
          }),
        } as NimiLocalAppTextTurnEvent,
        { type: 'completed' } as NimiLocalAppTextTurnEvent,
      ];
      return {
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            ai: {
              text: {
                streamTurn: async () => ({
                  cancel: async () => undefined,
                  async *[Symbol.asyncIterator]() {
                    for (const ev of events) yield ev;
                  },
                }),
              },
            },
          },
        },
      } as never;
    });

    render(<App />);
    expect(screen.getByTestId('bn-sighting-count')).toHaveTextContent('5');

    await user.click(screen.getByTestId('bn-open-ai-btn'));
    const drawer = screen.getByTestId('bn-ai-drawer');
    expect(drawer).toBeInTheDocument();
    expect(drawer.querySelector('nimi-model-pill[slot-id="ornithology_guide"]')).not.toBeNull();

    await user.click(screen.getByTestId('bn-ai-sample-btn'));
    const textarea = screen.getByTestId('bn-ai-input') as HTMLTextAreaElement;
    expect(textarea.value.length).toBeGreaterThan(20);

    await user.click(screen.getByTestId('bn-ai-generate-btn'));

    const saveBtn = await screen.findByTestId('bn-ai-save-btn');
    expect(screen.getByText('Dawn Woodland Blackbird Survey')).toBeInTheDocument();

    await user.click(saveBtn);
    expect(screen.getByTestId('bn-sighting-count')).toHaveTextContent('6');
  });

  it('surfaces real AI errors in bn-ai-error without faking success', async () => {
    const user = userEvent.setup();
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        client: {
          ai: {
            text: {
              streamTurn: async () => ({
                cancel: async () => undefined,
                async *[Symbol.asyncIterator]() {
                  yield {
                    type: 'failed',
                    reasonCode: 'SLOT_MODEL_ERROR',
                    actionHint: 'Model inference failed',
                  };
                },
              }),
            },
          },
        },
      },
    }) as never);

    render(<App />);
    await user.click(screen.getByTestId('bn-open-ai-btn'));
    fireEvent.change(screen.getByTestId('bn-ai-input'), {
      target: { value: 'Identify this chirp' },
    });
    await user.click(screen.getByTestId('bn-ai-generate-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('bn-ai-error')).toHaveTextContent('SLOT_MODEL_ERROR');
    });
    expect(screen.queryByTestId('bn-ai-save-btn')).not.toBeInTheDocument();
  });
});
