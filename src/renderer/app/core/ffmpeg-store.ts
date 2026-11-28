import { inject, Injectable, signal } from '@angular/core';
import { compareWithRelease } from '@shared/ffmpeg-version';
import { createLogger } from '@shared/log';
import type { FfmpegInfo } from '@shared/model';
import type { ReleaseComparison } from '@shared/release';
import { DESKTOP, ipcErrorMessage } from './desktop';
import { EnvironmentStore } from './environment-store';

const log = createLogger('ffmpeg');

/** ffmpeg or ffprobe, as compared with the latest release. */
export interface ComparedTool {
  readonly name: 'ffmpeg' | 'ffprobe';
  /** As the tool reports it. */
  readonly version: string;
}

/** A check for a newer FFmpeg, made on request: it asks ffmpeg.org. */
export type FfmpegCheck =
  | { readonly step: 'idle' }
  | { readonly step: 'checking' }
  | {
      readonly step: 'done';
      /** The newest release on ffmpeg.org, e.g. `8.0.1`. */
      readonly latest: string;
      /** An out-of-date tool comes first, then one that cannot be compared. */
      readonly comparison: ReleaseComparison;
      /** The tools in that state. */
      readonly tools: readonly ComparedTool[];
    }
  | { readonly step: 'error'; readonly message: string };

/**
 * The check for a newer FFmpeg than the ffmpeg and ffprobe found at launch. Both come with every
 * release, so one check compares both. Kept here rather than in Settings, so that its outcome
 * outlives leaving the page.
 */
@Injectable({ providedIn: 'root' })
export class FfmpegStore {
  private readonly desktop = inject(DESKTOP);
  private readonly environment = inject(EnvironmentStore);
  private readonly checkState = signal<FfmpegCheck>({ step: 'idle' });

  readonly updateCheck = this.checkState.asReadonly();

  /**
   * Asks ffmpeg.org for the latest release, and compares ffmpeg and ffprobe with it. Never for tools
   * shipped with the app, which updates them, nor without any.
   */
  async checkForUpdates(): Promise<void> {
    const found = this.environment.environment()?.ffmpeg ?? null;
    if (found === null || found.bundled || this.checkState().step === 'checking') {
      return;
    }
    this.checkState.set({ step: 'checking' });
    try {
      const latest = await this.desktop.latestFfmpegRelease();
      this.checkState.set({ step: 'done', latest, ...outcomeOf(found, latest) });
    } catch (error) {
      log.warn('Cannot check for a newer FFmpeg:', error);
      this.checkState.set({ step: 'error', message: ipcErrorMessage(error) });
    }
  }
}

function outcomeOf(
  found: FfmpegInfo,
  latest: string,
): { readonly comparison: ReleaseComparison; readonly tools: readonly ComparedTool[] } {
  const compared = (
    [
      { name: 'ffmpeg', version: found.version },
      { name: 'ffprobe', version: found.ffprobe.version },
    ] as const
  ).map((tool) => ({ tool, comparison: compareWithRelease(tool.version, latest) }));
  const comparison =
    (['outdated', 'unknown'] as const).find((state) =>
      compared.some((entry) => entry.comparison === state),
    ) ?? 'current';
  return {
    comparison,
    tools: compared.filter((entry) => entry.comparison === comparison).map((entry) => entry.tool),
  };
}
