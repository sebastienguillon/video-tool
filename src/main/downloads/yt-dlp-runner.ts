import { createLogger } from '@shared/log';
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../media/exec';
import { errorCode, removeFile, removeFileSync } from '../media/output-files';
import { CanceledError, stopProcess } from '../media/runner';

const log = createLogger('yt-dlp-runner');

/** Starts the lines Video Tool asks yt-dlp to print; nothing else yt-dlp prints starts so. */
const PREFIX = '[video-tool] ';
/** What yt-dlp adds to the name of a file it is downloading, until it is complete. */
const PART = '.part';

/** Lines of stderr kept for the error message. */
const STDERR_LINES = 50;
const MAX_MESSAGE = 300;
/** After a polite SIGTERM (macOS, Linux), or taskkill (Windows), how long before SIGKILL. */
const KILL_DELAY_MS = 3000;

/** What yt-dlp says while it runs, read from the lines `machineArgs` asks it to print. */
export type YtDlpEvent =
  /** A video is about to be downloaded: the only one, or the next of a playlist. */
  | {
      readonly type: 'info';
      readonly title: string | null;
      /** For a playlist: which of its videos this is (1-based), of how many. */
      readonly index: number | null;
      readonly count: number | null;
    }
  /** A file is being downloaded (`status` `downloading`), or was (`finished`). */
  | {
      readonly type: 'progress';
      readonly status: string;
      readonly downloadedBytes: number | null;
      /** The size, or yt-dlp's estimate of it; `null` when it has neither. */
      readonly totalBytes: number | null;
      /** Bytes per second. */
      readonly speed: number | null;
      readonly etaSec: number | null;
      /** Where it is written until complete: `<file>.part`, usually. */
      readonly tmpFile: string | null;
      readonly file: string | null;
    }
  /** Merging, converting, embedding… (`status` `started`, `processing` or `finished`). */
  | {
      readonly type: 'processing';
      readonly postprocessor: string | null;
      readonly status: string;
      /** The file it works on: the format downloaded, or the video merged from its formats. */
      readonly file: string | null;
    }
  /** A video is saved, at its final place: this is its path. */
  | { readonly type: 'file'; readonly path: string }
  /** The subtitles of the video just saved (embedded ones too, whose files yt-dlp has deleted). */
  | { readonly type: 'subtitles'; readonly paths: readonly string[] };

export interface YtDlpRunOptions {
  readonly signal: AbortSignal;
  readonly onEvent: (event: YtDlpEvent) => void;
  /**
   * Given a function that kills yt-dlp at once, with what it started, and deletes its partial
   * files, blocking until done, while it runs; then `null`. For when the app is about to exit
   * without waiting (see `DownloadQueue.abortNow`). Like `RunOptions.onKillNow` in media/runner.ts.
   */
  readonly onKillNow?: (killNow: (() => void) | null) => void;
  /** Extra environment variables, over `process.env` and the UTF-8 ones. */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Its working folder, which should be one only Video Tool writes to: yt-dlp reads a `yt-dlp.conf`
   * it finds there, whose options (`--exec` among them) would apply to every download.
   */
  readonly cwd?: string;
}

export interface YtDlpRunResult {
  /** What was saved, one per video, in order. */
  readonly files: readonly string[];
}

/** yt-dlp failed; `message` is short enough to show; `files` were saved before. */
export class YtDlpError extends Error {
  readonly files: readonly string[];

  constructor(message: string, files: readonly string[]) {
    super(message);
    this.name = 'YtDlpError';
    this.files = files;
  }
}

/**
 * The options that make yt-dlp's output machine-readable, which the user never sees: one line per
 * event on stdout or stderr, starting with a prefix of its own and ending with JSON (see
 * `YtDlpOutputParser`), with `--ffmpeg-location` when `ffmpegDir` is set: the ffmpeg Video Tool
 * found, rather than whichever yt-dlp would find.
 */
export function machineArgs(ffmpegDir: string | null): string[] {
  return [
    // `--print` implies `--quiet`, and `--simulate` unless it prints after the download: the
    // download must happen whatever is printed, and its progress be printed in quiet mode too. A
    // pipe gets no colours.
    ...['--quiet', '--no-simulate', '--progress', '--newline'],
    // The progress dictionaries, without the video's: always valid JSON, unknowns left out.
    ...['--progress-template', `download:${PREFIX}progress %(progress)j`],
    // With the file each step works on, to know what it writes (`null` when yt-dlp has none).
    ...[
      '--progress-template',
      `postprocess:${PREFIX}postprocess {"progress":%(progress)j,"file":%(info.filepath|null)j}`,
    ],
    ...['--print', `before_dl:${PREFIX}info %(.{id,title,playlist_index,n_entries})j`],
    // The video saved, with exactly what belongs to it: its subtitles' names are only the site's
    // to choose. One line, so that yt-dlp cannot be stopped between the two.
    ...[
      '--print',
      `after_move:${PREFIX}file {"path":%(filepath)j,"subtitles":%(requested_subtitles.:.filepath|[])j}`,
    ],
    // Files already there are left as they are: subtitles saved with an earlier download are
    // reused rather than written again, which a download that does not finish would then delete.
    // Videos are never written over anyway.
    '--no-overwrites',
    ...(ffmpegDir === null ? [] : ['--ffmpeg-location', ffmpegDir]),
  ];
}

/**
 * Runs yt-dlp with `args` as given (machine arguments, download arguments and the link, assembled
 * by the caller), never through a shell. Resolves once the process has exited and closed its
 * files, with what it saved. Rejects with a `CanceledError` when aborted, or a `YtDlpError` when it
 * fails; either way, what it was writing is deleted first (see `PartialFiles`).
 */
export function runYtDlp(
  file: string,
  args: readonly string[],
  options: YtDlpRunOptions,
): Promise<YtDlpRunResult> {
  const { signal } = options;
  if (signal.aborted) {
    return Promise.reject(new CanceledError());
  }
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // Elsewhere than on Windows, its own process group, which takes ffmpeg along when stopped.
      detached: process.platform !== 'win32',
      // Titles and paths of any script come through intact, rather than in the Windows code page.
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...options.env },
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    });
    const partials = new PartialFiles();
    const saved = new Set<string>();
    const stderrLines: string[] = [];
    let spawnError: Error | null = null;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const handle = (events: readonly YtDlpEvent[]): void => {
      for (const event of events) {
        if (event.type === 'progress') {
          partials.add(event.tmpFile, event.file);
        } else if (event.type === 'processing' && event.status === 'started') {
          partials.processing(event.file);
        } else if (event.type === 'file') {
          saved.add(event.path);
          partials.saved(event.path);
        } else if (event.type === 'subtitles') {
          for (const subtitles of event.paths) {
            partials.keep(subtitles);
          }
        }
        options.onEvent(event);
      }
    };
    const stdout = new YtDlpOutputParser();
    // yt-dlp prints the postprocessing progress on stderr, as anything else it shows in quiet mode.
    const stderr = new YtDlpOutputParser((line) => {
      stderrLines.push(line);
      if (stderrLines.length > STDERR_LINES) {
        stderrLines.shift();
      }
    });

    if (child.pid !== undefined) {
      options.onKillNow?.(() => {
        stop(child, true);
        partials.removeSync();
      });
    }
    const abort = (): void => {
      stop(child, false);
      killTimer = setTimeout(() => {
        signalGroup(child, 'SIGKILL');
      }, KILL_DELAY_MS);
    };
    signal.addEventListener('abort', abort, { once: true });
    const settle = (error: Error | null): void => {
      clearTimeout(killTimer);
      signal.removeEventListener('abort', abort);
      options.onKillNow?.(null);
      if (error === null) {
        resolve({ files: [...saved] });
      } else {
        reject(error);
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      handle(stdout.push(chunk));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      handle(stderr.push(chunk));
    });
    child.on('error', (error) => {
      spawnError = error;
      if (child.pid === undefined) {
        // Never started: no 'close' to wait for, nothing written.
        settle(new YtDlpError(`Cannot run yt-dlp: ${error.message}`, []));
      }
    });
    // 'close' comes after 'exit', once the pipes are closed too: yt-dlp and what it started are gone.
    child.on('close', (code, exitSignal) => {
      if (child.pid === undefined) {
        return;
      }
      handle(stdout.end());
      handle(stderr.end());
      let error: Error;
      if (signal.aborted) {
        error = new CanceledError();
      } else if (spawnError !== null) {
        error = new YtDlpError(`yt-dlp failed: ${spawnError.message}`, [...saved]);
      } else if (code === 0) {
        settle(null);
        return;
      } else {
        const ended = exitSignal === null ? `code ${String(code)}` : `signal ${exitSignal}`;
        error = new YtDlpError(
          ytDlpErrorSummary(stderrLines.join('\n')) ?? `yt-dlp stopped unexpectedly (${ended}).`,
          [...saved],
        );
      }
      // yt-dlp is gone: nothing may stop it any more (its process id may already be another
      // program's), and an app about to exit only has its files left to delete.
      clearTimeout(killTimer);
      signal.removeEventListener('abort', abort);
      options.onKillNow?.(() => {
        partials.removeSync();
      });
      void partials.remove().finally(() => {
        settle(error);
      });
    });
  });
}

/**
 * Stops yt-dlp with what it started: ffmpeg, and on Windows the program inside it (the release
 * executable is a launcher, which unpacks Python and runs yt-dlp as its child). On Windows,
 * `stopProcess` ends the whole tree; elsewhere, its process group gets SIGTERM, to stop cleanly, or
 * SIGKILL when the app is about to exit.
 */
function stop(child: ChildProcess, now: boolean): void {
  if (process.platform === 'win32') {
    stopProcess(child, { now });
  } else {
    signalGroup(child, now ? 'SIGKILL' : 'SIGTERM');
  }
}

/** Signals yt-dlp's process group (macOS, Linux: it leads one), or yt-dlp alone when it cannot. */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform !== 'win32' && child.pid !== undefined) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // The group is gone already, or out of reach: the process itself, then.
    }
  }
  child.kill(signal);
}

/**
 * What yt-dlp was writing, to delete when it does not finish:
 * - each `<file>.part` it reported, the `<file>.ytdl` where it notes how far a download in
 *   fragments got, and the fragments themselves, `<file>.part-Frag<N>` (with `.part` while one is
 *   written);
 * - the files it completed from those `.part` files for a video it did not save: a format waiting
 *   to be merged with another, the format a conversion was reading, its subtitles;
 * - what its postprocessors wrote for such a video: the files named like it that appeared once its
 *   processing started (a merge's `<name>.temp.mp4`, a conversion's `<name>.mp3`), which a later run
 *   would otherwise take for a finished video. When the processing worked on a file that was there
 *   before (an earlier download, converted again) and replaced it, its result is the only copy left:
 *   only the `<name>.temp.<ext>` files go.
 *
 * What a video it saved is made of is kept, as yt-dlp names it (the video, its subtitles), and so is
 * anything that was there before: a finished file it never reported writing may be the user's.
 */
class PartialFiles {
  private readonly parts = new Set<string>();
  /**
   * The videos being processed, by their path without the extension, with the names of their files
   * in their folder (see `fileOf`) when their processing started, and the file it started on when
   * that one was there before the run (it never came from a `.part`).
   */
  private readonly processed = new Map<
    string,
    { readonly before: ReadonlySet<string>; readonly earlier: string | null }
  >();
  /** The saved videos, by their path without the extension: their processing is over. */
  private readonly savedStems = new Set<string>();
  /** The files of the saved videos, exactly as yt-dlp reported them: they stay. */
  private readonly kept = new Set<string>();

  /**
   * Notes a `tmpfilename` yt-dlp reported, and the `filename` it becomes. One without `.part` is the
   * file itself: kept, as yt-dlp may not have written it.
   */
  add(tmpFile: string | null, file: string | null): void {
    if (tmpFile?.endsWith(PART) === true) {
      const part = path.resolve(tmpFile);
      // A `filename` other than the `.part` without it is not what this `.part` becomes.
      if (file === null || path.resolve(file) === part.slice(0, -PART.length)) {
        this.parts.add(part);
      }
    }
  }

  /**
   * A postprocessor starts on `file`. What its folder holds under the video's name is noted now, at
   * once: the files that appear next are what the processing writes.
   */
  processing(file: string | null): void {
    if (file === null) {
      return;
    }
    const source = path.resolve(file);
    const stem = stemOf(source);
    if (this.processed.has(stem) || this.savedStems.has(stem)) {
      return;
    }
    const before = new Set(namesOf(stem, listSync(path.dirname(stem))));
    const earlier = before.has(path.basename(source)) && !this.parts.has(`${source}${PART}`);
    this.processed.set(stem, { before, earlier: earlier ? source : null });
  }

  /** A video is saved, at `file`: it stays, and what its processing wrote is its own. */
  saved(file: string): void {
    const resolved = path.resolve(file);
    const stem = stemOf(resolved);
    this.kept.add(resolved);
    this.savedStems.add(stem);
    this.processed.delete(stem);
  }

  /** A file saved with a video, its subtitles: it stays. */
  keep(file: string): void {
    this.kept.add(path.resolve(file));
  }

  /** Deletes them; failures are logged. */
  async remove(): Promise<void> {
    const folders = new Map<string, Promise<readonly string[]>>();
    const list = (dir: string): Promise<readonly string[]> => {
      let names = folders.get(dir);
      if (names === undefined) {
        names = readdir(dir).catch((error: unknown) => {
          logListingError(dir, error);
          return [];
        });
        folders.set(dir, names);
      }
      return names;
    };
    const files = await Promise.all([
      ...[...this.parts].map(async (part) => this.partialsOf(part, await list(path.dirname(part)))),
      ...[...this.processed].map(async ([stem, record]) =>
        this.writtenSince(stem, record, await list(path.dirname(stem))),
      ),
    ]);
    await Promise.all(
      [...new Set(files.flat())].map((file) =>
        removeFile(file).catch((error: unknown) => {
          log.warn(`Cannot delete ${file}:`, errorMessage(error));
        }),
      ),
    );
  }

  /** `remove`, blocking: for when the app is about to exit. */
  removeSync(): void {
    const files = [
      ...[...this.parts].map((part) => this.partialsOf(part, listSync(path.dirname(part)))),
      ...[...this.processed].map(([stem, record]) =>
        this.writtenSince(stem, record, listSync(path.dirname(stem))),
      ),
    ];
    for (const file of new Set(files.flat())) {
      try {
        removeFileSync(file);
      } catch (error) {
        log.warn(`Cannot delete ${file}:`, errorMessage(error));
      }
    }
  }

  /**
   * A `.part` file, the file it became unless it belongs to a saved video, its `.ytdl` file, and its
   * fragments among `names`, the files of its folder.
   */
  private partialsOf(part: string, names: readonly string[]): string[] {
    return partialFilesOf(part, names, this.isKept(part.slice(0, -PART.length)));
  }

  /**
   * The files of the video `stem` that are in its folder now (`names`) and were not `before`, but
   * none of a saved video: another video's name may start like this one's (`Lesson 1.1` for
   * `Lesson 1`), which names alone cannot tell apart. When the processing replaced a file that was
   * there before the run, only its temporary files: its result is the only copy left.
   */
  private writtenSince(
    stem: string,
    { before, earlier }: { readonly before: ReadonlySet<string>; readonly earlier: string | null },
    names: readonly string[],
  ): string[] {
    const dir = path.dirname(stem);
    const replaced = earlier !== null && !existsSync(earlier);
    return namesOf(stem, names)
      .filter((name) => !before.has(name))
      .map((name) => path.join(dir, name))
      .filter((file) => !this.isKept(file) && (!replaced || stemOf(file) === `${stem}.temp`));
  }

  /** Whether `file` is one of a saved video's files. */
  private isKept(file: string): boolean {
    return this.kept.has(path.resolve(file));
  }
}

/** A path without its extension: `…/clip.f137.mp4` gives `…/clip.f137`, `…/clip.mp4` `…/clip`. */
function stemOf(file: string): string {
  const extension = path.extname(file);
  return extension === '' ? file : file.slice(0, -extension.length);
}

/**
 * Whether `file` is one of the files yt-dlp names after the video `stem` (both paths without the
 * file's own extension for `stem`): `<stem>.<ext>`, or `<stem>.<tag>.<ext>` with a tag of letters,
 * digits, `-` and `_` (`f137`, `en-US`, `temp`). Not `Ep. 2.mp4` for `Ep`, nor `clip (trimmed).mp4`
 * for `clip`, which are other files. Names alone cannot tell `Lesson 1.1.mp4` (a video) from a
 * format of `Lesson 1` tagged `1`: it counts as both.
 */
function fileOf(stem: string, file: string): boolean {
  if (path.dirname(file) !== path.dirname(stem)) {
    return false;
  }
  const once = stemOf(file);
  if (once === stem) {
    return true;
  }
  return stemOf(once) === stem && /^[\w-]+$/.test(once.slice(stem.length + 1));
}

/** Among `names`, the files of the folder of `stem` that are the video's (see `fileOf`). */
function namesOf(stem: string, names: readonly string[]): string[] {
  const dir = path.dirname(stem);
  return names.filter((name) => fileOf(stem, path.join(dir, name)));
}

/** The names in `dir`; none when it cannot be listed (logged, unless it is gone). */
function listSync(dir: string): readonly string[] {
  try {
    return readdirSync(dir);
  } catch (error) {
    logListingError(dir, error);
    return [];
  }
}

/**
 * A `.part` file, the file it became unless `keep`, its `.ytdl` file, and its fragments among
 * `names`, the files of its folder.
 */
function partialFilesOf(part: string, names: readonly string[], keep: boolean): string[] {
  const dir = path.dirname(part);
  const fragment = `${path.basename(part)}-Frag`;
  const completed = part.slice(0, -PART.length);
  return [
    part,
    ...(keep ? [] : [completed]),
    `${completed}.ytdl`,
    ...names
      .filter(
        (name) => name.startsWith(fragment) && /^\d+(?:\.part)?$/.test(name.slice(fragment.length)),
      )
      .map((name) => path.join(dir, name)),
  ];
}

function logListingError(dir: string, error: unknown): void {
  // A folder that is gone holds nothing to delete.
  if (errorCode(error) !== 'ENOENT') {
    log.warn(`Cannot list ${dir}:`, errorMessage(error));
  }
}

/**
 * How yt-dlp says why it failed, most recent last: its errors (`ERROR: …`), an option it cannot
 * take (`yt-dlp: error: …`, from its argument parser), or an error it raised while starting (the
 * last line of a Python traceback, `yt_dlp.utils.YoutubeDLError: …`).
 */
const FAILURES = [
  /^ERROR: (.+)$/,
  /^yt-dlp(?:\.exe)?: error: (.+)$/,
  /^yt_dlp(?:\.\w+)*\.\w*Error: (.+)$/,
];

/**
 * A short message from what yt-dlp wrote to stderr: why it failed, as it last said it, without its
 * `ERROR: ` prefix. Warnings and the rest are left out. `null` when it said nothing of the kind.
 */
export function ytDlpErrorSummary(stderr: string): string | null {
  // A carriage return alone rewrites its line on a terminal: yt-dlp starts some errors with one
  // (`ERROR: \r[download] Got error: … Giving up after 10 retries`).
  const lines = stderr.replace(/\r(?!\n)/g, '').split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]?.trim() ?? '';
    for (const pattern of FAILURES) {
      const message = pattern.exec(line)?.[1]?.trim();
      if (message !== undefined && message !== '') {
        return message.length > MAX_MESSAGE
          ? `${message.slice(0, MAX_MESSAGE - 1).trimEnd()}…`
          : message;
      }
    }
  }
  return null;
}

/**
 * Reads yt-dlp's output, split anywhere between chunks, CRLF or LF: the lines that start with the
 * prefix of `machineArgs` become events; garbled ones are dropped. Others are passed to
 * `onOtherLine`, when given (stderr's errors and warnings), and ignored otherwise.
 */
export class YtDlpOutputParser {
  private readonly onOtherLine: ((line: string) => void) | null;
  private pending = '';

  constructor(onOtherLine?: (line: string) => void) {
    this.onOtherLine = onOtherLine ?? null;
  }

  /** Feeds a chunk of output; returns the events of the lines it completed. */
  push(chunk: string): YtDlpEvent[] {
    const lines = (this.pending + chunk).split(/\r?\n/);
    this.pending = lines.pop() ?? '';
    return this.read(lines);
  }

  /** The output ended: reads its last line, should it lack a line break. */
  end(): YtDlpEvent[] {
    const last = this.pending.replace(/\r$/, '');
    this.pending = '';
    return last === '' ? [] : this.read([last]);
  }

  private read(lines: readonly string[]): YtDlpEvent[] {
    const events: YtDlpEvent[] = [];
    for (const line of lines) {
      if (!line.startsWith(PREFIX)) {
        if (line.trim() !== '') {
          this.onOtherLine?.(line);
        }
        continue;
      }
      events.push(...parseLine(line.slice(PREFIX.length)));
    }
    return events;
  }
}

/** `<kind> <JSON>`, as `machineArgs` asks for it: its events, none when it is not one. */
function parseLine(body: string): YtDlpEvent[] {
  const space = body.indexOf(' ');
  if (space === -1) {
    return [];
  }
  let value: unknown;
  try {
    value = JSON.parse(body.slice(space + 1));
  } catch {
    return [];
  }
  const kind = body.slice(0, space);
  switch (kind) {
    case 'file': {
      // `{"path": …, "subtitles": […]}`, or the path alone.
      const fields = objectOf(value);
      const saved = fields === null ? value : fields['path'];
      if (typeof saved !== 'string' || saved === '') {
        return [];
      }
      const subtitles = paths(fields?.['subtitles']);
      return [
        { type: 'file', path: saved },
        ...(subtitles.length === 0 ? [] : [{ type: 'subtitles', paths: subtitles } as const]),
      ];
    }
    case 'subtitles':
      return Array.isArray(value) ? [{ type: 'subtitles', paths: paths(value) }] : [];
    default: {
      const event = parseFields(kind, value);
      return event === null ? [] : [event];
    }
  }
}

/** The paths in a JSON list; none when it is not one. */
function paths(value: unknown): string[] {
  return Array.isArray(value)
    ? (value as unknown[]).filter(
        (entry): entry is string => typeof entry === 'string' && entry !== '',
      )
    : [];
}

/** The events whose JSON is an object of fields; `null` when it is not one. */
function parseFields(kind: string, value: unknown): YtDlpEvent | null {
  const fields = objectOf(value);
  if (fields === null) {
    return null;
  }
  const status = text(fields['status']);
  switch (kind) {
    case 'info':
      return {
        type: 'info',
        title: text(fields['title']),
        index: position(fields['playlist_index']),
        count: position(fields['n_entries']),
      };
    case 'progress':
      return status === null
        ? null
        : {
            type: 'progress',
            status,
            downloadedBytes: amount(fields['downloaded_bytes']),
            totalBytes: amount(fields['total_bytes']) ?? amount(fields['total_bytes_estimate']),
            speed: amount(fields['speed']),
            etaSec: amount(fields['eta']),
            tmpFile: text(fields['tmpfilename']),
            file: text(fields['filename']),
          };
    case 'postprocess': {
      // `{"progress": {…}, "file": …}`, as `machineArgs` asks for it, or the progress alone.
      const progress = objectOf(fields['progress']) ?? fields;
      const step = text(progress['status']);
      return step === null
        ? null
        : {
            type: 'processing',
            postprocessor: text(progress['postprocessor']),
            status: step,
            file: text(fields['file']),
          };
    }
    default:
      return null;
  }
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** A size, a speed or a duration. */
function amount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** A 1-based index, or a count. */
function position(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}
