import type { DownloadState } from '@shared/model';
import { formatDuration } from '@shared/time';
import { formatFileSize } from '../ui/format/file-size-pipe';

type Running = Extract<DownloadState, { kind: 'running' }>;

/** A transfer rate, in the units of file sizes: `3.1 MB/s`. */
export function formatSpeed(bytesPerSecond: number, locale: string): string {
  return `${formatFileSize(bytesPerSecond, locale)}/s`;
}

/** Of a running download: whole percents of the file being downloaded, `null` while unknown. */
export function downloadPercent(state: Running): number | null {
  return state.phase === 'downloading' && state.progress !== null
    ? Math.floor(state.progress * 100)
    : null;
}

/**
 * Where a running download stands, in a line: `Video 3 of 12 · 42% · 3.1 MB/s · 1:20 left`,
 * `Starting…`, `Processing…` (merging, converting or embedding).
 */
export function describeRunning(state: Running, locale: string): string {
  const parts: string[] = [];
  if (state.entry !== null) {
    parts.push(`Video ${state.entry.index} of ${state.entry.count}`);
  }
  switch (state.phase) {
    case 'starting':
      parts.push('Starting…');
      break;
    case 'processing':
      parts.push('Processing…');
      break;
    case 'downloading': {
      const percent = downloadPercent(state);
      const figures = [
        percent === null ? null : `${percent}%`,
        state.speed === null ? null : formatSpeed(state.speed, locale),
        state.etaSec === null ? null : `${formatDuration(state.etaSec)} left`,
      ].filter((part) => part !== null);
      parts.push(...(figures.length === 0 ? ['Downloading…'] : figures));
      break;
    }
  }
  return parts.join(' · ');
}

/** The name of a file, from its path on any system. */
export function fileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}
