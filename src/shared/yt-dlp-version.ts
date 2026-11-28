/**
 * yt-dlp versions, as `yt-dlp --version` prints them, against its latest release on GitHub.
 * Releases are named after their date (`2026.11.23`); nightly builds add the time they were built
 * (`2026.11.24.123456`), so comparing the numbers in order tells which came out last.
 */

/** Where yt-dlp is published, and documented. */
export const YT_DLP_PAGE = 'https://github.com/yt-dlp/yt-dlp';

/** How an installed version compares with the latest release. */
export type ReleaseComparison = 'outdated' | 'current' | 'unknown';

/**
 * The numbers a version is made of: `2026.11.23` → [2026, 11, 23], `2026.11.24.123456` →
 * [2026, 11, 24, 123456]. A `v` before them, or anything after (`2026.11.23 (pip)`), is ignored.
 * `null` when it does not start with a date.
 */
export function versionNumbers(version: string): readonly number[] | null {
  const match = /^v?(\d{4})\.(\d{1,2})\.(\d{1,2})(?:\.(\d+))?/.exec(version.trim());
  if (match === null) {
    return null;
  }
  const [, year = '', month = '', day = '', build] = match;
  return [
    Number(year),
    Number(month),
    Number(day),
    ...(build === undefined ? [] : [Number(build)]),
  ];
}

/** Negative if `a` came out before `b`; a missing build number counts as 0. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** `unknown` when either version is not one yt-dlp releases are named with. */
export function compareWithRelease(installed: string, latest: string): ReleaseComparison {
  const ours = versionNumbers(installed);
  const theirs = versionNumbers(latest);
  if (ours === null || theirs === null) {
    return 'unknown';
  }
  return compareVersions(ours, theirs) < 0 ? 'outdated' : 'current';
}
