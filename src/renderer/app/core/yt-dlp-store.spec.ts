import { TestBed } from '@angular/core/testing';
import type { YtDlpInfo, YtDlpRelease, YtDlpStatus } from '@shared/model';
import { FakeDesktop, jsRuntime, latestRelease, settle, ytDlpInfo } from '../testing/fake-desktop';
import { DESKTOP } from './desktop';
import { YtDlpStore } from './yt-dlp-store';

const missing: YtDlpStatus = { found: null, installable: true, jsRuntime };
const newer: YtDlpRelease = { version: '2026.12.01', size: 23_700_000 };

describe('YtDlpStore', () => {
  let desktop: FakeDesktop;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  /** Creates the store, which starts looking for yt-dlp, and lets the search end. */
  const start = async (): Promise<YtDlpStore> => {
    const store = TestBed.inject(YtDlpStore);
    await settle();
    return store;
  };

  it('waits for the search that starts with the app, saying it is looking meanwhile', async () => {
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('getYtDlp', () => search.promise);
    const store = TestBed.inject(YtDlpStore);
    expect(store.looking()).toBe(true);
    expect(store.status()).toBeNull();
    expect(store.found()).toBeNull();
    expect(store.missing()).toBe(false);

    search.resolve(desktop.ytDlp);
    await settle();
    expect(store.looking()).toBe(false);
    expect(store.found()).toEqual(ytDlpInfo);
    expect(store.missing()).toBe(false);
    expect(desktop.callsTo('getYtDlp')).toHaveLength(1);
  });

  it('knows yt-dlp is missing, also when the search fails', async () => {
    desktop.ytDlp = missing;
    const store = await start();
    expect(store.missing()).toBe(true);
    expect(store.status()).toEqual(missing);

    TestBed.resetTestingModule();
    desktop = new FakeDesktop();
    desktop.respond('getYtDlp', () => Promise.reject(new Error('The search crashed')));
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    const failed = await start();
    expect(failed.missing()).toBe(true);
    // Nothing says Video Tool can download yt-dlp for this system.
    expect(failed.status()).toEqual({ found: null, installable: false, jsRuntime: null });
    expect(failed.looking()).toBe(false);
  });

  it('looks again on request, once at a time', async () => {
    desktop.ytDlp = missing;
    const store = await start();
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('findYtDlp', () => search.promise);

    const looking = store.findAgain();
    expect(store.looking()).toBe(true);
    await store.findAgain();
    expect(desktop.callsTo('findYtDlp')).toHaveLength(1);

    search.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
    await looking;
    expect(store.looking()).toBe(false);
    expect(store.found()).toEqual(ytDlpInfo);
  });

  it('compares the yt-dlp found with the latest release', async () => {
    const store = await start();
    expect(store.updateCheck()).toEqual({ step: 'idle' });
    await store.checkForUpdates();
    expect(store.updateCheck()).toEqual({
      step: 'done',
      release: latestRelease,
      comparison: 'current',
    });

    desktop.respond('latestYtDlpRelease', () => Promise.resolve(newer));
    await store.checkForUpdates();
    expect(store.updateCheck()).toEqual({ step: 'done', release: newer, comparison: 'outdated' });
  });

  it('cannot compare without a yt-dlp, nor with a build not named after its date', async () => {
    desktop.ytDlp = missing;
    const store = await start();
    await store.checkForUpdates();
    expect(store.updateCheck()).toMatchObject({ step: 'done', comparison: 'unknown' });

    desktop.ytDlp = {
      found: { ...ytDlpInfo, version: 'unknown-build' },
      installable: true,
      jsRuntime,
    };
    await store.findAgain();
    expect(store.updateCheck()).toMatchObject({ step: 'done', comparison: 'unknown' });
  });

  it('compares again when yt-dlp is found again', async () => {
    desktop.ytDlp = {
      found: { ...ytDlpInfo, version: '2026.10.01' },
      installable: true,
      jsRuntime,
    };
    const store = await start();
    await store.checkForUpdates();
    expect(store.updateCheck()).toMatchObject({ comparison: 'outdated' });

    desktop.ytDlp = { found: ytDlpInfo, installable: true, jsRuntime };
    await store.findAgain();
    expect(store.updateCheck()).toMatchObject({ comparison: 'current' });
  });

  it('checks once at a time, and says why a check failed', async () => {
    const store = await start();
    const answer = Promise.withResolvers<YtDlpRelease>();
    desktop.respond('latestYtDlpRelease', () => answer.promise);

    const checking = store.checkForUpdates();
    expect(store.updateCheck()).toEqual({ step: 'checking' });
    await store.checkForUpdates();
    expect(desktop.callsTo('latestYtDlpRelease')).toHaveLength(1);

    answer.reject(
      new Error(
        "Error invoking remote method 'ytdlp:latest-release': Error: Cannot reach GitHub (net::ERR_INTERNET_DISCONNECTED).",
      ),
    );
    await checking;
    expect(store.updateCheck()).toEqual({
      step: 'error',
      message: 'Cannot reach GitHub (net::ERR_INTERNET_DISCONNECTED).',
    });
  });

  it('installs Video Tool’s own copy, following its progress, and uses it from then on', async () => {
    desktop.ytDlp = {
      found: { ...ytDlpInfo, version: '2026.10.01' },
      installable: true,
      jsRuntime,
    };
    const store = await start();
    await store.checkForUpdates();
    expect(store.updateCheck()).toMatchObject({ comparison: 'outdated' });
    // Progress that arrives while nothing installs is someone else’s.
    desktop.emitInstallProgress({ receivedBytes: 1, totalBytes: 2 });
    expect(store.install()).toEqual({ step: 'idle' });

    const installed = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('installYtDlp', () => installed.promise);
    const installing = store.installLatest();
    expect(store.installing()).toBe(true);
    expect(store.install()).toEqual({ step: 'installing', progress: null });
    desktop.emitInstallProgress({ receivedBytes: 12_300_000, totalBytes: 23_627_865 });
    expect(store.install()).toEqual({
      step: 'installing',
      progress: { receivedBytes: 12_300_000, totalBytes: 23_627_865 },
    });
    // Neither a second install nor a search while one runs.
    await store.installLatest();
    await store.findAgain();
    expect(desktop.callsTo('installYtDlp')).toHaveLength(1);
    expect(desktop.callsTo('findYtDlp')).toEqual([]);

    const managed: YtDlpInfo = {
      ...ytDlpInfo,
      path: 'C:\\Video Tool\\bin\\yt-dlp.exe',
      source: 'managed',
    };
    installed.resolve({ found: managed, installable: true, jsRuntime });
    await installing;
    expect(store.installing()).toBe(false);
    expect(store.install()).toEqual({ step: 'done', version: '2026.11.23' });
    expect(store.found()?.source).toBe('managed');
    // What the check said is out of date: the copy just installed is the latest release.
    expect(store.updateCheck()).toMatchObject({ comparison: 'current' });
  });

  it('says why an install failed, and keeps the yt-dlp it had', async () => {
    const store = await start();
    desktop.respond('installYtDlp', () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'ytdlp:install': Error: The yt-dlp download is damaged: try again.",
        ),
      ),
    );
    await store.installLatest();
    expect(store.install()).toEqual({
      step: 'error',
      message: 'The yt-dlp download is damaged: try again.',
    });
    expect(store.found()).toEqual(ytDlpInfo);
  });

  it('forgets what the last install said when looking again', async () => {
    desktop.respond('installYtDlp', () =>
      Promise.reject(new Error('Cannot reach GitHub (offline).')),
    );
    const store = await start();
    await store.installLatest();
    expect(store.install()).toEqual({ step: 'error', message: 'Cannot reach GitHub (offline).' });
    await store.findAgain();
    expect(store.install()).toEqual({ step: 'idle' });
  });
});
