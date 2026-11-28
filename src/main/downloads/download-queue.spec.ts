import { downloadArgs } from '@shared/download';
import type { DownloadItem, DownloadOptions } from '@shared/model';
import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanceledError } from '../media/runner';
import type { DownloadQueueOptions } from './download-queue';
import { DownloadQueue } from './download-queue';
import type { YtDlpEvent, YtDlpRunOptions, YtDlpRunResult } from './yt-dlp-runner';
import { machineArgs, YtDlpError } from './yt-dlp-runner';

const YT_DLP = path.resolve('bin', 'yt-dlp');
const FFMPEG_DIR = path.resolve('ffmpeg', 'bin');
const FOLDER = path.resolve('Videos');
const URLS = ['a', 'b', 'c'].map((id) => `https://example.com/watch?v=${id}`);

interface FakeRun {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: YtDlpRunOptions;
  readonly emit: (event: YtDlpEvent) => void;
  readonly finish: (files: readonly string[]) => void;
  readonly fail: (error: Error) => void;
}

/** Runs that end when the test says, or when aborted. */
function controlRuns() {
  const runs: FakeRun[] = [];
  const run = vi.fn(
    (file: string, args: readonly string[], options: YtDlpRunOptions) =>
      new Promise<YtDlpRunResult>((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(new CanceledError());
        });
        runs.push({
          file,
          args,
          options,
          emit: options.onEvent,
          finish: (files) => {
            resolve({ files });
          },
          fail: reject,
        });
      }),
  );
  return { runs, run };
}

/** A queue whose changes are recorded. */
function createQueue(options: Partial<DownloadQueueOptions> = {}) {
  const changes: (readonly DownloadItem[])[] = [];
  const control = controlRuns();
  const queue = new DownloadQueue({
    ytDlp: () => YT_DLP,
    ffmpegDir: FFMPEG_DIR,
    run: control.run,
    ...options,
    onChange: (items) => {
      changes.push(items);
    },
  });
  return { queue, changes, ...control };
}

const kinds = (items: readonly DownloadItem[]) => items.map((item) => item.state.kind);

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function progress(patch: Partial<Extract<YtDlpEvent, { type: 'progress' }>>): YtDlpEvent {
  return {
    type: 'progress',
    status: 'downloading',
    downloadedBytes: null,
    totalBytes: null,
    speed: null,
    etaSec: null,
    tmpFile: null,
    file: null,
    ...patch,
  };
}

const RUNNING = {
  kind: 'running',
  phase: 'starting',
  progress: null,
  speed: null,
  etaSec: null,
  entry: null,
} as const;

describe('DownloadQueue', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('downloads one link at a time, in the order added, with the options each was added with', async () => {
    const { queue, changes, runs } = createQueue();
    const mp4: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, container: 'mp4' };
    const items = [
      queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER),
      queue.add(URLS[1]!, mp4, path.join(FOLDER, 'Other')),
      queue.add(URLS[2]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER),
    ];
    expect(items[0]).toMatchObject({ url: URLS[0], folder: FOLDER, title: null, state: RUNNING });
    expect(items[1]).toMatchObject({ url: URLS[1], state: { kind: 'queued' } });
    expect(kinds(queue.list())).toEqual(['running', 'queued', 'queued']);
    expect(queue.busy()).toBe(true);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.file).toBe(YT_DLP);
    expect(runs[0]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[0],
    ]);
    for (const index of [0, 1, 2]) {
      runs[index]?.finish([path.join(FOLDER, `${String(index)}.mp4`)]);
      await settle();
    }
    expect(runs[1]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(mp4, path.join(FOLDER, 'Other'), path.sep),
      URLS[1],
    ]);
    expect(queue.list().map((item) => item.state)).toEqual(
      [0, 1, 2].map((index) => ({
        kind: 'done',
        files: [path.join(FOLDER, `${String(index)}.mp4`)],
      })),
    );
    expect(
      changes.every((list) => kinds(list).filter((kind) => kind === 'running').length <= 1),
    ).toBe(true);
    expect(queue.busy()).toBe(false);
  });

  it('lets yt-dlp look for its own ffmpeg when Video Tool found none', () => {
    const { queue, runs } = createQueue({ ffmpegDir: null });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(runs[0]?.args).toEqual([
      ...machineArgs(null),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[0],
    ]);
  });

  it('follows what yt-dlp says on the item', async () => {
    const { queue, runs } = createQueue();
    const { id } = queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    const run = runs[0]!;
    const state = () => queue.list()[0]?.state;
    run.emit({ type: 'info', title: 'Vidéo 日本', index: 1, count: 2 });
    expect(queue.list()[0]?.title).toBe('Vidéo 日本');
    expect(state()).toEqual({ ...RUNNING, entry: { index: 1, count: 2 } });
    run.emit(progress({ downloadedBytes: 50, totalBytes: 200, speed: 1000, etaSec: 3 }));
    expect(state()).toEqual({
      kind: 'running',
      phase: 'downloading',
      progress: 0.25,
      speed: 1000,
      etaSec: 3,
      entry: { index: 1, count: 2 },
    });
    // Without a size, the progress is unknown.
    run.emit(progress({ downloadedBytes: 50, speed: 1000 }));
    expect(state()).toMatchObject({ phase: 'downloading', progress: null, speed: 1000 });
    run.emit(progress({ status: 'finished', downloadedBytes: 200, totalBytes: 200 }));
    expect(state()).toMatchObject({ phase: 'downloading', progress: 1, etaSec: null });
    run.emit(progress({ status: 'error' }));
    expect(state()).toMatchObject({ phase: 'downloading', progress: 1 });
    run.emit({ type: 'processing', postprocessor: 'Merger', status: 'started', file: null });
    expect(state()).toEqual({
      kind: 'running',
      phase: 'processing',
      progress: null,
      speed: null,
      etaSec: null,
      entry: { index: 1, count: 2 },
    });
    run.emit({ type: 'processing', postprocessor: 'Merger', status: 'finished', file: null });
    expect(state()).toMatchObject({ phase: 'processing' });
    expect(queue.firstFile(id)).toBeNull();
    const first = path.join(FOLDER, 'Vidéo 日本.webm');
    run.emit({ type: 'file', path: first });
    run.emit({ type: 'file', path: first });
    expect(queue.firstFile(id)).toBe(first);
    // The next video of the playlist; a title yt-dlp does not know leaves the last one.
    run.emit({ type: 'info', title: null, index: 2, count: 2 });
    expect(queue.list()[0]?.title).toBe('Vidéo 日本');
    expect(state()).toEqual({ ...RUNNING, entry: { index: 2, count: 2 } });
    run.emit({ type: 'info', title: 'Single', index: null, count: 2 });
    expect(state()).toEqual(RUNNING);
    const second = path.join(FOLDER, 'Single.mp4');
    run.finish([first, second]);
    await settle();
    expect(queue.list()[0]).toMatchObject({
      title: 'Single',
      state: { kind: 'done', files: [first, second] },
    });
    expect(queue.firstFile(id)).toBe(first);
    expect(queue.folderOf(id)).toBe(FOLDER);
    // Once finished, what a late event would say is ignored.
    run.emit(progress({ downloadedBytes: 1, totalBytes: 2 }));
    expect(state()).toEqual({ kind: 'done', files: [first, second] });
  });

  it('reports failures with their message and the files saved before', async () => {
    const { queue, runs } = createQueue();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const saved = path.join(FOLDER, '1.mp4');
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.fail(new YtDlpError('[youtube] b: Video unavailable', [saved]));
    await settle();
    runs[1]?.emit({ type: 'file', path: saved });
    runs[1]?.fail(new Error('Boom'));
    await settle();
    expect(queue.list().map((item) => item.state)).toEqual([
      { kind: 'failed', message: '[youtube] b: Video unavailable', files: [saved] },
      { kind: 'failed', message: 'Something went wrong: Boom', files: [saved] },
    ]);
    expect(queue.firstFile(queue.list()[0]!.id)).toBe(saved);
  });

  it('fails downloads while yt-dlp is missing, asking for it at each start', async () => {
    const ytDlp = vi.fn<() => string | null>(() => null);
    const { queue, runs } = createQueue({ ytDlp });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(queue.list()[0]?.state).toEqual({
      kind: 'failed',
      message: 'yt-dlp was not found: download it in Settings, or install it, then look again.',
      files: [],
    });
    expect(runs).toHaveLength(0);
    expect(queue.busy()).toBe(false);
    // Installed since.
    ytDlp.mockReturnValue(YT_DLP);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(runs[0]?.file).toBe(YT_DLP);
    queue.retry([queue.list()[0]!.id]);
    expect(kinds(queue.list())).toEqual(['queued', 'running']);
    runs[0]?.finish([]);
    await settle();
    expect(runs).toHaveLength(2);
    expect(runs[1]?.args.at(-1)).toBe(URLS[0]);
    expect(ytDlp).toHaveBeenCalledTimes(3);
  });

  it('cancels queued downloads at once, the running one once yt-dlp has stopped', async () => {
    const { queue, runs } = createQueue();
    for (const url of URLS) {
      queue.add(url, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    }
    const [, second] = queue.list();
    queue.cancel([second!.id]);
    expect(kinds(queue.list())).toEqual(['running', 'canceled', 'queued']);
    queue.cancel(null);
    expect(kinds(queue.list())).toEqual(['running', 'canceled', 'canceled']);
    expect(runs[0]?.options.signal.aborted).toBe(true);
    await settle();
    expect(kinds(queue.list())).toEqual(['canceled', 'canceled', 'canceled']);
    expect(runs).toHaveLength(1);
    expect(queue.busy()).toBe(false);
  });

  it('retries failed and canceled downloads only, at the end of the queue, as they were', async () => {
    const { queue, runs } = createQueue();
    const mkv: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, container: 'mkv' };
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, mkv, FOLDER);
    queue.add(URLS[2]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.emit({ type: 'info', title: 'First', index: null, count: null });
    runs[0]?.fail(new YtDlpError('Nope.', []));
    await settle();
    const ids = queue.list().map((item) => item.id);
    queue.cancel([ids[2]!]);
    runs[1]?.finish(['b.mkv']);
    await settle();
    expect(kinds(queue.list())).toEqual(['failed', 'done', 'canceled']);
    queue.retry([...ids, 'unknown']);
    expect(kinds(queue.list())).toEqual(['running', 'done', 'queued']);
    expect(queue.list()[0]?.title).toBe('First');
    expect(queue.list()[1]?.state).toEqual({ kind: 'done', files: ['b.mkv'] });
    expect(runs[2]?.args).toEqual(runs[0]?.args);
    runs[2]?.finish([]);
    await settle();
    expect(runs[3]?.args.at(-1)).toBe(URLS[2]);
    // Neither queued nor running ones are retried.
    queue.retry(ids);
    expect(runs).toHaveLength(4);
    expect(kinds(queue.list())).toEqual(['done', 'done', 'running']);
  });

  it('removes downloads, stopping the running one, then goes on', async () => {
    const { queue, changes, runs } = createQueue();
    for (const url of URLS) {
      queue.add(url, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    }
    const [first, second, third] = queue.list();
    const before = changes.length;
    queue.remove([first!.id, third!.id, 'unknown']);
    expect(changes).toHaveLength(before + 1);
    expect(queue.list().map((item) => item.url)).toEqual([URLS[1]]);
    expect(runs[0]?.options.signal.aborted).toBe(true);
    // A late event of the removed download changes nothing.
    runs[0]?.emit({ type: 'info', title: 'Removed', index: null, count: null });
    await settle();
    expect(runs).toHaveLength(2);
    expect(runs[1]?.args.at(-1)).toBe(URLS[1]);
    expect(queue.firstFile(first!.id)).toBeNull();
    expect(queue.folderOf(first!.id)).toBeNull();
    expect(queue.folderOf(second!.id)).toBe(FOLDER);
    const count = changes.length;
    queue.remove([]);
    expect(changes).toHaveLength(count);
  });

  it('clears finished downloads, or all of them', async () => {
    const { queue, runs } = createQueue();
    for (const url of [...URLS, 'https://example.com/d']) {
      queue.add(url, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    }
    runs[0]?.finish(['a.mp4']);
    await settle();
    runs[1]?.fail(new YtDlpError('Nope.', []));
    await settle();
    queue.cancel([queue.list()[3]!.id]);
    expect(kinds(queue.list())).toEqual(['done', 'failed', 'running', 'canceled']);
    queue.clear('finished');
    expect(queue.list().map((item) => item.url)).toEqual([URLS[2]]);
    queue.clear('all');
    expect(queue.list()).toEqual([]);
    expect(runs[2]?.options.signal.aborted).toBe(true);
    await settle();
    expect(queue.busy()).toBe(false);
  });

  it('emits progress at most five times a second, what the user does at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { queue, changes, runs } = createQueue();
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    // Queued at once; running with the next emission.
    expect(changes).toHaveLength(1);
    expect(kinds(changes[0]!)).toEqual(['queued']);
    await vi.advanceTimersByTimeAsync(200);
    expect(changes).toHaveLength(2);
    expect(changes[1]?.[0]?.state).toEqual(RUNNING);
    const before = changes.length;
    vi.advanceTimersByTime(500);
    for (let step = 1; step <= 10; step++) {
      runs[0]?.emit(progress({ downloadedBytes: step, totalBytes: 100 }));
    }
    expect(changes.length - before).toBe(1);
    expect(changes.at(-1)?.[0]?.state).toMatchObject({ progress: 0.01 });
    vi.advanceTimersByTime(199);
    expect(changes.length - before).toBe(1);
    vi.advanceTimersByTime(1);
    expect(changes.length - before).toBe(2);
    expect(changes.at(-1)?.[0]?.state).toMatchObject({ progress: 0.1 });
    runs[0]?.emit(progress({ downloadedBytes: 20, totalBytes: 100 }));
    runs[0]?.finish(['a.mp4']);
    await vi.advanceTimersByTimeAsync(0);
    expect(changes.length - before).toBe(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(changes.length - before).toBe(3);
    expect(changes.at(-1)?.[0]?.state).toEqual({ kind: 'done', files: ['a.mp4'] });
    // Adding and removing are the user's: at once.
    const emitted = changes.length;
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(changes).toHaveLength(emitted + 1);
    queue.remove([queue.list()[0]!.id]);
    expect(changes).toHaveLength(emitted + 2);
    await queue.dispose();
  });

  it('kills yt-dlp synchronously when the app is about to end, starting nothing else', async () => {
    const { queue, runs } = createQueue();
    const killNow = vi.fn();
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.options.onKillNow?.(killNow);
    queue.abortNow();
    expect(killNow).toHaveBeenCalledOnce();
    expect(runs[0]?.options.signal.aborted).toBe(true);
    // States are left as they are: the process ends now.
    expect(kinds(queue.list())).toEqual(['running', 'queued']);
    await settle();
    expect(runs).toHaveLength(1);
    // Without a run, nothing to do.
    expect(() => {
      createQueue().queue.abortNow();
    }).not.toThrow();
  });

  it('cancels everything on dispose, and waits for yt-dlp to stop', async () => {
    const stopped = Promise.withResolvers<undefined>();
    const { queue } = createQueue({
      // A run that takes a while to stop, as yt-dlp deleting its partial files does.
      run: (_, __, options) =>
        new Promise<YtDlpRunResult>((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            setTimeout(() => {
              stopped.resolve(undefined);
              reject(new CanceledError());
            }, 50);
          });
        }),
    });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    let disposed = false;
    const disposal = queue.dispose().then(() => {
      disposed = true;
    });
    await settle();
    expect(disposed).toBe(false);
    await stopped.promise;
    await disposal;
    expect(kinds(queue.list())).toEqual(['canceled', 'canceled']);
    // Nothing starts once disposed.
    queue.add(URLS[2]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(kinds(queue.list())).toEqual(['canceled', 'canceled', 'queued']);
  });
});
