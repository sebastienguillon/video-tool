import { describe, expect, it } from 'vitest';
import { compareVersions, compareWithRelease, versionNumbers } from './yt-dlp-version';

describe('versionNumbers', () => {
  it('reads releases and nightly builds', () => {
    expect(versionNumbers('2026.11.23')).toEqual([2026, 11, 23]);
    expect(versionNumbers('2026.11.24.123456')).toEqual([2026, 11, 24, 123456]);
    expect(versionNumbers('2024.8.6')).toEqual([2024, 8, 6]);
  });

  it('ignores a leading v, white space and what follows the numbers', () => {
    expect(versionNumbers(' v2026.11.23\n')).toEqual([2026, 11, 23]);
    expect(versionNumbers('2026.11.23 (pip)')).toEqual([2026, 11, 23]);
  });

  it('gives null for what is not a dated version', () => {
    expect(versionNumbers('')).toBeNull();
    expect(versionNumbers('unknown')).toBeNull();
    expect(versionNumbers('1.2.3')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('orders by date, then by build', () => {
    expect(compareVersions([2026, 11, 23], [2026, 12, 1])).toBeLessThan(0);
    expect(compareVersions([2026, 11, 23, 5], [2026, 11, 23])).toBeGreaterThan(0);
    expect(compareVersions([2026, 11, 23], [2026, 11, 23, 0])).toBe(0);
  });
});

describe('compareWithRelease', () => {
  it('says whether a newer release is out', () => {
    expect(compareWithRelease('2026.10.30', '2026.11.23')).toBe('outdated');
    expect(compareWithRelease('2026.11.23', '2026.11.23')).toBe('current');
  });

  it('takes a nightly build after the release for a current one', () => {
    expect(compareWithRelease('2026.11.24.010203', '2026.11.23')).toBe('current');
    expect(compareWithRelease('2026.11.22.010203', '2026.11.23')).toBe('outdated');
  });

  it('cannot compare versions named otherwise', () => {
    expect(compareWithRelease('custom-build', '2026.11.23')).toBe('unknown');
    expect(compareWithRelease('2026.11.23', 'latest')).toBe('unknown');
  });
});
