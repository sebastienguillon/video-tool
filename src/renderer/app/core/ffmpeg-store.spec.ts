import { TestBed } from '@angular/core/testing';
import type { FfmpegInfo } from '@shared/model';
import { environment, FakeDesktop, ffmpegInfo, latestFfmpeg } from '../testing/fake-desktop';
import { DESKTOP } from './desktop';
import { EnvironmentStore } from './environment-store';
import { FfmpegStore } from './ffmpeg-store';

const build = (version: string, ffprobeVersion = version): FfmpegInfo => ({
  ...ffmpegInfo,
  version,
  ffprobe: { ...ffmpegInfo.ffprobe, version: ffprobeVersion },
});

describe('FfmpegStore', () => {
  let desktop: FakeDesktop;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  /** The store, once the app initializer found `ffmpeg`. */
  const start = async (ffmpeg: FfmpegInfo | null = ffmpegInfo): Promise<FfmpegStore> => {
    desktop.respond('getEnvironment', () => Promise.resolve({ ...environment, ffmpeg }));
    await TestBed.inject(EnvironmentStore).load();
    return TestBed.inject(FfmpegStore);
  };

  it('compares ffmpeg and ffprobe with the latest release, on request only', async () => {
    const store = await start();
    expect(store.updateCheck()).toEqual({ step: 'idle' });
    expect(desktop.callsTo('latestFfmpegRelease')).toEqual([]);

    await store.checkForUpdates();
    expect(store.updateCheck()).toEqual({
      step: 'done',
      latest: latestFfmpeg,
      comparison: 'current',
      tools: [
        { name: 'ffmpeg', version: ffmpegInfo.version },
        { name: 'ffprobe', version: ffmpegInfo.ffprobe.version },
      ],
    });

    desktop.respond('latestFfmpegRelease', () => Promise.resolve('8.1'));
    await store.checkForUpdates();
    expect(store.updateCheck()).toMatchObject({ latest: '8.1', comparison: 'outdated' });
  });

  it('names the tools out of date first, then those it cannot compare', async () => {
    const store = await start(build('7.1', '8.0.1'));
    await store.checkForUpdates();
    expect(store.updateCheck()).toMatchObject({
      comparison: 'outdated',
      tools: [{ name: 'ffmpeg', version: '7.1' }],
    });

    TestBed.resetTestingModule();
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    const git = await start(build('8.0.1', 'N-118385-g0225fe857d-20250127'));
    await git.checkForUpdates();
    expect(git.updateCheck()).toMatchObject({
      comparison: 'unknown',
      tools: [{ name: 'ffprobe', version: 'N-118385-g0225fe857d-20250127' }],
    });
  });

  it('asks nothing for tools shipped with the app, nor without any', async () => {
    const shipped = await start({ ...ffmpegInfo, bundled: true });
    await shipped.checkForUpdates();
    expect(shipped.updateCheck()).toEqual({ step: 'idle' });

    TestBed.resetTestingModule();
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    const missing = await start(null);
    await missing.checkForUpdates();
    expect(missing.updateCheck()).toEqual({ step: 'idle' });
    expect(desktop.callsTo('latestFfmpegRelease')).toEqual([]);
  });

  it('checks once at a time, and says why a check failed', async () => {
    const store = await start();
    const answer = Promise.withResolvers<string>();
    desktop.respond('latestFfmpegRelease', () => answer.promise);

    const checking = store.checkForUpdates();
    expect(store.updateCheck()).toEqual({ step: 'checking' });
    await store.checkForUpdates();
    expect(desktop.callsTo('latestFfmpegRelease')).toHaveLength(1);

    answer.reject(
      new Error(
        "Error invoking remote method 'ffmpeg:latest-release': Error: Cannot reach ffmpeg.org (net::ERR_INTERNET_DISCONNECTED).",
      ),
    );
    await checking;
    expect(store.updateCheck()).toEqual({
      step: 'error',
      message: 'Cannot reach ffmpeg.org (net::ERR_INTERNET_DISCONNECTED).',
    });
  });
});
