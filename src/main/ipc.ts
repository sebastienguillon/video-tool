import type { ClearScope, DesktopBridge, ItemFile, SettingsPatch } from '@shared/desktop-api';
import { IpcChannel } from '@shared/desktop-api';
import { downloadOptionsIssue, normalizeUrl } from '@shared/download';
import type {
  AddResult,
  AudioTrack,
  DownloadItem,
  DownloadOptions,
  Environment,
  InstallProgress,
  LayoutSettings,
  OutputSettings,
  QueueItem,
  Recipe,
  Settings,
  ToolId,
  Trim,
  YtDlpRelease,
} from '@shared/model';
import { AUDIO_EXTENSIONS, MIN_FFMPEG_VERSION, VIDEO_EXTENSIONS } from '@shared/model';
import { recipeIssue } from '@shared/recipe';
import type { FileFilter, IpcMainInvokeEvent, OpenDialogOptions } from 'electron';
import { app, BrowserWindow, clipboard, dialog, ipcMain, net, shell } from 'electron';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AudioLibrary } from './audio-library';
import type { DownloadQueue } from './downloads/download-queue';
import type { YtDlpLocator, YtDlpWorkspace } from './downloads/yt-dlp';
import type { Fetch, LatestRelease } from './downloads/yt-dlp-release';
import { installYtDlp, latestYtDlpRelease } from './downloads/yt-dlp-release';
import { latestFfmpegRelease } from './media/ffmpeg-release';
import type { MediaTools } from './media/media-tools';
import { isSupported } from './media/media-tools';
import type { Queue } from './queue';
import type { SettingsStore } from './settings-store';
import {
  isAudioFormat,
  isAudioMode,
  isCookiesBrowser,
  isCutPrecision,
  isDownloadQuality,
  isImpersonateTarget,
  isOutputLocation,
  isRecord,
  isSubtitleMode,
  isToolId,
  isTrimUnit,
  isVideoContainer,
} from './settings-store';
import { expandPaths, extensionOf } from './video-files';
import { originOf } from './window';

/** Bridge methods the main process answers: all but `platform`, `pathForFile` and subscriptions. */
type InvokeMethod = keyof DesktopBridge & keyof typeof IpcChannel;
type Result<K extends InvokeMethod> = Awaited<ReturnType<DesktopBridge[K]>>;

/** More paths or ids than any drop or selection makes: a renderer bug, not a request. */
const MAX_LIST_LENGTH = 100_000;
const MAX_ID_LENGTH = 256;
/** Far more than a suffix keeps (see `trackSuffix`), but not a whole file's worth. */
const MAX_SUFFIX_LENGTH = 10_000;
/**
 * Far more than the settings keep of a file name template or of subtitle languages (see
 * `sanitizeDownload`), but not a whole file's worth.
 */
const MAX_OPTION_LENGTH = 10_000;
/** The window copies commands and links: far shorter than this. */
const MAX_COPY_LENGTH = 100_000;

const INVALID_URL = 'Enter a link that starts with http:// or https://.';
const YT_DLP_MISSING =
  'yt-dlp was not found: download it in Settings, or install it, then look again.';
const YT_DLP_INSTALLING = 'yt-dlp is being updated: try again once it is done.';

const ALL_FILES: FileFilter = { name: 'All files', extensions: ['*'] };

/** Extensions of the downloads that open in their default app; the others show in their folder. */
const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  'weba',
]);

export interface IpcServices {
  readonly queue: Queue;
  readonly downloads: DownloadQueue;
  readonly library: AudioLibrary;
  readonly store: SettingsStore;
  readonly tools: MediaTools | null;
  readonly ytDlp: YtDlpLocator;
  /** Where yt-dlp runs, and with what (see `ytDlpEnvironment`). */
  readonly workspace: YtDlpWorkspace;
  readonly installs: YtDlpInstalls;
  /** Origin of the renderer, as `originOf` gives it: no other page may call the main process. */
  readonly trustedOrigin: string;
  readonly dataDir: string;
  /** The videos the system opened with the app (see `Environment.openedFiles`). */
  readonly openedFiles: Pick<FileOpenings, 'take' | 'seen'>;
}

/**
 * Answers every `DesktopBridge` call. Arguments come from the renderer and are checked before use:
 * wrong types are rejected, with messages meant for developers, as only a bug can send them.
 */
export function registerIpc({
  queue,
  downloads,
  library,
  store,
  tools,
  ytDlp,
  workspace,
  installs,
  trustedOrigin,
  dataDir,
  openedFiles,
}: IpcServices): void {
  const handle = <K extends InvokeMethod>(
    method: K,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Result<K> | Promise<Result<K>>,
  ): void => {
    ipcMain.handle(IpcChannel[method], (event, ...args: unknown[]) => {
      const url = event.senderFrame?.url;
      if (url === undefined || originOf(url) !== trustedOrigin) {
        throw new Error(`Refused ${method} from ${url ?? 'a closed frame'}.`);
      }
      return handler(event, ...args);
    });
  };

  // Where the open dialogs start, remembered for this session only.
  let videoFolder: string | undefined;
  let trackFolder: string | undefined;

  const videosDir = standardFolder('videos');
  // Electron's, which goes through the system's proxy, as a browser would.
  const fetch: Fetch = (url, init) => net.fetch(url, init);

  ipcMain.on(IpcChannel.filesOpenedSeen, (event, count: unknown) => {
    const url = event.senderFrame?.url;
    if (url !== undefined && originOf(url) === trustedOrigin && Number.isSafeInteger(count)) {
      openedFiles.seen(count as number);
    }
  });

  handle('getEnvironment', () =>
    environmentOf(tools, app.getVersion(), dataDir, videosDir, openedFiles.take()),
  );

  handle('listItems', () => queue.list());

  handle('addVideos', (_event, paths) => addVideos(queue, parseStrings(paths, 'paths')));

  handle('chooseVideos', async (event) => {
    const files = await showOpenDialog(event, {
      title: 'Add videos',
      buttonLabel: 'Add',
      defaultPath: videoFolder ?? standardFolder('videos'),
      filters: [{ name: 'Videos', extensions: [...VIDEO_EXTENSIONS] }, ALL_FILES],
      properties: ['openFile', 'multiSelections'],
    });
    if (files === null) {
      return null;
    }
    videoFolder = path.dirname(files[0]);
    return addVideos(queue, files);
  });

  handle('removeItems', (_event, ids) => {
    queue.remove(parseIds(ids));
  });

  handle('clearItems', (_event, scope) => {
    queue.clear(parseClearScope(scope));
  });

  handle('resetItems', (_event, ids) => {
    queue.reset(parseIds(ids));
  });

  handle('startProcessing', async (_event, value) => {
    const recipe = parseRecipe(value);
    // Checked now: the file may have been moved since the list last looked.
    const track =
      recipe.audio === 'replace' && recipe.trackId !== null
        ? await library.check(recipe.trackId)
        : null;
    const { output } = store.settings();
    const issue = toolsIssue(tools) ?? recipeIssue(recipe, track) ?? (await outputIssue(output));
    if (issue !== null) {
      throw new Error(issue);
    }
    return queue.start(
      recipe,
      output,
      track === null ? null : { path: track.path, suffix: track.suffix },
    );
  });

  handle('cancelProcessing', (_event, ids) => {
    queue.cancel(ids === null ? null : parseIds(ids));
  });

  handle('openItem', async (_event, id, file) => {
    const error = await shell.openPath(await itemFilePath(queue, id, file));
    if (error !== '') {
      throw new Error(error);
    }
  });

  handle('revealItem', async (_event, id, file) => {
    shell.showItemInFolder(await itemFilePath(queue, id, file));
  });

  handle('listTracks', () => {
    // Tracks found missing or back are announced through `tracksChanged`.
    void library.refresh();
    return library.list();
  });

  handle('addTracks', (_event, paths) => library.add(parseStrings(paths, 'paths')));

  handle('chooseTracks', async (event) => {
    const files = await showOpenDialog(event, {
      title: 'Add audio files',
      buttonLabel: 'Add',
      defaultPath: trackFolder ?? standardFolder('music'),
      filters: [{ name: 'Audio files', extensions: [...AUDIO_EXTENSIONS] }, ALL_FILES],
      properties: ['openFile', 'multiSelections'],
    });
    if (files === null) {
      return null;
    }
    trackFolder = path.dirname(files[0]);
    return library.add(files);
  });

  handle('removeTrack', (_event, id) => {
    library.remove(parseId(id));
  });

  handle('setTrackSuffix', (_event, id, suffix) =>
    library.setSuffix(parseId(id), parseSuffix(suffix)),
  );

  handle('getSettings', () => store.settings());

  handle('updateSettings', (_event, patch) => store.update(parseSettingsPatch(patch)));

  handle('chooseOutputFolder', async (event) => {
    const folders = await showOpenDialog(event, {
      title: 'Choose where to save the videos',
      buttonLabel: 'Choose',
      defaultPath: store.settings().output.folder ?? standardFolder('videos'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return folders === null ? null : folders[0];
  });

  handle('copyText', (_event, text) => clipboard.writeText(parseText(text)));

  handle('getYtDlp', () => ytDlp.status());

  handle('findYtDlp', () => ytDlp.refresh());

  handle('latestYtDlpRelease', async () =>
    releaseOf(await latestYtDlpRelease(fetch, process.platform, process.arch)),
  );

  handle('latestFfmpegRelease', () => latestFfmpegRelease(fetch));

  handle('installYtDlp', () => {
    // Windows cannot replace a running executable, and a download would switch copies midway.
    if (downloads.busy()) {
      throw new Error('Stop the downloads before updating yt-dlp.');
    }
    return installs.run(async (signal) => {
      await installYtDlp({
        fetch,
        destination: ytDlp.managedPath(),
        platform: process.platform,
        arch: process.arch,
        signal,
        workspace,
        onProgress: (progress) => {
          broadcast(IpcChannel.ytDlpInstallProgress, progress);
        },
      });
      // Downloads stay refused until the search has found the new copy, which they then use.
      return ytDlp.refresh();
    });
  });

  handle('listDownloads', () => downloads.list());

  handle('addDownload', async (_event, urlValue, optionsValue) => {
    if (typeof urlValue !== 'string') {
      throw invalid('url');
    }
    const url = normalizeUrl(urlValue);
    if (url === null) {
      throw new Error(INVALID_URL);
    }
    const options = parseDownloadOptions(optionsValue);
    const issue = downloadOptionsIssue(options);
    if (issue !== null) {
      throw new Error(issue);
    }
    // Asked first: while yt-dlp is being installed, it may well be missing still.
    if (installs.busy()) {
      throw new Error(YT_DLP_INSTALLING);
    }
    // Waits for the search that starts with the app, should the link come before it ends.
    if ((await ytDlp.status()).found === null) {
      throw new Error(YT_DLP_MISSING);
    }
    return downloads.add(url, options, await downloadFolder(options.folder, videosDir));
  });

  handle('cancelDownloads', (_event, ids) => {
    downloads.cancel(ids === null ? null : parseIds(ids));
  });

  handle('retryDownloads', (_event, ids) => {
    const retried = parseIds(ids);
    // A retry runs yt-dlp, as a new download does.
    if (installs.busy()) {
      throw new Error(YT_DLP_INSTALLING);
    }
    downloads.retry(retried);
  });

  handle('removeDownloads', (_event, ids) => {
    downloads.remove(parseIds(ids));
  });

  handle('clearDownloads', (_event, scope) => {
    downloads.clear(parseClearScope(scope));
  });

  handle('openDownload', async (_event, id) => {
    const file = await downloadFilePath(downloads, id);
    // Only what plays: a site, or a file name chosen for it, could make yt-dlp save a program,
    // which opening would run. Anything else is shown in its folder.
    if (!MEDIA_EXTENSIONS.has(extensionOf(file))) {
      shell.showItemInFolder(file);
      return;
    }
    const error = await shell.openPath(file);
    if (error !== '') {
      throw new Error(error);
    }
  });

  handle('revealDownload', async (_event, value) => {
    const id = parseId(value);
    const file = downloads.firstFile(id);
    if (file !== null && (await exists(file))) {
      shell.showItemInFolder(file);
      return;
    }
    // Nothing saved yet, or no longer there: the folder the files go to.
    const folder = downloads.folderOf(id);
    if (folder === null) {
      throw new Error('This download is no longer in the list.');
    }
    if (!(await exists(folder))) {
      throw new Error(`The folder ${folder} cannot be found: it was moved or deleted.`);
    }
    await openFolder(folder);
  });

  handle('chooseDownloadFolder', async (event) => {
    const folders = await showOpenDialog(event, {
      title: 'Choose where to save downloads',
      buttonLabel: 'Choose',
      defaultPath: store.settings().download.folder ?? videosDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    return folders === null ? null : folders[0];
  });

  handle('openDownloadFolder', async () => {
    await openFolder(await downloadFolder(store.settings().download.folder, videosDir));
  });
}

/** What the main process found on this computer, for `getEnvironment`. */
export function environmentOf(
  tools: MediaTools | null,
  appVersion: string,
  dataDir: string,
  videosDir: string,
  openedFiles: boolean,
): Environment {
  return {
    appVersion,
    ffmpeg:
      tools === null
        ? null
        : {
            path: tools.ffmpeg,
            version: tools.version,
            ffprobe: { path: tools.ffprobe, version: tools.ffprobeVersion },
            supported: isSupported(tools),
            bundled: tools.bundled,
          },
    dataDir,
    videosDir,
    openedFiles,
  };
}

/**
 * Why nothing can be processed with this ffmpeg; `null` when it can, or when there is none (the
 * videos are then unsupported, and none is queued). The renderer says so before a run.
 */
export function toolsIssue(tools: MediaTools | null): string | null {
  return tools === null || isSupported(tools)
    ? null
    : `ffmpeg ${MIN_FFMPEG_VERSION} or later is needed; this one is ${tools.version}.`;
}

/**
 * The times the system opened videos with the app, counted, so that the window shows them however
 * it was when they came: open (`filesOpened` tells it), still loading, or closed on macOS. The
 * window says up to which opening it heard of them (`seen`); a page that missed some opens on the
 * treatments (`take`).
 */
export class FileOpenings {
  private opened: number;
  private heard = 0;

  /** `launched`: this launch was asked to open files. */
  constructor(launched: boolean) {
    this.opened = launched ? 1 : 0;
  }

  /** Counts an opening; returns its number, which `filesOpened` carries. */
  open(): number {
    this.opened++;
    return this.opened;
  }

  /** The window heard of the openings up to `count`. */
  seen(count: number): void {
    this.heard = Math.max(this.heard, Math.min(count, this.opened));
  }

  /** Whether some openings were not heard of; the page that asks shows them, and hears of the next. */
  take(): boolean {
    const missed = this.opened > this.heard;
    this.heard = this.opened;
    return missed;
  }
}

/** What the main process sends, by channel, with what each carries. */
type Message =
  | [channel: typeof IpcChannel.itemsChanged, items: readonly QueueItem[]]
  | [channel: typeof IpcChannel.tracksChanged, tracks: readonly AudioTrack[]]
  | [channel: typeof IpcChannel.downloadsChanged, downloads: readonly DownloadItem[]]
  | [channel: typeof IpcChannel.ytDlpInstallProgress, progress: InstallProgress]
  | [channel: typeof IpcChannel.filesOpened, openings: number];

/** Sends a change to every window still open. */
export function broadcast(...[channel, ...payload]: Message): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(channel, ...payload);
    }
  }
}

/**
 * Installs of Video Tool's own copy of yt-dlp, one at a time. Downloads are refused while one
 * runs, and quitting aborts it.
 */
export class YtDlpInstalls {
  private running: {
    readonly controller: AbortController;
    /** Settles once the install has stopped, its temporary file removed, whatever the outcome. */
    readonly settled: Promise<void>;
  } | null = null;

  busy(): boolean {
    return this.running !== null;
  }

  /** Runs `install` with a signal that `abort` aborts; refused while another one runs. */
  run<T>(install: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.running !== null) {
      return Promise.reject(new Error('yt-dlp is already being updated.'));
    }
    const controller = new AbortController();
    const task = Promise.resolve()
      .then(() => install(controller.signal))
      .finally(() => {
        this.running = null;
      });
    this.running = {
      controller,
      settled: task.then(
        () => undefined,
        () => undefined,
      ),
    };
    return task;
  }

  /** Aborts the install in progress, if any; resolves once it has stopped. */
  abort(): Promise<void> {
    if (this.running === null) {
      return Promise.resolve();
    }
    this.running.controller.abort();
    return this.running.settled;
  }
}

/** What the renderer is told of the latest release: its version, and the size of its executable. */
export function releaseOf({ version, asset }: LatestRelease): YtDlpRelease {
  // A size of 0 is GitHub not saying.
  return { version, size: asset === null || asset.size <= 0 ? null : asset.size };
}

/** Adds the videos among `paths`, folders walked; used for drops, dialogs and "Open with". */
export async function addVideos(
  queue: Pick<Queue, 'add'>,
  paths: readonly string[],
): Promise<AddResult> {
  const { files, ignored, truncated } = await expandPaths(paths, {
    extensions: VIDEO_EXTENSIONS,
    folders: true,
  });
  const { added, duplicates } = files.length === 0 ? { added: 0, duplicates: 0 } : queue.add(files);
  return { added, duplicates, ignored, truncated };
}

/** The source or the output of an item, once it is sure to be on disk. */
export async function itemFilePath(
  queue: Pick<Queue, 'sourcePath' | 'outputPath'>,
  idValue: unknown,
  fileValue: unknown,
): Promise<string> {
  const id = parseId(idValue);
  const file = parseItemFile(fileValue);
  const target = file === 'source' ? queue.sourcePath(id) : queue.outputPath(id);
  if (target === null) {
    throw new Error(
      file === 'source'
        ? 'This video is no longer in the list.'
        : 'This video has not been processed yet.',
    );
  }
  if (!(await exists(target))) {
    throw new Error(`${path.basename(target)} cannot be found: it was moved or deleted.`);
  }
  return target;
}

/** The first file a download saved (a playlist's first video), once it is sure to be on disk. */
export async function downloadFilePath(
  downloads: Pick<DownloadQueue, 'firstFile'>,
  idValue: unknown,
): Promise<string> {
  const file = downloads.firstFile(parseId(idValue));
  if (file === null) {
    throw new Error('Nothing was saved yet.');
  }
  if (!(await exists(file))) {
    throw new Error(`${path.basename(file)} cannot be found: it was moved or deleted.`);
  }
  return file;
}

/**
 * Where downloads go: the folder chosen, which must exist, else the user's Videos folder, created
 * when missing (a new account may not have one yet). Rejects with a message meant for the user.
 */
export async function downloadFolder(chosen: string | null, videosDir: string): Promise<string> {
  if (chosen === null) {
    try {
      await mkdir(videosDir, { recursive: true });
    } catch (error) {
      throw new Error(`The folder ${videosDir} cannot be created: choose another one.`, {
        cause: error,
      });
    }
    return videosDir;
  }
  const stats = await stat(chosen).catch(() => null);
  if (stats?.isDirectory() !== true) {
    throw new Error(`The folder ${chosen} cannot be found: choose another one.`);
  }
  return chosen;
}

/** Why videos cannot be saved where the settings say; `null` when they can. */
export async function outputIssue(output: OutputSettings): Promise<string | null> {
  if (output.location === 'beside') {
    return null;
  }
  if (output.folder === null) {
    return 'Choose the folder to save the videos in.';
  }
  const stats = await stat(output.folder).catch(() => null);
  return stats?.isDirectory() === true
    ? null
    : `The output folder ${output.folder} cannot be found: choose another one.`;
}

function invalid(what: string): Error {
  return new Error(`Invalid ${what}.`);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= MAX_ID_LENGTH;
}

function fieldsOf(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) {
    throw invalid(what);
  }
  return value;
}

export function parseStrings(value: unknown, what: string): string[] {
  if (Array.isArray(value) && value.length <= MAX_LIST_LENGTH) {
    const entries = value as unknown[];
    if (entries.every((entry): entry is string => typeof entry === 'string')) {
      return [...entries];
    }
  }
  throw invalid(what);
}

export function parseId(value: unknown): string {
  if (!isId(value)) {
    throw invalid('id');
  }
  return value;
}

export function parseIds(value: unknown): string[] {
  const ids = parseStrings(value, 'ids');
  if (!ids.every(isId)) {
    throw invalid('ids');
  }
  return ids;
}

export function parseSuffix(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_SUFFIX_LENGTH) {
    throw invalid('suffix');
  }
  return value;
}

/** Text to put on the clipboard. */
export function parseText(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_COPY_LENGTH) {
    throw invalid('text');
  }
  return value;
}

export function parseItemFile(value: unknown): ItemFile {
  if (value !== 'source' && value !== 'output') {
    throw invalid('file');
  }
  return value;
}

export function parseClearScope(value: unknown): ClearScope {
  if (value !== 'all' && value !== 'finished') {
    throw invalid('scope');
  }
  return value;
}

/**
 * Checks the shape only: a recipe the user got wrong (a negative length, a fraction of a frame)
 * is for `recipeIssue` to explain, in words meant for them.
 */
export function parseRecipe(value: unknown): Recipe {
  const { audio, trackId, loop, trimStart, trimEnd, precision } = fieldsOf(value, 'recipe');
  if (
    !isAudioMode(audio) ||
    !(trackId === null || isId(trackId)) ||
    typeof loop !== 'boolean' ||
    !isCutPrecision(precision)
  ) {
    throw invalid('recipe');
  }
  return {
    audio,
    trackId,
    loop,
    trimStart: parseTrim(trimStart),
    trimEnd: parseTrim(trimEnd),
    precision,
  };
}

function parseTrim(value: unknown): Trim {
  const { amount, unit } = fieldsOf(value, 'trim');
  if (typeof amount !== 'number' || !isTrimUnit(unit)) {
    throw invalid('trim');
  }
  return { amount, unit };
}

export function parseOutput(value: unknown): OutputSettings {
  const { location, folder } = fieldsOf(value, 'output settings');
  if (
    !isOutputLocation(location) ||
    !(folder === null || (typeof folder === 'string' && path.isAbsolute(folder)))
  ) {
    throw invalid('output settings');
  }
  return { location, folder };
}

export function parseTool(value: unknown): ToolId {
  if (!isToolId(value)) {
    throw invalid('tool');
  }
  return value;
}

/**
 * Checks the shape only: options the user got wrong (an empty file name, subtitles without
 * languages) are for `downloadOptionsIssue` to explain, in words meant for them.
 */
export function parseDownloadOptions(value: unknown): DownloadOptions {
  const {
    folder,
    template,
    impersonate,
    impersonateTarget,
    quality,
    container,
    audioFormat,
    noPlaylist,
    subtitles,
    subtitleLanguages,
    embedMetadata,
    cookiesFrom,
  } = fieldsOf(value, 'download options');
  if (
    !(folder === null || (typeof folder === 'string' && path.isAbsolute(folder))) ||
    typeof template !== 'string' ||
    template.length > MAX_OPTION_LENGTH ||
    typeof impersonate !== 'boolean' ||
    !isImpersonateTarget(impersonateTarget) ||
    !isDownloadQuality(quality) ||
    !isVideoContainer(container) ||
    !isAudioFormat(audioFormat) ||
    typeof noPlaylist !== 'boolean' ||
    !isSubtitleMode(subtitles) ||
    typeof subtitleLanguages !== 'string' ||
    subtitleLanguages.length > MAX_OPTION_LENGTH ||
    typeof embedMetadata !== 'boolean' ||
    !(cookiesFrom === null || isCookiesBrowser(cookiesFrom))
  ) {
    throw invalid('download options');
  }
  return {
    folder,
    template,
    impersonate,
    impersonateTarget,
    quality,
    container,
    audioFormat,
    noPlaylist,
    subtitles,
    subtitleLanguages,
    embedMetadata,
    cookiesFrom,
  };
}

/** The parts of the settings `updateSettings` takes. */
const SETTINGS_KEYS: ReadonlySet<string> = new Set<keyof Settings>([
  'recipe',
  'output',
  'tool',
  'download',
  'layout',
]);

export function parseSettingsPatch(value: unknown): SettingsPatch {
  const patch = fieldsOf(value, 'settings');
  if (Object.keys(patch).some((key) => !SETTINGS_KEYS.has(key))) {
    throw invalid('settings');
  }
  const { recipe, output, tool, download, layout } = patch;
  return {
    ...(recipe === undefined ? {} : { recipe: parseRecipe(recipe) }),
    ...(output === undefined ? {} : { output: parseOutput(output) }),
    ...(tool === undefined ? {} : { tool: parseTool(tool) }),
    ...(download === undefined ? {} : { download: parseDownloadOptions(download) }),
    ...(layout === undefined ? {} : { layout: parseLayout(layout) }),
  };
}

/** The shape only: a width out of bounds is brought back to them when saved. */
export function parseLayout(value: unknown): LayoutSettings {
  const { treatmentsPanelWidth, downloadOptionsOpen } = fieldsOf(value, 'layout');
  if (
    typeof treatmentsPanelWidth !== 'number' ||
    !Number.isFinite(treatmentsPanelWidth) ||
    typeof downloadOptionsOpen !== 'boolean'
  ) {
    throw invalid('layout');
  }
  return { treatmentsPanelWidth, downloadOptionsOpen };
}

/** The files chosen, at least one; `null` when the dialog was canceled. */
async function showOpenDialog(
  event: IpcMainInvokeEvent,
  options: OpenDialogOptions,
): Promise<[string, ...string[]] | null> {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const result = owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options);
  const [first, ...others] = result.filePaths;
  return result.canceled || first === undefined ? null : [first, ...others];
}

/** Opens a folder in the file manager. */
async function openFolder(folder: string): Promise<void> {
  const error = await shell.openPath(folder);
  if (error !== '') {
    throw new Error(error);
  }
}

/** Where a dialog starts the first time: the user's Videos or Music folder, else their home. */
function standardFolder(name: 'videos' | 'music'): string {
  try {
    return app.getPath(name);
  } catch {
    return app.getPath('home');
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
