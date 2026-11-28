import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import { ytDlpInfo } from '../testing/fake-desktop';
import { impersonationIssue, QUALITY_CHOICES } from './download-options';

describe('impersonationIssue', () => {
  const chromeOnly = { ...ytDlpInfo, impersonateTargets: ['chrome' as const] };

  it('has nothing to say when yt-dlp can pass for the browser chosen', () => {
    expect(impersonationIssue(DEFAULT_DOWNLOAD_OPTIONS, ytDlpInfo)).toBeNull();
    expect(impersonationIssue(DEFAULT_DOWNLOAD_OPTIONS, chromeOnly)).toBeNull();
  });

  it('has nothing to say when impersonation is off, or while no yt-dlp is known', () => {
    const edge = { ...DEFAULT_DOWNLOAD_OPTIONS, impersonateTarget: 'edge' as const };
    expect(impersonationIssue({ ...edge, impersonate: false }, chromeOnly)).toBeNull();
    expect(impersonationIssue(edge, null)).toBeNull();
  });

  it('offers Video Tool’s own copy in place of one installed otherwise', () => {
    const options = { ...DEFAULT_DOWNLOAD_OPTIONS, impersonateTarget: 'edge' as const };
    expect(impersonationIssue(options, chromeOnly)).toBe(
      'This yt-dlp cannot impersonate Edge: turn this off, or download Video Tool’s own copy in Settings.',
    );
    expect(
      impersonationIssue(DEFAULT_DOWNLOAD_OPTIONS, { ...ytDlpInfo, impersonateTargets: [] }),
    ).toBe(
      'This yt-dlp cannot impersonate Chrome: turn this off, or download Video Tool’s own copy in Settings.',
    );
    expect(impersonationIssue(options, { ...chromeOnly, source: 'managed' })).toBe(
      'This yt-dlp cannot impersonate Edge: turn this off.',
    );
  });
});

describe('QUALITY_CHOICES', () => {
  it('lists the qualities in their order, with their labels', () => {
    expect(QUALITY_CHOICES.map(({ value, label }) => `${value}: ${label}`)).toEqual([
      'best: Best available',
      '2160: Up to 2160p (4K)',
      '1440: Up to 1440p',
      '1080: Up to 1080p',
      '720: Up to 720p',
      '480: Up to 480p',
      'audio: Audio only',
    ]);
  });
});
