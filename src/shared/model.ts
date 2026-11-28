/** Domain model shared by the main process and the renderer. Plain data only: it crosses IPC. */

/** Extensions (lowercase, no dot) of the videos accepted from a drop, a dialog or a folder. */
export const VIDEO_EXTENSIONS: readonly string[] = [
  'mp4',
  'm4v',
  'mov',
  'qt',
  'mkv',
  'webm',
  'avi',
  'wmv',
  'flv',
  'mpg',
  'mpeg',
  'm2ts',
  'mts',
  'ts',
  '3gp',
  'ogv',
];

/** Extensions (lowercase, no dot) of the audio files accepted in the audio list. */
export const AUDIO_EXTENSIONS: readonly string[] = [
  'mp3',
  'm4a',
  'aac',
  'wav',
  'flac',
  'ogg',
  'oga',
  'opus',
  'aif',
  'aiff',
  'wma',
];

/** What ffprobe tells about a video, as the interface shows it and the recipe checks use it. */
export interface VideoInfo {
  /** Of the video stream, falling back to the container's. */
  readonly durationSec: number;
  /** As displayed, rotation applied. */
  readonly width: number;
  readonly height: number;
  /** Average frames per second; `null` when ffprobe cannot tell (then frame counts are refused). */
  readonly frameRate: number | null;
  /** Frames in the video stream, when the container records it (MP4, MOV); `null` otherwise. */
  readonly frameCount: number | null;
  /** ffprobe codec name of the video stream, e.g. `h264`, `hevc`, `vp9`. */
  readonly videoCodec: string;
  /** ffprobe codec name of the first audio stream; `null` for a silent video. */
  readonly audioCodec: string | null;
  /** File extension, lowercase, without the dot. */
  readonly container: string;
  readonly sizeBytes: number;
}

/** An entry of the persisted audio list, the replacement soundtracks to choose from. */
export interface AudioTrack {
  readonly id: string;
  readonly path: string;
  /** File name, with its extension. */
  readonly name: string;
  /**
   * What the name of a result says when this track replaced its audio: `clip (<suffix>).mp4`. The
   * file name without its extension, unless the user chose another.
   */
  readonly suffix: string;
  /** `null` until probed, or when the file is missing or unreadable. */
  readonly durationSec: number | null;
  readonly status: 'probing' | 'ok' | 'missing' | 'unreadable';
}

export type TrimUnit = 'seconds' | 'frames';

/** A length to remove: fractional seconds, or a whole number of frames. `0` removes nothing. */
export interface Trim {
  readonly amount: number;
  readonly unit: TrimUnit;
}

export type AudioMode = 'keep' | 'remove' | 'replace';

/**
 * `exact` re-encodes the video, so cuts land on the exact frame. `fast` copies it untouched, but a
 * cut at the start moves back to the previous keyframe.
 */
export type CutPrecision = 'exact' | 'fast';

/** The treatments applied to every video of a run, in one ffmpeg pass per video. */
export interface Recipe {
  readonly audio: AudioMode;
  /** The replacement soundtrack (an `AudioTrack.id`), used when `audio` is `replace`. */
  readonly trackId: string | null;
  /** Replacement audio shorter than the video starts over; otherwise silence fills the rest. */
  readonly loop: boolean;
  readonly trimStart: Trim;
  readonly trimEnd: Trim;
  readonly precision: CutPrecision;
}

export const DEFAULT_RECIPE: Recipe = {
  audio: 'remove',
  trackId: null,
  loop: true,
  trimStart: { amount: 0, unit: 'seconds' },
  trimEnd: { amount: 0, unit: 'seconds' },
  precision: 'exact',
};

/** `beside`: next to each source video. `folder`: all in `OutputSettings.folder`. */
export type OutputLocation = 'beside' | 'folder';

export interface OutputSettings {
  readonly location: OutputLocation;
  readonly folder: string | null;
}

/** Persisted in the data folder, restored on launch. */
export interface Settings {
  readonly recipe: Recipe;
  readonly output: OutputSettings;
  /** The tool shown last, shown again at launch. */
  readonly tool: ToolId;
  readonly download: DownloadOptions;
  readonly layout: LayoutSettings;
  /**
   * The window's zoom level, as Electron counts it: 0 is 100%, each level 20% more. The main process
   * keeps it: saved as the window closes, applied as it opens.
   */
  readonly zoomLevel: number;
}

/** The tools of the window, in the order the navigation lists them. */
export type ToolId = 'treatments' | 'download';

export const TOOL_IDS: readonly ToolId[] = ['treatments', 'download'];

/**
 * Browsers yt-dlp can pass for (`--impersonate <target>`), by the names its
 * `--list-impersonate-targets` gives their families. Impersonation needs a yt-dlp built with
 * curl_cffi, as its release executables are.
 */
export type ImpersonateTarget = 'chrome' | 'edge' | 'firefox' | 'safari';

export const IMPERSONATE_TARGETS: readonly ImpersonateTarget[] = [
  'chrome',
  'edge',
  'firefox',
  'safari',
];

/** `best`: the best there is. A height, in lines: the best up to it. `audio`: the audio alone. */
export type DownloadQuality = 'best' | '2160' | '1440' | '1080' | '720' | '480' | 'audio';

export const DOWNLOAD_QUALITIES: readonly DownloadQuality[] = [
  'best',
  '2160',
  '1440',
  '1080',
  '720',
  '480',
  'audio',
];

/** The container of a downloaded video. `auto`: the one yt-dlp merges into (WebM, MP4 or MKV). */
export type VideoContainer = 'auto' | 'mp4' | 'mkv';

export const VIDEO_CONTAINERS: readonly VideoContainer[] = ['auto', 'mp4', 'mkv'];

/** The format of a downloaded audio (quality `audio`). `auto`: its own codec, not converted. */
export type AudioFormat = 'auto' | 'mp3' | 'm4a' | 'opus';

export const AUDIO_FORMATS: readonly AudioFormat[] = ['auto', 'mp3', 'm4a', 'opus'];

/** `embed`: in the video file (MP4, MKV, WebM). `files`: next to it. */
export type SubtitleMode = 'none' | 'embed' | 'files';

export const SUBTITLE_MODES: readonly SubtitleMode[] = ['none', 'embed', 'files'];

/** Browsers yt-dlp reads the cookies of (`--cookies-from-browser`), for videos behind a sign-in. */
export type CookiesBrowser =
  'chrome' | 'edge' | 'firefox' | 'safari' | 'brave' | 'opera' | 'vivaldi' | 'chromium';

export const COOKIES_BROWSERS: readonly CookiesBrowser[] = [
  'chrome',
  'edge',
  'firefox',
  'safari',
  'brave',
  'opera',
  'vivaldi',
  'chromium',
];

/** yt-dlp's own default file name: the title, then the extension. */
export const DEFAULT_OUTPUT_TEMPLATE = '%(title)s.%(ext)s';

/**
 * How the download tool runs yt-dlp. The defaults make the plain command
 * `yt-dlp --impersonate chrome -o "<Videos>/%(title)s.%(ext)s" <URL>`; each other choice adds
 * its options (see `downloadArgs`).
 */
export interface DownloadOptions {
  /** Where files are saved; `null`: the user's Videos folder (`Environment.videosDir`). */
  readonly folder: string | null;
  /** The file name, as a yt-dlp output template, relative to `folder`. */
  readonly template: string;
  /** Passes for a browser (`--impersonate`), which some sites require. */
  readonly impersonate: boolean;
  readonly impersonateTarget: ImpersonateTarget;
  readonly quality: DownloadQuality;
  /** For videos; not used for the audio alone. */
  readonly container: VideoContainer;
  /** For the audio alone (quality `audio`). */
  readonly audioFormat: AudioFormat;
  /** `--no-playlist`: only the video of a link that also names a playlist. */
  readonly noPlaylist: boolean;
  /** Not used for the audio alone. */
  readonly subtitles: SubtitleMode;
  /** yt-dlp's `--sub-langs`: languages, comma-separated, regular expressions allowed (`en.*,fr`). */
  readonly subtitleLanguages: string;
  /** `--embed-metadata`: title, artist, date, description and chapters, in the file. */
  readonly embedMetadata: boolean;
  /** `--cookies-from-browser`; `null`: no cookies are sent. */
  readonly cookiesFrom: CookiesBrowser | null;
}

export const DEFAULT_DOWNLOAD_OPTIONS: DownloadOptions = {
  folder: null,
  template: DEFAULT_OUTPUT_TEMPLATE,
  impersonate: true,
  impersonateTarget: 'chrome',
  quality: 'best',
  container: 'auto',
  audioFormat: 'auto',
  noPlaylist: false,
  subtitles: 'none',
  subtitleLanguages: 'en.*',
  embedMetadata: false,
  cookiesFrom: null,
};

/** How the window is laid out, as the user left it. */
export interface LayoutSettings {
  /** Width of the treatments panel, in CSS pixels; the window may show it narrower. */
  readonly treatmentsPanelWidth: number;
  /** The download options are shown, not folded away under their command. */
  readonly downloadOptionsOpen: boolean;
}

/** The narrowest and widest the treatments panel can be made, in CSS pixels. */
export const TREATMENTS_PANEL_WIDTHS = { min: 280, default: 340, max: 640 } as const;

export const DEFAULT_LAYOUT: LayoutSettings = {
  treatmentsPanelWidth: TREATMENTS_PANEL_WIDTHS.default,
  downloadOptionsOpen: true,
};

export const DEFAULT_SETTINGS: Settings = {
  recipe: DEFAULT_RECIPE,
  output: { location: 'beside', folder: null },
  tool: 'treatments',
  download: DEFAULT_DOWNLOAD_OPTIONS,
  layout: DEFAULT_LAYOUT,
  zoomLevel: 0,
};

/** Where a video of the list stands. Only `running` changes often (progress). */
export type ItemState =
  | { readonly kind: 'probing' }
  /** Probed: can be processed. */
  | { readonly kind: 'ready' }
  /** Not a video ffprobe can read; never processed. */
  | { readonly kind: 'unsupported'; readonly message: string }
  | { readonly kind: 'queued' }
  | {
      readonly kind: 'running';
      /** 0 to 1; `null` until ffmpeg reports. */
      readonly progress: number | null;
      /** Times real time, e.g. `2.5`; `null` until ffmpeg reports. */
      readonly speed: number | null;
    }
  | { readonly kind: 'done'; readonly outputPath: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'canceled' };

export type ItemStateKind = ItemState['kind'];

/** A video of the list. Its source file is only ever read. */
export interface QueueItem {
  readonly id: string;
  readonly path: string;
  /** File name, with its extension. */
  readonly name: string;
  /** The folder that contains it. */
  readonly folder: string;
  /** `null` until probed, or when unsupported. */
  readonly info: VideoInfo | null;
  readonly state: ItemState;
}

/** States a run picks up: `startProcessing` queues these. */
export const PROCESSABLE_STATES: readonly ItemStateKind[] = ['ready', 'failed', 'canceled'];

/**
 * Most files taken from folders by one drop or dialog, all folders together: a drive dropped by
 * mistake adds a long but workable list instead of freezing the app. `AddResult.truncated` says
 * when it was reached.
 */
export const FOLDER_FILE_LIMIT = 5_000;

/** Outcome of adding files to the video list or the audio list. */
export interface AddResult {
  readonly added: number;
  /** Already in the list: not added twice. */
  readonly duplicates: number;
  /** Not of an accepted type (by extension), or not found. */
  readonly ignored: number;
  /** Folders held more files than one drop takes (`FOLDER_FILE_LIMIT`): the rest were left out. */
  readonly truncated: boolean;
}

export interface Environment {
  readonly appVersion: string;
  /** `null` when ffmpeg or ffprobe cannot be found: nothing can be processed. */
  readonly ffmpeg: FfmpegInfo | null;
  /** The data folder, which holds the settings and the audio list. */
  readonly dataDir: string;
  /** The user's Videos folder (Movies on macOS): downloads go there unless another is chosen. */
  readonly videosDir: string;
  /** This launch was asked to open files ("Open with", a drop on the icon): show the treatments. */
  readonly openedFiles: boolean;
}

/** The ffmpeg and ffprobe that Video Tool found when it started, and runs until it quits. */
export interface FfmpegInfo {
  /** Absolute path of ffmpeg. */
  readonly path: string;
  /** As `ffmpeg -version` reports it, e.g. `7.1-full_build-www.gyan.dev`. */
  readonly version: string;
  readonly ffprobe: {
    /** Absolute path of ffprobe. */
    readonly path: string;
    /** As `ffprobe -version` reports it: the same as ffmpeg's when both come from one build. */
    readonly version: string;
  };
  /** `false` when ffmpeg lacks options the treatments need: nothing can be processed either. */
  readonly supported: boolean;
  /**
   * Both shipped with the app, in its resources: they are updated with it, so they are never
   * checked for updates.
   */
  readonly bundled: boolean;
}

/**
 * The oldest ffmpeg Video Tool is tested with, as Ubuntu 22.04 ships it. Older ones are refused
 * only when they lack an option it needs, which ffmpeg 3.3 and older do.
 */
export const MIN_FFMPEG_VERSION = '4.4';

/** What a running download is doing: `processing` is merging, converting or embedding. */
export type DownloadPhase = 'starting' | 'downloading' | 'processing';

/** Where a download of the list stands. Only `running` changes often (progress). */
export type DownloadState =
  | { readonly kind: 'queued' }
  | {
      readonly kind: 'running';
      readonly phase: DownloadPhase;
      /** 0 to 1, of the file being downloaded; `null` when its size is unknown. */
      readonly progress: number | null;
      /** Bytes per second; `null` until yt-dlp reports it. */
      readonly speed: number | null;
      /** Seconds left for the file being downloaded; `null` when unknown. */
      readonly etaSec: number | null;
      /** For a playlist: which of its videos is downloaded (1-based), of how many. */
      readonly entry: { readonly index: number; readonly count: number } | null;
    }
  /** `files`: what was saved, one per video, in order. */
  | { readonly kind: 'done'; readonly files: readonly string[] }
  /** `files`: what was saved before it failed (other videos of a playlist). */
  | { readonly kind: 'failed'; readonly message: string; readonly files: readonly string[] }
  | { readonly kind: 'canceled' };

export type DownloadStateKind = DownloadState['kind'];

/** A download of the list, which only lives as long as the app runs. */
export interface DownloadItem {
  readonly id: string;
  /** The link, as given to yt-dlp. */
  readonly url: string;
  /** The folder its files are saved in. */
  readonly folder: string;
  /** Of the video being downloaded, or last downloaded; `null` until yt-dlp says. */
  readonly title: string | null;
  readonly state: DownloadState;
}

/** yt-dlp, as found on this computer. */
export interface YtDlpInfo {
  /** Absolute path of the executable. */
  readonly path: string;
  /** As `yt-dlp --version` prints it: `2026.11.23`, or `2026.11.24.123456` for a nightly build. */
  readonly version: string;
  /**
   * `managed`: Video Tool's own copy, in the data folder, which it updates. `system`: installed
   * otherwise (winget, Homebrew, pip…), and updated the same way.
   */
  readonly source: 'managed' | 'system';
  /** The browsers it can pass for; none without curl_cffi, or before yt-dlp 2024.03.10. */
  readonly impersonateTargets: readonly ImpersonateTarget[];
}

/**
 * The JavaScript runtime yt-dlp runs YouTube's scripts with: Deno, the one it uses unless told
 * otherwise. Without one, YouTube gives fewer formats, or none.
 */
export interface JsRuntime {
  /** Absolute path of the executable. */
  readonly path: string;
  /** As `deno --version` gives it: `2.6.5`. */
  readonly version: string;
}

export interface YtDlpStatus {
  /** `null`: not found, or it does not run. */
  readonly found: YtDlpInfo | null;
  /** Video Tool can download its own copy for this system and processor. */
  readonly installable: boolean;
  /** Deno, where yt-dlp finds it; `null` when it does not. */
  readonly jsRuntime: JsRuntime | null;
}

/** The latest yt-dlp release, as GitHub lists it. */
export interface YtDlpRelease {
  /** `2026.11.23`. */
  readonly version: string;
  /** Size in bytes of the executable for this system; `null` when none is published for it. */
  readonly size: number | null;
}

/** How far the download of Video Tool's own copy of yt-dlp is. */
export interface InstallProgress {
  readonly receivedBytes: number;
  /** `null` until known. */
  readonly totalBytes: number | null;
}
