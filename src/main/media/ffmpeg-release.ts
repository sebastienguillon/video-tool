import { FFMPEG_RELEASES_URL, newestRelease } from '@shared/ffmpeg-version';
import type { Fetch } from '../downloads/yt-dlp-release';
import { errorMessage } from './exec';

/** The index weighs about 400 kB: room for a slow connection. */
const TIMEOUT_MS = 20_000;

/**
 * The newest FFmpeg release that ffmpeg.org lists, e.g. `8.0.1`. Asked for only when the user
 * checks for updates in Settings. Rejects with a message meant for the user.
 */
export async function latestFfmpegRelease(fetch: Fetch): Promise<string> {
  let listing: string;
  try {
    const response = await fetch(FFMPEG_RELEASES_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)}`);
    }
    listing = await response.text();
  } catch (error) {
    throw new Error(`Cannot reach ffmpeg.org (${errorMessage(error)}).`, { cause: error });
  }
  const latest = newestRelease(listing);
  if (latest === null) {
    throw new Error('ffmpeg.org lists no release.');
  }
  return latest;
}
