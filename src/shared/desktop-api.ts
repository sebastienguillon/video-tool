import type {
  AddResult,
  AudioTrack,
  DownloadItem,
  DownloadOptions,
  Environment,
  InstallProgress,
  QueueItem,
  Recipe,
  Settings,
  YtDlpRelease,
  YtDlpStatus,
} from './model';

/** The settings the renderer may change: all but the window's zoom, which the main process keeps. */
export type SettingsPatch = Partial<Omit<Settings, 'zoomLevel'>>;

/** Which file of a video-list item to open or reveal. */
export type ItemFile = 'source' | 'output';

/**
 * Which items `clearItems` and `clearDownloads` remove. `finished`: done, failed, canceled (and
 * unsupported) ones.
 */
export type ClearScope = 'all' | 'finished';

/**
 * API the preload script exposes to the renderer as `window.videoTool`. The main process owns the
 * video list, the audio list and the settings; the renderer shows them and asks for changes.
 */
export interface DesktopBridge {
  readonly platform: string;
  /** Path of a `File` from a drop or a file input; `''` when it is not a local file. */
  readonly pathForFile: (file: File) => string;
  readonly getEnvironment: () => Promise<Environment>;

  // Video list.
  readonly listItems: () => Promise<readonly QueueItem[]>;
  /**
   * Adds videos by path. Folders add the videos they contain, subfolders included. Each new item
   * starts as `probing`, and changes arrive through `onItemsChanged`.
   */
  readonly addVideos: (paths: readonly string[]) => Promise<AddResult>;
  /** Asks for videos in an open dialog, then adds them; `null` if canceled. */
  readonly chooseVideos: () => Promise<AddResult | null>;
  /** Removes items; one being processed is canceled first. */
  readonly removeItems: (ids: readonly string[]) => Promise<void>;
  readonly clearItems: (scope: ClearScope) => Promise<void>;
  /** Puts done, failed or canceled items back to `ready`, to process them again. */
  readonly resetItems: (ids: readonly string[]) => Promise<void>;
  /**
   * Queues every item in a `PROCESSABLE_STATES` state with `recipe`, one video at a time;
   * resolves to how many were queued. An item the recipe cannot apply to ends `failed`, saying why.
   */
  readonly startProcessing: (recipe: Recipe) => Promise<number>;
  /** Cancels the given queued or running items, or all of them (`null`); partial files are deleted. */
  readonly cancelProcessing: (ids: readonly string[] | null) => Promise<void>;
  /** Opens a file with the system's default app. */
  readonly openItem: (id: string, file: ItemFile) => Promise<void>;
  /** Shows a file in Finder / Explorer / the file manager. */
  readonly revealItem: (id: string, file: ItemFile) => Promise<void>;
  /** Called with the whole list after every change (progress included, at most a few times a second). */
  readonly onItemsChanged: (listener: (items: readonly QueueItem[]) => void) => () => void;

  // Audio list, persisted.
  readonly listTracks: () => Promise<readonly AudioTrack[]>;
  /** Adds audio files by path (no folders); new ones are probed for their duration. */
  readonly addTracks: (paths: readonly string[]) => Promise<AddResult>;
  /** Asks for audio files in an open dialog, then adds them; `null` if canceled. */
  readonly chooseTracks: () => Promise<AddResult | null>;
  /** Forgets a track; the file itself is untouched. */
  readonly removeTrack: (id: string) => Promise<void>;
  /**
   * Sets what the names of results say of a track (`AudioTrack.suffix`), cleaned up by
   * `trackSuffix`: what file names cannot hold becomes a space, and nothing left means the file's
   * name. Resolves to the suffix kept; `null` when the track is no longer listed.
   */
  readonly setTrackSuffix: (id: string, suffix: string) => Promise<string | null>;
  readonly onTracksChanged: (listener: (tracks: readonly AudioTrack[]) => void) => () => void;

  // Settings, persisted.
  readonly getSettings: () => Promise<Settings>;
  /** Any setting but `zoomLevel`: the main process keeps the window's zoom. */
  readonly updateSettings: (patch: SettingsPatch) => Promise<Settings>;
  /** Asks for the output folder in a dialog; `null` if canceled. Does not change the settings. */
  readonly chooseOutputFolder: () => Promise<string | null>;
  /**
   * Called when the system opens videos with the running app (Finder's Open With, a drop on the
   * Dock icon, a second launch with files): they were added to the video list.
   */
  readonly onFilesOpened: (listener: () => void) => () => void;
  /** Puts text on the clipboard. */
  readonly copyText: (text: string) => Promise<void>;

  // yt-dlp, which the download tool runs.
  /** yt-dlp as last found; the first call waits for the search that starts with the app. */
  readonly getYtDlp: () => Promise<YtDlpStatus>;
  /** Looks for yt-dlp again: after the user installed or updated it outside the app, say. */
  readonly findYtDlp: () => Promise<YtDlpStatus>;
  /** The latest yt-dlp release that GitHub lists; asks GitHub each time. */
  readonly latestYtDlpRelease: () => Promise<YtDlpRelease>;
  /**
   * Downloads the latest yt-dlp executable for this system into the data folder, checks it against
   * the SHA-256 that GitHub publishes for it, makes it Video Tool's own copy, which is used from
   * then on, and resolves to the new status. Progress arrives through `onYtDlpInstallProgress`.
   * Refused while downloads run, or while another install does.
   */
  readonly installYtDlp: () => Promise<YtDlpStatus>;
  readonly onYtDlpInstallProgress: (listener: (progress: InstallProgress) => void) => () => void;

  // ffmpeg, which the treatments and downloads run: found at launch (`Environment.ffmpeg`).
  /** The newest FFmpeg release that ffmpeg.org lists, e.g. `8.0.1`; asks ffmpeg.org each time. */
  readonly latestFfmpegRelease: () => Promise<string>;

  // Download list, for this session only. One download runs at a time.
  readonly listDownloads: () => Promise<readonly DownloadItem[]>;
  /**
   * Queues a download of `url` with `options` and resolves to its item; changes arrive through
   * `onDownloadsChanged`. Rejects, with a message meant for the user, when the link, the options,
   * the folder or yt-dlp cannot be used.
   */
  readonly addDownload: (url: string, options: DownloadOptions) => Promise<DownloadItem>;
  /** Cancels the given queued or running downloads, or all of them (`null`); partial files go. */
  readonly cancelDownloads: (ids: readonly string[] | null) => Promise<void>;
  /** Queues failed or canceled downloads again, with the link and options they had. */
  readonly retryDownloads: (ids: readonly string[]) => Promise<void>;
  /** Removes downloads from the list, canceling a queued or running one; files are untouched. */
  readonly removeDownloads: (ids: readonly string[]) => Promise<void>;
  readonly clearDownloads: (scope: ClearScope) => Promise<void>;
  /** Opens the file of a download with the system's default app; a playlist's first file. */
  readonly openDownload: (id: string) => Promise<void>;
  /** Shows the file of a download in the file manager; its folder while it has none. */
  readonly revealDownload: (id: string) => Promise<void>;
  /** Called with the whole list after every change (progress included, at most a few times a second). */
  readonly onDownloadsChanged: (listener: (items: readonly DownloadItem[]) => void) => () => void;
  /** Asks for the download folder in a dialog; `null` if canceled. Does not change the settings. */
  readonly chooseDownloadFolder: () => Promise<string | null>;
  /** Opens the folder downloads are saved in, as the settings say, in the file manager. */
  readonly openDownloadFolder: () => Promise<void>;
}

/**
 * macOS only: a wheel event that zooms, which the preload sends on `IpcChannel.wheelZoom`. Chromium
 * zooms on Ctrl + wheel on Windows and Linux, not on macOS, where Cmd + scrolling and pinching the
 * trackpad are its counterparts.
 */
export interface ZoomWheel {
  /** A trackpad pinch, which Chromium sends as Ctrl + wheel; otherwise Cmd + scrolling. */
  readonly pinch: boolean;
  /** `WheelEvent.deltaY`: CSS pixels, so smaller as the page is zoomed in. */
  readonly deltaY: number;
  /** Chromium's `WheelEvent.wheelDeltaY`: 120 per notch of a mouse wheel, also zoomed. */
  readonly wheelDeltaY: number;
}

/**
 * `invoke` channels (renderer → main), `send` channels (main → renderer), and `wheelZoom` and
 * `filesOpenedSeen`, which the preload sends to the main process.
 */
export const IpcChannel = {
  getEnvironment: 'app:environment',
  listItems: 'items:list',
  addVideos: 'items:add',
  chooseVideos: 'items:choose',
  removeItems: 'items:remove',
  clearItems: 'items:clear',
  resetItems: 'items:reset',
  startProcessing: 'items:start',
  cancelProcessing: 'items:cancel',
  openItem: 'items:open',
  revealItem: 'items:reveal',
  itemsChanged: 'items:changed',
  listTracks: 'tracks:list',
  addTracks: 'tracks:add',
  chooseTracks: 'tracks:choose',
  removeTrack: 'tracks:remove',
  setTrackSuffix: 'tracks:set-suffix',
  tracksChanged: 'tracks:changed',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  chooseOutputFolder: 'settings:choose-output-folder',
  wheelZoom: 'window:wheel-zoom',
  filesOpened: 'app:files-opened',
  /** Sent back by the preload: the window heard of the openings `filesOpened` counted. */
  filesOpenedSeen: 'app:files-opened-seen',
  copyText: 'app:copy-text',
  getYtDlp: 'ytdlp:get',
  findYtDlp: 'ytdlp:find',
  latestYtDlpRelease: 'ytdlp:latest-release',
  installYtDlp: 'ytdlp:install',
  ytDlpInstallProgress: 'ytdlp:install-progress',
  latestFfmpegRelease: 'ffmpeg:latest-release',
  listDownloads: 'downloads:list',
  addDownload: 'downloads:add',
  cancelDownloads: 'downloads:cancel',
  retryDownloads: 'downloads:retry',
  removeDownloads: 'downloads:remove',
  clearDownloads: 'downloads:clear',
  openDownload: 'downloads:open',
  revealDownload: 'downloads:reveal',
  downloadsChanged: 'downloads:changed',
  chooseDownloadFolder: 'downloads:choose-folder',
  openDownloadFolder: 'downloads:open-folder',
} as const;

/** `thumb://video/<item id>`: a still from a video of the list (JPEG). */
export const THUMBNAIL_SCHEME = 'thumb';
/** `track://audio/<track id>`: an audio file of the audio list, streamed for previews. */
export const TRACK_SCHEME = 'track';

export function thumbnailUrl(itemId: string): string {
  return `${THUMBNAIL_SCHEME}://video/${encodeURIComponent(itemId)}`;
}

export function trackUrl(trackId: string): string {
  return `${TRACK_SCHEME}://audio/${encodeURIComponent(trackId)}`;
}
