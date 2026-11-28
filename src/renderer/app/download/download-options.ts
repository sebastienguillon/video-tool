import type {
  AudioFormat,
  CookiesBrowser,
  DownloadOptions,
  DownloadQuality,
  ImpersonateTarget,
  SubtitleMode,
  VideoContainer,
  YtDlpInfo,
} from '@shared/model';
import {
  AUDIO_FORMATS,
  COOKIES_BROWSERS,
  DOWNLOAD_QUALITIES,
  IMPERSONATE_TARGETS,
  SUBTITLE_MODES,
  VIDEO_CONTAINERS,
} from '@shared/model';

/** A choice of a `<select>`: the option's value, and what it says. */
export interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
}

/** The browsers by their names, for impersonation and for cookies alike. */
export const BROWSER_NAMES: Readonly<Record<ImpersonateTarget | CookiesBrowser, string>> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  brave: 'Brave',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  chromium: 'Chromium',
};

const QUALITY_LABELS: Readonly<Record<DownloadQuality, string>> = {
  best: 'Best available',
  2160: 'Up to 2160p (4K)',
  1440: 'Up to 1440p',
  1080: 'Up to 1080p',
  720: 'Up to 720p',
  480: 'Up to 480p',
  audio: 'Audio only',
};

const CONTAINER_LABELS: Readonly<Record<VideoContainer, string>> = {
  auto: 'Original',
  mp4: 'MP4',
  mkv: 'MKV',
};

const AUDIO_FORMAT_LABELS: Readonly<Record<AudioFormat, string>> = {
  auto: 'Original',
  mp3: 'MP3',
  m4a: 'M4A',
  opus: 'Opus',
};

const SUBTITLE_LABELS: Readonly<Record<SubtitleMode, string>> = {
  none: 'None',
  embed: 'In the video',
  files: 'As separate files',
};

function choices<T extends string>(
  values: readonly T[],
  labels: Readonly<Record<T, string>>,
): readonly Choice<T>[] {
  return values.map((value) => ({ value, label: labels[value] }));
}

export const QUALITY_CHOICES = choices(DOWNLOAD_QUALITIES, QUALITY_LABELS);
export const CONTAINER_CHOICES = choices(VIDEO_CONTAINERS, CONTAINER_LABELS);
export const AUDIO_FORMAT_CHOICES = choices(AUDIO_FORMATS, AUDIO_FORMAT_LABELS);
export const SUBTITLE_CHOICES = choices(SUBTITLE_MODES, SUBTITLE_LABELS);
export const IMPERSONATE_CHOICES = choices(IMPERSONATE_TARGETS, BROWSER_NAMES);
export const COOKIES_CHOICES = choices(COOKIES_BROWSERS, BROWSER_NAMES);

/** The value of the option chosen in the `<select>` an event comes from. */
export function selectedValue(event: Event): string {
  return (event.target as HTMLSelectElement).value;
}

/**
 * Why the yt-dlp found cannot pass for the browser chosen; `null` when it can, when impersonation
 * is off, or while no yt-dlp is known (the banner speaks for that). Video Tool’s own copy is a
 * release build, which has curl_cffi: offering it is the way out for a copy installed otherwise.
 */
export function impersonationIssue(
  options: DownloadOptions,
  found: YtDlpInfo | null,
): string | null {
  if (!options.impersonate || found === null) {
    return null;
  }
  if (found.impersonateTargets.includes(options.impersonateTarget)) {
    return null;
  }
  const browser = BROWSER_NAMES[options.impersonateTarget];
  return found.source === 'managed'
    ? `This yt-dlp cannot impersonate ${browser}: turn this off.`
    : `This yt-dlp cannot impersonate ${browser}: turn this off, or download Video Tool’s own copy in Settings.`;
}
