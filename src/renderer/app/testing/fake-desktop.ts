import type { ClearScope, DesktopBridge, SettingsPatch } from '@shared/desktop-api';
import type {
  AddResult,
  AudioTrack,
  DownloadItem,
  DownloadOptions,
  Environment,
  FfmpegInfo,
  InstallProgress,
  JsRuntime,
  QueueItem,
  Settings,
  VideoInfo,
  YtDlpInfo,
  YtDlpRelease,
  YtDlpStatus,
} from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { trackSuffix } from '@shared/track-suffix';

/** The bridge's methods. */
type Method = {
  [K in keyof DesktopBridge]: DesktopBridge[K] extends (...args: never[]) => unknown ? K : never;
}[keyof DesktopBridge];

type Listener<T> = (value: T) => void;

export const NOTHING_ADDED: AddResult = { added: 0, duplicates: 0, ignored: 0, truncated: false };

/** ffmpeg and ffprobe as Gyan builds them, unzipped by hand. */
export const ffmpegInfo: FfmpegInfo = {
  path: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
  version: '8.0.1-essentials_build-www.gyan.dev',
  ffprobe: { path: 'C:\\ffmpeg\\bin\\ffprobe.exe', version: '8.0.1-essentials_build-www.gyan.dev' },
  supported: true,
  bundled: false,
};

/** The newest FFmpeg release, as ffmpeg.org lists it: the one `ffmpegInfo` comes from. */
export const latestFfmpeg = '8.0.1';

export const environment: Environment = {
  appVersion: '2026.10.0-alpha.1',
  ffmpeg: ffmpegInfo,
  dataDir: 'C:\\Users\\Sébastien\\AppData\\Roaming\\Video Tool',
  videosDir: 'C:\\Users\\Sébastien\\Videos',
  openedFiles: false,
};

/** yt-dlp as winget installs it, able to pass for every browser. */
export const ytDlpInfo: YtDlpInfo = {
  path: 'C:\\Users\\Sébastien\\AppData\\Local\\Microsoft\\WinGet\\Links\\yt-dlp.exe',
  version: '2026.11.23',
  source: 'system',
  impersonateTargets: ['chrome', 'edge', 'firefox', 'safari'],
};

/** Deno, as winget installs it. */
export const jsRuntime: JsRuntime = {
  path: 'C:\\Users\\Sébastien\\AppData\\Local\\Microsoft\\WinGet\\Links\\deno.exe',
  version: '2.6.5',
};

export const latestRelease: YtDlpRelease = { version: '2026.11.23', size: 23_627_865 };

/** A download of the list, `queued` unless told otherwise. */
export function downloadItem(id: string, overrides: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    folder: environment.videosDir,
    title: null,
    state: { kind: 'queued' },
    ...overrides,
  };
}

export const info: VideoInfo = {
  durationSec: 65.4,
  width: 1920,
  height: 1080,
  frameRate: 29.97,
  frameCount: 1960,
  videoCodec: 'h264',
  audioCodec: 'aac',
  container: 'mp4',
  sizeBytes: 12_340_000,
};

/** A video of the list, `ready` unless told otherwise. */
export function queueItem(id: string, overrides: Partial<QueueItem> = {}): QueueItem {
  const name = `${id}.mp4`;
  return {
    id,
    path: `D:\\Vidéos\\été 日本\\${name}`,
    name,
    folder: 'D:\\Vidéos\\été 日本',
    info,
    state: { kind: 'ready' },
    ...overrides,
  };
}

export function audioTrack(id: string, overrides: Partial<AudioTrack> = {}): AudioTrack {
  const name = `${id}.mp3`;
  return {
    id,
    path: `C:\\Music\\${name}`,
    name,
    suffix: id,
    durationSec: 95,
    status: 'ok',
    ...overrides,
  };
}

/**
 * Stands in for `window.videoTool`: records calls, answers from its fields unless a test scripts
 * an answer with `respond`, and sends list changes on demand like the main process.
 */
export class FakeDesktop implements DesktopBridge {
  platform = 'win32';
  items: readonly QueueItem[] = [];
  tracks: readonly AudioTrack[] = [];
  settings: Settings = DEFAULT_SETTINGS;
  downloads: readonly DownloadItem[] = [];
  ytDlp: YtDlpStatus = { found: ytDlpInfo, installable: true, jsRuntime };
  readonly calls: { readonly method: Method; readonly args: readonly unknown[] }[] = [];
  private readonly responders = new Map<Method, (...args: never[]) => unknown>();
  private readonly itemListeners = new Set<Listener<readonly QueueItem[]>>();
  private readonly trackListeners = new Set<Listener<readonly AudioTrack[]>>();
  private readonly downloadListeners = new Set<Listener<readonly DownloadItem[]>>();
  private readonly installListeners = new Set<Listener<InstallProgress>>();
  private readonly filesOpenedListeners = new Set<() => void>();
  private downloadCount = 0;

  readonly pathForFile = (file: File): string =>
    this.call('pathForFile', [file], () => `D:\\Vidéos\\${file.name}`);
  readonly getEnvironment = (): Promise<Environment> =>
    this.call('getEnvironment', [], () => Promise.resolve(environment));
  readonly listItems = (): Promise<readonly QueueItem[]> =>
    this.call('listItems', [], () => Promise.resolve(this.items));
  readonly addVideos = (paths: readonly string[]): Promise<AddResult> =>
    this.call('addVideos', [paths], () => Promise.resolve(NOTHING_ADDED));
  readonly chooseVideos = (): Promise<AddResult | null> =>
    this.call('chooseVideos', [], () => Promise.resolve(null));
  readonly removeItems = (ids: readonly string[]): Promise<void> =>
    this.call('removeItems', [ids], () => Promise.resolve());
  readonly clearItems = (scope: 'all' | 'finished'): Promise<void> =>
    this.call('clearItems', [scope], () => Promise.resolve());
  readonly resetItems = (ids: readonly string[]): Promise<void> =>
    this.call('resetItems', [ids], () => Promise.resolve());
  readonly startProcessing = (recipe: Settings['recipe']): Promise<number> =>
    this.call('startProcessing', [recipe], () => Promise.resolve(0));
  readonly cancelProcessing = (ids: readonly string[] | null): Promise<void> =>
    this.call('cancelProcessing', [ids], () => Promise.resolve());
  readonly openItem = (id: string, file: 'source' | 'output'): Promise<void> =>
    this.call('openItem', [id, file], () => Promise.resolve());
  readonly revealItem = (id: string, file: 'source' | 'output'): Promise<void> =>
    this.call('revealItem', [id, file], () => Promise.resolve());
  readonly listTracks = (): Promise<readonly AudioTrack[]> =>
    this.call('listTracks', [], () => Promise.resolve(this.tracks));
  readonly addTracks = (paths: readonly string[]): Promise<AddResult> =>
    this.call('addTracks', [paths], () => Promise.resolve(NOTHING_ADDED));
  readonly chooseTracks = (): Promise<AddResult | null> =>
    this.call('chooseTracks', [], () => Promise.resolve(null));
  readonly removeTrack = (id: string): Promise<void> =>
    this.call('removeTrack', [id], () => Promise.resolve());
  /** Keeps the suffix as the main process does. */
  readonly setTrackSuffix = (id: string, suffix: string): Promise<string | null> =>
    this.call('setTrackSuffix', [id, suffix], () => {
      const track = this.tracks.find((candidate) => candidate.id === id);
      if (track === undefined) {
        return Promise.resolve(null);
      }
      const kept = trackSuffix(suffix, track.name);
      this.emitTracks(
        this.tracks.map((candidate) =>
          candidate.id === id ? { ...track, suffix: kept } : candidate,
        ),
      );
      return Promise.resolve(kept);
    });
  readonly getSettings = (): Promise<Settings> =>
    this.call('getSettings', [], () => Promise.resolve(this.settings));
  readonly updateSettings = (patch: SettingsPatch): Promise<Settings> =>
    this.call('updateSettings', [patch], () => {
      this.settings = { ...this.settings, ...patch };
      return Promise.resolve(this.settings);
    });
  readonly chooseOutputFolder = (): Promise<string | null> =>
    this.call('chooseOutputFolder', [], () => Promise.resolve(null));

  readonly onFilesOpened = (listener: () => void): (() => void) => {
    this.filesOpenedListeners.add(listener);
    return () => this.filesOpenedListeners.delete(listener);
  };
  readonly copyText = (value: string): Promise<void> =>
    this.call('copyText', [value], () => Promise.resolve());
  readonly getYtDlp = (): Promise<YtDlpStatus> =>
    this.call('getYtDlp', [], () => Promise.resolve(this.ytDlp));
  readonly findYtDlp = (): Promise<YtDlpStatus> =>
    this.call('findYtDlp', [], () => Promise.resolve(this.ytDlp));
  readonly latestYtDlpRelease = (): Promise<YtDlpRelease> =>
    this.call('latestYtDlpRelease', [], () => Promise.resolve(latestRelease));
  /** Makes Video Tool's own copy the one found, as the main process does. */
  readonly installYtDlp = (): Promise<YtDlpStatus> =>
    this.call('installYtDlp', [], () => {
      this.ytDlp = {
        found: {
          ...ytDlpInfo,
          path: `${environment.dataDir}\\bin\\yt-dlp.exe`,
          version: latestRelease.version,
          source: 'managed',
        },
        installable: true,
        jsRuntime,
      };
      return Promise.resolve(this.ytDlp);
    });
  readonly onYtDlpInstallProgress = (listener: Listener<InstallProgress>): (() => void) => {
    this.installListeners.add(listener);
    return () => this.installListeners.delete(listener);
  };
  readonly latestFfmpegRelease = (): Promise<string> =>
    this.call('latestFfmpegRelease', [], () => Promise.resolve(latestFfmpeg));
  readonly listDownloads = (): Promise<readonly DownloadItem[]> =>
    this.call('listDownloads', [], () => Promise.resolve(this.downloads));
  /** Lists a queued download, as the main process does. */
  readonly addDownload = (url: string, options: DownloadOptions): Promise<DownloadItem> =>
    this.call('addDownload', [url, options], () => {
      this.downloadCount++;
      const item = downloadItem(`download-${this.downloadCount}`, {
        url,
        folder: options.folder ?? environment.videosDir,
      });
      this.emitDownloads([...this.downloads, item]);
      return Promise.resolve(item);
    });
  readonly cancelDownloads = (ids: readonly string[] | null): Promise<void> =>
    this.call('cancelDownloads', [ids], () => Promise.resolve());
  readonly retryDownloads = (ids: readonly string[]): Promise<void> =>
    this.call('retryDownloads', [ids], () => Promise.resolve());
  readonly removeDownloads = (ids: readonly string[]): Promise<void> =>
    this.call('removeDownloads', [ids], () => Promise.resolve());
  readonly clearDownloads = (scope: ClearScope): Promise<void> =>
    this.call('clearDownloads', [scope], () => Promise.resolve());
  readonly openDownload = (id: string): Promise<void> =>
    this.call('openDownload', [id], () => Promise.resolve());
  readonly revealDownload = (id: string): Promise<void> =>
    this.call('revealDownload', [id], () => Promise.resolve());
  readonly onDownloadsChanged = (listener: Listener<readonly DownloadItem[]>): (() => void) => {
    this.downloadListeners.add(listener);
    return () => this.downloadListeners.delete(listener);
  };
  readonly chooseDownloadFolder = (): Promise<string | null> =>
    this.call('chooseDownloadFolder', [], () => Promise.resolve(null));
  readonly openDownloadFolder = (): Promise<void> =>
    this.call('openDownloadFolder', [], () => Promise.resolve());

  readonly onItemsChanged = (listener: Listener<readonly QueueItem[]>): (() => void) => {
    this.itemListeners.add(listener);
    return () => this.itemListeners.delete(listener);
  };

  readonly onTracksChanged = (listener: Listener<readonly AudioTrack[]>): (() => void) => {
    this.trackListeners.add(listener);
    return () => this.trackListeners.delete(listener);
  };

  /** Answers calls to `method` with `responder` from now on. */
  respond<K extends Method>(method: K, responder: DesktopBridge[K]): void {
    this.responders.set(method, responder);
  }

  callsTo(method: Method): readonly (readonly unknown[])[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.args);
  }

  /** As the main process does after every change to the video list. */
  emitItems(items: readonly QueueItem[]): void {
    this.items = items;
    this.itemListeners.forEach((listener) => {
      listener(items);
    });
  }

  emitTracks(tracks: readonly AudioTrack[]): void {
    this.tracks = tracks;
    this.trackListeners.forEach((listener) => {
      listener(tracks);
    });
  }

  /** As the main process does after every change to the download list. */
  emitDownloads(downloads: readonly DownloadItem[]): void {
    this.downloads = downloads;
    this.downloadListeners.forEach((listener) => {
      listener(downloads);
    });
  }

  /** As the main process does while it downloads yt-dlp. */
  emitInstallProgress(progress: InstallProgress): void {
    this.installListeners.forEach((listener) => {
      listener(progress);
    });
  }

  /** As the main process does when the system opened videos with the app. */
  emitFilesOpened(): void {
    this.filesOpenedListeners.forEach((listener) => {
      listener();
    });
  }

  private call<R>(method: Method, args: readonly unknown[], fallback: () => R): R {
    this.calls.push({ method, args });
    const responder = this.responders.get(method) as ((...a: readonly unknown[]) => R) | undefined;
    return responder ? responder(...args) : fallback();
  }
}

/** Lets pending promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

/** Text content, with white space collapsed. */
export function text(element: Element | null | undefined): string {
  return element?.textContent.replace(/\s+/g, ' ').trim() ?? '';
}
