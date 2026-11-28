import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { YtDlpInfo, YtDlpRelease, YtDlpStatus } from '@shared/model';
import { YT_DLP_PAGE } from '@shared/yt-dlp-version';
import { DESKTOP } from '../core/desktop';
import { EnvironmentStore } from '../core/environment-store';
import { YtDlpStore } from '../core/yt-dlp-store';
import {
  environment,
  FakeDesktop,
  jsRuntime,
  latestRelease,
  settle,
  text,
  ytDlpInfo,
} from '../testing/fake-desktop';
import { SettingsPage } from './settings-page';

const newer: YtDlpRelease = { version: '2026.12.01', size: 23_700_000 };
const managed: YtDlpInfo = {
  ...ytDlpInfo,
  path: `${environment.dataDir}\\bin\\yt-dlp.exe`,
  source: 'managed',
};
const missing: YtDlpStatus = { found: null, installable: true, jsRuntime };

describe('SettingsPage', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<SettingsPage>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };
  /** As the app initializer does, then shows Settings. */
  const mount = async (): Promise<void> => {
    await TestBed.inject(EnvironmentStore).load();
    fixture = TestBed.createComponent(SettingsPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  /** yt-dlp is looked for again, and found as `status` says. */
  const lookAgain = async (status: YtDlpStatus): Promise<void> => {
    desktop.ytDlp = status;
    await TestBed.inject(YtDlpStore).findAgain();
    await render();
  };
  const section = (name: string): Element | null =>
    host.querySelector(`section[aria-labelledby="${name}-heading"]`);
  /** The terms of a section's list with their descriptions: `Version: 2026.11.23`. */
  const facts = (name: string): string[] =>
    [...(section(name)?.querySelectorAll('dt') ?? [])].map(
      (term) => `${text(term)}: ${text(term.nextElementSibling)}`,
    );
  const button = (label: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find((candidate) => text(candidate) === label);
  const click = async (label: string): Promise<void> => {
    button(label)?.click();
    await render();
  };
  const outcome = (): string => text(host.querySelector('app-yt-dlp-update [role="status"]'));
  const hint = (): string => text(host.querySelector('app-yt-dlp-update .hint'));
  const install = (): string => text(host.querySelector('.install p'));
  const progressBar = (): Element | null => host.querySelector('.install [role="progressbar"]');
  /** Runs `body` with the page in the document, where elements can have the focus. */
  const focusable = async (body: () => Promise<void>): Promise<void> => {
    document.body.append(host);
    try {
      await body();
    } finally {
      host.remove();
    }
  };

  it('shows the yt-dlp found, and asks GitHub nothing until asked', async () => {
    await mount();
    expect(text(host.querySelector('.toolbar h1'))).toBe('Settings');
    expect(facts('yt-dlp')).toEqual([
      'Version: 2026.11.23',
      `Location: ${ytDlpInfo.path} Installed outside Video Tool`,
      'Impersonation: Chrome, Edge, Firefox and Safari',
      'JavaScript: Deno 2.6.5 for YouTube’s scripts',
    ]);
    expect(button('Download Video Tool’s own copy')).toBeUndefined();
    expect(outcome()).toBe('');
    expect(desktop.callsTo('latestYtDlpRelease')).toEqual([]);
  });

  it('says when yt-dlp is Video Tool’s own copy', async () => {
    desktop.ytDlp = { found: managed, installable: true, jsRuntime };
    await mount();
    expect(facts('yt-dlp')[1]).toBe(
      `Location: ${managed.path} Video Tool’s own copy, which it keeps up to date`,
    );
  });

  it('names the browsers yt-dlp can pass for, and offers a copy that has them all', async () => {
    const browsers = (): string =>
      text(section('yt-dlp')?.querySelector('dt:nth-of-type(3) + dd span'));
    const offer = (): string => text(section('yt-dlp')?.querySelector('.offer'));
    await mount();
    expect(offer()).toBe('');
    await lookAgain({
      found: { ...ytDlpInfo, impersonateTargets: ['chrome'] },
      installable: true,
      jsRuntime,
    });
    expect(browsers()).toBe('Chrome');
    expect(offer()).toBe(
      'Video Tool’s own copy can pass for every browser. Download Video Tool’s own copy',
    );

    await lookAgain({
      found: { ...ytDlpInfo, impersonateTargets: ['chrome', 'edge'] },
      installable: true,
      jsRuntime,
    });
    expect(browsers()).toBe('Chrome and Edge');

    await lookAgain({
      found: { ...ytDlpInfo, impersonateTargets: [] },
      installable: true,
      jsRuntime,
    });
    expect(browsers()).toBe('Not available: this yt-dlp was built without curl_cffi.');
    await click('Download Video Tool’s own copy');
    expect(desktop.callsTo('installYtDlp')).toHaveLength(1);
    // Video Tool’s own copy is the one in use now.
    expect(facts('yt-dlp')[2]).toBe('Impersonation: Chrome, Edge, Firefox and Safari');
    expect(offer()).toBe('');
  });

  it('offers no copy of its own where Video Tool has none for the system', async () => {
    await mount();
    await lookAgain({
      found: { ...ytDlpInfo, impersonateTargets: [] },
      installable: false,
      jsRuntime,
    });
    expect(facts('yt-dlp')[2]).toBe(
      'Impersonation: Not available: this yt-dlp was built without curl_cffi.',
    );
  });

  it('says it is looking for yt-dlp while the first search runs', async () => {
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('getYtDlp', () => search.promise);
    await mount();
    expect(text(section('yt-dlp')?.querySelector('[role="status"]'))).toBe('Looking for yt-dlp…');
    expect(section('yt-dlp')?.querySelector('dl')).toBeNull();

    search.resolve(desktop.ytDlp);
    await render();
    expect(facts('yt-dlp')[0]).toBe('Version: 2026.11.23');
  });

  it('says what to do when yt-dlp is missing, and finds it once installed', async () => {
    desktop.ytDlp = missing;
    await mount();
    expect(text(section('yt-dlp')?.querySelector('.warning-text'))).toBe(
      'Not found. Video Tool needs yt-dlp to download videos.',
    );
    expect(text(section('yt-dlp')?.querySelector('.hint'))).toBe(
      'Or install it yourself, then Look again: winget install yt-dlp.yt-dlp',
    );
    expect(button('Download yt-dlp')).toBeDefined();
    expect(button('Check for updates')).toBeUndefined();

    await focusable(async () => {
      const search = Promise.withResolvers<YtDlpStatus>();
      desktop.respond('findYtDlp', () => search.promise);
      button('Look again')?.focus();
      await click('Look again');
      expect(button('Look again')?.getAttribute('aria-disabled')).toBe('true');
      expect(text(host.querySelector('.actions [role="status"]'))).toBe('Looking for yt-dlp…');
      await click('Look again');
      expect(desktop.callsTo('findYtDlp')).toHaveLength(1);

      search.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
      await render();
      expect(facts('yt-dlp')[0]).toBe('Version: 2026.11.23');
      // Look again went away with the warning: the next thing to do takes the focus.
      expect(text(document.activeElement)).toBe('Check for updates');
    });
  });

  it('gives the command that installs yt-dlp on each system, and offers none it cannot download', async () => {
    desktop.platform = 'darwin';
    desktop.ytDlp = { found: null, installable: false, jsRuntime };
    await mount();
    expect(text(section('yt-dlp')?.querySelector('.hint'))).toBe(
      'Or install it yourself, then Look again: brew install yt-dlp',
    );
    expect(button('Download yt-dlp')).toBeUndefined();
    expect(button('Look again')).toBeDefined();

    TestBed.resetTestingModule();
    desktop = new FakeDesktop();
    desktop.platform = 'linux';
    desktop.ytDlp = missing;
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    await mount();
    expect(text(section('yt-dlp')?.querySelector('.hint'))).toBe(
      'Or install it yourself, then Look again: pipx install "yt-dlp[default,curl-cffi]"',
    );
  });

  it('follows the download of yt-dlp, then uses it', async () => {
    desktop.ytDlp = missing;
    const installed = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('installYtDlp', () => installed.promise);
    await mount();
    expect(host.querySelector('.install')?.classList).toContain('visually-hidden');

    await focusable(async () => {
      button('Download yt-dlp')?.focus();
      await click('Download yt-dlp');
      expect(host.querySelector('.install')?.classList).not.toContain('visually-hidden');
      expect(install()).toBe('Downloading yt-dlp…');
      expect(progressBar()?.classList).toContain('indeterminate');
      expect(progressBar()?.hasAttribute('aria-valuenow')).toBe(false);
      expect(button('Download yt-dlp')?.getAttribute('aria-disabled')).toBe('true');
      expect(button('Look again')?.getAttribute('aria-disabled')).toBe('true');
      await click('Download yt-dlp');
      expect(desktop.callsTo('installYtDlp')).toHaveLength(1);

      desktop.emitInstallProgress({ receivedBytes: 12_300_000, totalBytes: 23_627_865 });
      await render();
      expect(install()).toBe('Downloading yt-dlp… 12.3 MB of 23.6 MB');
      // Only the step is announced, not the sizes, which change many times a second.
      expect(text(host.querySelector('.install [role="status"]'))).toBe('Downloading yt-dlp…');
      expect(progressBar()?.classList).not.toContain('indeterminate');
      expect(progressBar()?.getAttribute('aria-valuenow')).toBe('52');

      installed.resolve({ found: managed, installable: true, jsRuntime });
      await render();
      expect(install()).toBe('yt-dlp 2026.11.23 is installed.');
      expect(progressBar()).toBeNull();
      expect(facts('yt-dlp')[1]).toBe(
        `Location: ${managed.path} Video Tool’s own copy, which it keeps up to date`,
      );
      expect(text(document.activeElement)).toBe('Check for updates');
    });
  });

  it('says why the download of yt-dlp failed', async () => {
    desktop.ytDlp = missing;
    desktop.respond('installYtDlp', () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'ytdlp:install': Error: The yt-dlp download is damaged: try again.",
        ),
      ),
    );
    await mount();
    await click('Download yt-dlp');
    expect(install()).toBe('The yt-dlp download is damaged: try again.');
    expect(host.querySelector('.install .error-text')).not.toBeNull();
    expect(button('Download yt-dlp')?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('says when yt-dlp is up to date, after looking for it again', async () => {
    await mount();
    await click('Check for updates');
    expect(desktop.callsTo('latestYtDlpRelease')).toHaveLength(1);
    // It may have been updated outside Video Tool since it was found.
    expect(desktop.callsTo('findYtDlp')).toHaveLength(1);
    expect(outcome()).toBe('yt-dlp is up to date: 2026.11.23 is the latest release.');
    expect(button('Update')).toBeUndefined();
    expect(host.querySelector('app-yt-dlp-update .hint')).toBeNull();
  });

  it('updates Video Tool’s own copy when a newer release is out', async () => {
    desktop.ytDlp = { found: managed, installable: true, jsRuntime };
    desktop.respond('latestYtDlpRelease', () => Promise.resolve(newer));
    const installed = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('installYtDlp', () => installed.promise);
    await mount();

    await focusable(async () => {
      await click('Check for updates');
      expect(outcome()).toBe('yt-dlp 2026.12.01 is available; this one is 2026.11.23.');
      expect(hint()).toBe('');
      button('Update')?.focus();
      await click('Update');
      expect(button('Update')?.getAttribute('aria-disabled')).toBe('true');
      expect(install()).toBe('Downloading yt-dlp…');

      installed.resolve({
        found: { ...managed, version: newer.version },
        installable: true,
        jsRuntime,
      });
      await render();
      expect(install()).toBe('yt-dlp 2026.12.01 is installed.');
      expect(outcome()).toBe('yt-dlp is up to date: 2026.12.01 is the latest release.');
      expect(button('Update')).toBeUndefined();
      expect(text(document.activeElement)).toBe('Check for updates');
    });
  });

  it('offers Video Tool’s own copy for a newer release, or the command that updates the one found', async () => {
    desktop.respond('latestYtDlpRelease', () => Promise.resolve(newer));
    await mount();
    await click('Check for updates');
    expect(outcome()).toBe('yt-dlp 2026.12.01 is available; this one is 2026.11.23.');
    expect(hint()).toBe('Update it, then check again: winget upgrade yt-dlp.yt-dlp');
    await click('Download Video Tool’s own copy');
    expect(desktop.callsTo('installYtDlp')).toHaveLength(1);
  });

  it('says to update yt-dlp the way it was installed when its path tells nothing', async () => {
    desktop.ytDlp = {
      found: { ...ytDlpInfo, path: 'D:\\Tools\\yt-dlp.exe', version: '2026.10.01' },
      installable: false,
      jsRuntime,
    };
    await mount();
    await click('Check for updates');
    expect(outcome()).toBe('yt-dlp 2026.11.23 is available; this one is 2026.10.01.');
    expect(hint()).toBe('Update it the way you installed it, then check again.');
    expect(button('Download Video Tool’s own copy')).toBeUndefined();
  });

  it('says when a build cannot be compared with the latest release', async () => {
    desktop.ytDlp = { found: { ...ytDlpInfo, version: 'b2c4e9f' }, installable: true, jsRuntime };
    await mount();
    await click('Check for updates');
    expect(outcome()).toBe(
      `The latest release is ${latestRelease.version}; this build (b2c4e9f) cannot be compared with it.`,
    );
    expect(button('Download Video Tool’s own copy')).toBeUndefined();
  });

  it('shows the check under way once, then why it failed, and checks again on request', async () => {
    const answer = Promise.withResolvers<YtDlpRelease>();
    desktop.respond('latestYtDlpRelease', () => answer.promise);
    await mount();
    await click('Check for updates');
    expect(outcome()).toBe('Checking GitHub…');
    expect(button('Check for updates')?.getAttribute('aria-disabled')).toBe('true');
    await click('Check for updates');
    expect(desktop.callsTo('latestYtDlpRelease')).toHaveLength(1);

    answer.reject(
      new Error(
        "Error invoking remote method 'ytdlp:latest-release': Error: GitHub refused the check: too many requests from this network. Try again in an hour.",
      ),
    );
    await render();
    expect(outcome()).toBe(
      'GitHub refused the check: too many requests from this network. Try again in an hour.',
    );
    expect(host.querySelector('app-yt-dlp-update .error-text')).not.toBeNull();
    expect(button('Check for updates')?.hasAttribute('aria-disabled')).toBe(false);

    desktop.respond('latestYtDlpRelease', () => Promise.resolve(latestRelease));
    await click('Check for updates');
    expect(outcome()).toBe('yt-dlp is up to date: 2026.11.23 is the latest release.');
  });

  it('links to yt-dlp on GitHub', async () => {
    await mount();
    const link = section('yt-dlp')?.querySelector<HTMLAnchorElement>('a');
    expect(text(link)).toBe('yt-dlp on GitHub');
    expect(link?.getAttribute('href')).toBe(YT_DLP_PAGE);
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
  });

  it('shows the ffmpeg found', async () => {
    await mount();
    expect(facts('ffmpeg')).toEqual(['Version: 7.1', 'Location: C:\\ffmpeg\\bin\\ffmpeg.exe']);
    expect(section('ffmpeg')?.querySelector('.warning-text')).toBeNull();
  });

  it('says how to install ffmpeg when it is missing', async () => {
    desktop.respond('getEnvironment', () => Promise.resolve({ ...environment, ffmpeg: null }));
    await mount();
    expect(facts('ffmpeg')).toEqual([]);
    expect(text(section('ffmpeg')?.querySelector('.warning-text'))).toBe(
      'Not found. Video Tool needs ffmpeg to process videos.',
    );
    expect(text(section('ffmpeg')?.querySelector('.hint'))).toBe(
      'Install it, then restart Video Tool: winget install Gyan.FFmpeg',
    );
  });

  it('says when ffmpeg is too old, and how to update it', async () => {
    desktop.respond('getEnvironment', () =>
      Promise.resolve({
        ...environment,
        ffmpeg: { path: 'C:\\tools\\ffmpeg.exe', version: '3.2.4', supported: false },
      }),
    );
    await mount();
    expect(facts('ffmpeg')).toEqual([
      'Version: 3.2.4 Too old: ffmpeg 4.4 or later is needed.',
      'Location: C:\\tools\\ffmpeg.exe',
    ]);
    expect(text(section('ffmpeg')?.querySelector('.hint'))).toBe(
      'Update it, then restart Video Tool: winget install Gyan.FFmpeg',
    );
  });

  it('says which Video Tool this is, and where it keeps its data', async () => {
    await mount();
    expect(facts('about')).toEqual([
      'Version: 2026.10.0-alpha.1',
      `Data folder: ${environment.dataDir}`,
    ]);
  });

  it('says when yt-dlp has no Deno for YouTube, and how to install it', async () => {
    desktop.ytDlp = { ...desktop.ytDlp, jsRuntime: null };
    await mount();
    expect(facts('yt-dlp')).toContain(
      'JavaScript: Deno was not found: YouTube may give fewer formats, or none. Install it, then check for updates: winget install DenoLand.Deno',
    );
  });
});
