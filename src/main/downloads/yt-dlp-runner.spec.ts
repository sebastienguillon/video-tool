import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CanceledError } from '../media/runner';
import type { FakeStep } from './testing/fake-yt-dlp';
import { FAKE_STEPS_VARIABLE } from './testing/fake-yt-dlp';
import type { YtDlpEvent, YtDlpRunOptions } from './yt-dlp-runner';
import {
  machineArgs,
  runYtDlp,
  YtDlpError,
  ytDlpErrorSummary,
  YtDlpOutputParser,
} from './yt-dlp-runner';

const FAKE = fileURLToPath(new URL('testing/fake-yt-dlp.ts', import.meta.url));
const P = '[video-tool] ';

describe('machineArgs', () => {
  it('asks for one line per event, and for the ffmpeg Video Tool found', () => {
    const args = machineArgs(null);
    expect(args).toEqual([
      '--quiet',
      '--no-simulate',
      '--progress',
      '--newline',
      '--progress-template',
      'download:[video-tool] progress %(progress)j',
      '--progress-template',
      'postprocess:[video-tool] postprocess {"progress":%(progress)j,"file":%(info.filepath|null)j}',
      '--print',
      'before_dl:[video-tool] info %(.{id,title,playlist_index,n_entries})j',
      '--print',
      'after_move:[video-tool] file {"path":%(filepath)j,"subtitles":%(requested_subtitles.:.filepath|[])j}',
      '--no-overwrites',
    ]);
    expect(machineArgs('C:\\ffmpeg\\bin')).toEqual([
      ...args,
      '--ffmpeg-location',
      'C:\\ffmpeg\\bin',
    ]);
  });
});

/** A progress line as yt-dlp 2026.11.23 prints it, with what it adds for its own display. */
const PROGRESS = `${P}progress ${JSON.stringify({
  status: 'downloading',
  downloaded_bytes: 1024,
  total_bytes: 223779,
  tmpfilename: 'C:\\Videos\\Me at the zoo.f395.mp4.part',
  filename: 'C:\\Videos\\Me at the zoo.f395.mp4',
  eta: 3,
  speed: 2293503.36,
  elapsed: 0.23,
  ctx_id: null,
  _eta_str: '00:03',
  _percent_str: '  0.5%',
  _default_template: '  0.5% of  218.53KiB at    2.19MiB/s ETA 00:03',
})}`;

const PROGRESS_EVENT: YtDlpEvent = {
  type: 'progress',
  status: 'downloading',
  downloadedBytes: 1024,
  totalBytes: 223779,
  speed: 2293503.36,
  etaSec: 3,
  tmpFile: 'C:\\Videos\\Me at the zoo.f395.mp4.part',
  file: 'C:\\Videos\\Me at the zoo.f395.mp4',
};

describe('YtDlpOutputParser', () => {
  it('reads every kind of line, however the chunks split them', () => {
    const text = [
      `${P}info {"id": "jNQXAC9IVRw", "title": "Me at the zoo"}`,
      PROGRESS,
      `${P}postprocess {"progress":{"status": "started", "postprocessor": "Merger", "_default_template": "Merger started"},"file":"C:\\\\Videos\\\\Me at the zoo.webm"}`,
      `${P}file "C:\\\\Videos\\\\Me at the zoo.webm"`,
      '',
    ].join('\r\n');
    for (const size of [1, 7, 64, text.length]) {
      const parser = new YtDlpOutputParser();
      const events: YtDlpEvent[] = [];
      for (let index = 0; index < text.length; index += size) {
        events.push(...parser.push(text.slice(index, index + size)));
      }
      events.push(...parser.end());
      expect(events).toEqual([
        { type: 'info', title: 'Me at the zoo', index: null, count: null },
        PROGRESS_EVENT,
        {
          type: 'processing',
          postprocessor: 'Merger',
          status: 'started',
          file: 'C:\\Videos\\Me at the zoo.webm',
        },
        { type: 'file', path: 'C:\\Videos\\Me at the zoo.webm' },
      ]);
    }
  });

  it('reports what yt-dlp leaves out as null, and takes its estimate for an unknown size', () => {
    const parser = new YtDlpOutputParser();
    expect(
      parser.push(
        [
          `${P}progress {"status": "downloading"}`,
          `${P}progress {"status": "downloading", "downloaded_bytes": 10, "total_bytes": null, "total_bytes_estimate": 400.5, "eta": -1, "speed": "fast"}`,
          `${P}progress {"downloaded_bytes": 252182, "total_bytes": 252182, "filename": "a.webm", "status": "finished"}`,
          `${P}postprocess {"status": "processing"}`,
          `${P}postprocess {"progress":{"status": "started", "postprocessor": "Merger"},"file":null}`,
          `${P}info {"title": "Vidéo 日本", "playlist_index": 3, "n_entries": 12}`,
          `${P}info {"playlist_index": 0, "n_entries": 2.5}`,
          '',
        ].join('\n'),
      ),
    ).toEqual([
      {
        type: 'progress',
        status: 'downloading',
        downloadedBytes: null,
        totalBytes: null,
        speed: null,
        etaSec: null,
        tmpFile: null,
        file: null,
      },
      {
        type: 'progress',
        status: 'downloading',
        downloadedBytes: 10,
        totalBytes: 400.5,
        speed: null,
        etaSec: null,
        tmpFile: null,
        file: null,
      },
      {
        type: 'progress',
        status: 'finished',
        downloadedBytes: 252182,
        totalBytes: 252182,
        speed: null,
        etaSec: null,
        tmpFile: null,
        file: 'a.webm',
      },
      { type: 'processing', postprocessor: null, status: 'processing', file: null },
      { type: 'processing', postprocessor: 'Merger', status: 'started', file: null },
      { type: 'info', title: 'Vidéo 日本', index: 3, count: 12 },
      { type: 'info', title: null, index: null, count: null },
    ]);
  });

  it('reads a saved video with its subtitles from one line', () => {
    const parser = new YtDlpOutputParser();
    expect(
      parser.push(
        [
          `${P}file {"path": "C:\\\\V\\\\Ep.mp4", "subtitles": ["C:\\\\V\\\\Ep.Español.vtt", 3, ""]}`,
          `${P}file {"path": "C:\\\\V\\\\Song.mp3", "subtitles": []}`,
          `${P}file {"subtitles": []}`,
          '',
        ].join('\n'),
      ),
    ).toEqual([
      { type: 'file', path: 'C:\\V\\Ep.mp4' },
      { type: 'subtitles', paths: ['C:\\V\\Ep.Español.vtt'] },
      { type: 'file', path: 'C:\\V\\Song.mp3' },
    ]);
  });

  it('ignores lines without its prefix, and drops garbled ones', () => {
    const others: string[] = [];
    const parser = new YtDlpOutputParser((line) => others.push(line));
    const events = parser.push(
      [
        'WARNING: [youtube] Falling back to generic n function search',
        `${P}progress`,
        `${P}progress {"status": "downloading"`,
        `${P}progress ["downloading"]`,
        `${P}progress {"downloaded_bytes": 10}`,
        `${P}postprocess {"postprocessor": "Merger"}`,
        `${P}file null`,
        `${P}file ""`,
        `${P}unknown {"status": "downloading"}`,
        `  ${P}info {"title": "indented"}`,
        '   ',
        'ERROR: [youtube] aaaaaaaaaaa: This video is unavailable',
        '',
      ].join('\n'),
    );
    expect(events).toEqual([]);
    expect(others).toEqual([
      'WARNING: [youtube] Falling back to generic n function search',
      `  ${P}info {"title": "indented"}`,
      'ERROR: [youtube] aaaaaaaaaaa: This video is unavailable',
    ]);
  });

  it('reads a last line without a line break once the output ends', () => {
    const parser = new YtDlpOutputParser();
    expect(parser.push(`${P}file "/videos/a.mp4"`)).toEqual([]);
    expect(parser.end()).toEqual([{ type: 'file', path: '/videos/a.mp4' }]);
    expect(parser.end()).toEqual([]);
    expect(parser.push(`${P}file "/videos/b.mp4"\r`)).toEqual([]);
    expect(parser.end()).toEqual([{ type: 'file', path: '/videos/b.mp4' }]);
  });
});

describe('ytDlpErrorSummary', () => {
  it('keeps the last error, without its prefix nor the warnings', () => {
    const stderr = [
      'WARNING: [youtube] Some formats may be missing',
      'ERROR: [youtube] first: Video unavailable',
      'ERROR: [youtube] aaaaaaaaaaa: This video is unavailable',
      'WARNING: something after it',
      '',
    ].join('\r\n');
    expect(ytDlpErrorSummary(stderr)).toBe('[youtube] aaaaaaaaaaa: This video is unavailable');
  });

  it('reads an error that starts with a carriage return, as when retries ran out', () => {
    const stderr = 'ERROR: \r[download] Got error: Read timed out. Giving up after 10 retries\r\n';
    expect(ytDlpErrorSummary(stderr)).toBe(
      '[download] Got error: Read timed out. Giving up after 10 retries',
    );
  });

  it('reads an option yt-dlp refuses, and an error it raises while starting', () => {
    expect(
      ytDlpErrorSummary(
        'Usage: yt-dlp.exe [OPTIONS] URL [URL...]\n\nyt-dlp.exe: error: no such option: --impersonate\n',
      ),
    ).toBe('no such option: --impersonate');
    expect(
      ytDlpErrorSummary(
        [
          'Traceback (most recent call last):',
          '  File "yt_dlp\\YoutubeDL.py", line 769, in __init__',
          'yt_dlp.utils.YoutubeDLError: Impersonate target "chrome" is not available.',
          "[PYI-52832:ERROR] Failed to execute script '__main__' due to unhandled exception!",
        ].join('\n'),
      ),
    ).toBe('Impersonate target "chrome" is not available.');
  });

  it('stays short, and says nothing when there is no error', () => {
    const long = ytDlpErrorSummary(`ERROR: ${'x'.repeat(500)}`);
    expect(long).toHaveLength(300);
    expect(long?.endsWith('x…')).toBe(true);
    expect(ytDlpErrorSummary('WARNING: only a warning\nERROR:   \n')).toBeNull();
    expect(ytDlpErrorSummary('')).toBeNull();
  });
});

describe('runYtDlp', () => {
  let dir: string;
  const file = (name: string) => path.join(dir, name);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'video-tool-yt-dlp-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** Runs the fake yt-dlp through those steps, recording its events. */
  function fake(
    steps: readonly FakeStep[],
    options: Partial<YtDlpRunOptions> & { readonly args?: readonly string[] } = {},
  ) {
    const events: YtDlpEvent[] = [];
    const run = runYtDlp(process.execPath, [FAKE, ...(options.args ?? [])], {
      signal: options.signal ?? new AbortController().signal,
      onEvent: (event) => {
        events.push(event);
        options.onEvent?.(event);
      },
      env: { ...options.env, [FAKE_STEPS_VARIABLE]: JSON.stringify(steps) },
      ...(options.onKillNow === undefined ? {} : { onKillNow: options.onKillNow }),
    });
    return { run, events };
  }

  const title = 'Vidéo 日本';
  const progress = (tmpFile: string) =>
    `${P}progress ${JSON.stringify({ status: 'downloading', downloaded_bytes: 10, total_bytes: 100, tmpfilename: tmpFile })}`;

  it('resolves with the files saved, reading lines split anywhere, in UTF-8', async () => {
    const first = file(`${title}.mp4`);
    const second = file(`${title} 2.mp4`);
    const info = `${P}info ${JSON.stringify({ title, playlist_index: 1, n_entries: 2 })}`;
    const { run, events } = fake([
      // Split in the middle of “é”, which takes two bytes in UTF-8.
      { out: info, split: Buffer.byteLength(info.slice(0, info.indexOf('é'))) + 1 },
      { out: progress(`${first}.part`), split: 30 },
      { err: 'WARNING: [youtube] Some formats may be missing' },
      { err: `${P}postprocess {"status": "started", "postprocessor": "Merger"}` },
      { out: `${P}file ${JSON.stringify(first)}\r` },
      { out: `${P}file ${JSON.stringify(first)}` },
      { out: 'Something yt-dlp prints otherwise' },
      { out: `${P}file ${JSON.stringify(second)}` },
    ]);
    await expect(run).resolves.toEqual({ files: [first, second] });
    expect(events.filter((event) => event.type !== 'processing')).toEqual([
      { type: 'info', title, index: 1, count: 2 },
      {
        type: 'progress',
        status: 'downloading',
        downloadedBytes: 10,
        totalBytes: 100,
        speed: null,
        etaSec: null,
        tmpFile: `${first}.part`,
        file: null,
      },
      { type: 'file', path: first },
      { type: 'file', path: first },
      { type: 'file', path: second },
    ]);
    // The postprocessing progress comes on stderr.
    expect(events).toContainEqual({
      type: 'processing',
      postprocessor: 'Merger',
      status: 'started',
      file: null,
    });
  });

  it('passes the arguments as they are, with UTF-8 asked of Python and the extra environment', async () => {
    const args = ['-o', `C:\\Users\\x\\${title}\\%(title)s.%(ext)s`, 'say "hi" & exit', ''];
    const { run, events } = fake(
      [
        { echoArgs: true },
        { echoEnv: 'PYTHONIOENCODING' },
        { echoEnv: 'PYTHONUTF8' },
        { echoEnv: 'EXTRA' },
      ],
      { args, env: { EXTRA: title } },
    );
    await run;
    expect(events).toEqual([
      { type: 'file', path: args.join('|') },
      { type: 'info', title: 'utf-8', index: null, count: null },
      { type: 'info', title: '1', index: null, count: null },
      { type: 'info', title, index: null, count: null },
    ]);
  });

  it('fails with the last error yt-dlp printed, the files saved before, and its partial files deleted', async () => {
    const saved = file('failed 1.mp4');
    const part = file('failed 2.mp4.part');
    const { run } = fake([
      { out: `${P}file ${JSON.stringify(saved)}` },
      { create: part },
      { out: progress(part) },
      { err: 'ERROR: [youtube] first: Video unavailable' },
      { err: 'ERROR: [youtube] aaaaaaaaaaa: This video is unavailable' },
      { err: 'WARNING: a warning after it' },
      { exit: 1 },
    ]);
    const error = await run.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(YtDlpError);
    expect(error).toMatchObject({
      message: '[youtube] aaaaaaaaaaa: This video is unavailable',
      files: [saved],
    });
    expect(existsSync(part)).toBe(false);
  });

  it('deletes the formats it completed for a video it did not save, never a video it saved', async () => {
    // The first video of a playlist, saved as downloaded: its `.part` became the video itself.
    const saved = file('playlist 1.webm');
    // The second: its video format completed, waiting for its audio, when the run failed.
    const format = file('playlist 2.f137.mp4');
    // Reported as finished without this run writing it: there before.
    const before = file('playlist 2.f251.webm');
    await writeFile(before, 'finished');
    const { run } = fake([
      { create: `${saved}.part` },
      {
        out: `${P}progress ${JSON.stringify({ status: 'downloading', tmpfilename: `${saved}.part`, filename: saved })}`,
      },
      { create: saved },
      { out: `${P}file ${JSON.stringify(saved)}` },
      { create: `${format}.part` },
      {
        out: `${P}progress ${JSON.stringify({ status: 'downloading', tmpfilename: `${format}.part`, filename: format })}`,
      },
      { create: format },
      { out: `${P}progress ${JSON.stringify({ status: 'finished', filename: format })}` },
      { out: `${P}progress ${JSON.stringify({ status: 'finished', filename: before })}` },
      { err: 'ERROR: Postprocessing: ffmpeg not found' },
      { exit: 1 },
    ]);
    await expect(run).rejects.toThrow(new YtDlpError('Postprocessing: ffmpeg not found', [saved]));
    expect(existsSync(saved)).toBe(true);
    expect(existsSync(before)).toBe(true);
    expect(existsSync(format)).toBe(false);
  });

  it('keeps the subtitles of the videos it saved when a later one of the playlist fails', async () => {
    const video = file('subs 1.mp4');
    const subtitles = file('subs 1.English (CC).vtt');
    const nextFormat = file('subs 2.f137.mp4');
    const progressOf = (target: string): string =>
      `${P}progress ${JSON.stringify({ status: 'downloading', tmpfilename: `${target}.part`, filename: target })}`;
    const { run } = fake([
      { create: subtitles },
      { out: progressOf(subtitles) },
      { create: video },
      { out: progressOf(video) },
      { out: `${P}file ${JSON.stringify(video)}` },
      { out: `${P}subtitles ${JSON.stringify([subtitles])}` },
      { create: nextFormat },
      { out: progressOf(nextFormat) },
      { err: 'ERROR: [youtube] second: Private video' },
      { exit: 1 },
    ]);
    await expect(run).rejects.toThrow(new YtDlpError('[youtube] second: Private video', [video]));
    expect([video, subtitles].filter((name) => existsSync(name))).toEqual([video, subtitles]);
    expect(existsSync(nextFormat)).toBe(false);
  });

  it('deletes what processing wrote for a video it did not save, and its source, when canceled', async () => {
    const source = file('convert.webm');
    const output = file('convert.mp3');
    const merging = file('convert.temp.mp3');
    // Named like it, but there before: the user's.
    const before = file('convert.txt');
    await writeFile(before, 'mine');
    const controller = new AbortController();
    const { run } = fake(
      [
        { create: source },
        {
          out: `${P}progress ${JSON.stringify({ status: 'downloading', tmpfilename: `${source}.part`, filename: source })}`,
        },
        {
          err: `${P}postprocess ${JSON.stringify({ progress: { status: 'started', postprocessor: 'ExtractAudio' }, file: source })}`,
        },
        // ffmpeg takes a moment to start: the folder is listed before it writes.
        { wait: 200 },
        { create: output },
        { create: merging },
        { out: `${P}info ${JSON.stringify({ title: 'written' })}` },
        { hang: true },
      ],
      {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'info') {
            controller.abort();
          }
        },
      },
    );
    await expect(run).rejects.toThrow(CanceledError);
    expect([source, output, merging].filter((name) => existsSync(name))).toEqual([]);
    expect(existsSync(before)).toBe(true);
  });

  it('never deletes a saved video whose name starts like one it did not save', async () => {
    // "Lesson 1" fails in its processing, yt-dlp goes on: "Lesson 1.1" is saved, then it fails.
    const failed = file('Lesson 1.webm');
    const failedOutput = file('Lesson 1.mkv');
    const next = file('Lesson 1.1.mkv');
    const nextSubtitles = file('Lesson 1.1.en.vtt');
    // Another file, named like it but not by yt-dlp: a treatment's result, say.
    const other = file('Lesson 1 (trimmed).mp4');
    const progressOf = (target: string): string =>
      `${P}progress ${JSON.stringify({ status: 'downloading', tmpfilename: `${target}.part`, filename: target })}`;
    const processing = (target: string): string =>
      `${P}postprocess ${JSON.stringify({ progress: { status: 'started', postprocessor: 'VideoRemuxer' }, file: target })}`;
    const { run } = fake([
      { create: failed },
      { out: progressOf(failed) },
      { err: processing(failed) },
      { wait: 200 },
      { create: failedOutput },
      { err: 'ERROR: Postprocessing: Error opening input files' },
      { create: nextSubtitles },
      { out: progressOf(nextSubtitles) },
      { create: file('Lesson 1.1.webm') },
      { out: progressOf(file('Lesson 1.1.webm')) },
      { err: processing(file('Lesson 1.1.webm')) },
      { create: next },
      { create: other },
      { out: `${P}file ${JSON.stringify(next)}` },
      { out: `${P}subtitles ${JSON.stringify([nextSubtitles])}` },
      { exit: 1 },
    ]);
    await expect(run).rejects.toThrow(
      new YtDlpError('Postprocessing: Error opening input files', [next]),
    );
    expect([next, nextSubtitles, other].filter((name) => existsSync(name))).toEqual([
      next,
      nextSubtitles,
      other,
    ]);
    expect([failed, failedOutput].filter((name) => existsSync(name))).toEqual([]);
  });

  it('keeps what converting an earlier download gave once it replaced it, when canceled', async () => {
    // Saved by an earlier run, converted again by this one, which deletes it once converted.
    const earlier = file('again.m4a');
    const converted = file('again.mp3');
    const embedding = file('again.temp.mp3');
    await writeFile(earlier, 'earlier');
    const controller = new AbortController();
    const { run } = fake(
      [
        { out: `${P}progress ${JSON.stringify({ status: 'finished', filename: earlier })}` },
        {
          err: `${P}postprocess ${JSON.stringify({ progress: { status: 'started', postprocessor: 'ExtractAudio' }, file: earlier })}`,
        },
        { wait: 200 },
        { create: converted },
        { deleteFile: earlier },
        {
          err: `${P}postprocess ${JSON.stringify({ progress: { status: 'started', postprocessor: 'Metadata' }, file: converted })}`,
        },
        { create: embedding },
        { out: `${P}info ${JSON.stringify({ title: 'embedding' })}` },
        { hang: true },
      ],
      {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'info') {
            controller.abort();
          }
        },
      },
    );
    await expect(run).rejects.toThrow(CanceledError);
    expect(existsSync(converted)).toBe(true);
    expect(existsSync(embedding)).toBe(false);
  });

  it('says how yt-dlp stopped when it said nothing', async () => {
    await expect(fake([{ err: 'WARNING: nothing useful' }, { exit: 3 }]).run).rejects.toThrow(
      new YtDlpError('yt-dlp stopped unexpectedly (code 3).', []),
    );
  });

  it('fails when yt-dlp cannot run', async () => {
    const run = runYtDlp(file('missing-yt-dlp'), [], {
      signal: new AbortController().signal,
      onEvent: () => undefined,
    });
    await expect(run).rejects.toThrow(YtDlpError);
    await expect(run).rejects.toThrow(/^Cannot run yt-dlp: /);
  });

  /** A download in progress: its partial files, and others it must leave alone. */
  async function downloading() {
    const target = file(`${title}.f137.mp4`);
    const partials = [
      `${target}.part`,
      `${target}.ytdl`,
      `${target}.part-Frag1`,
      `${target}.part-Frag2.part`,
    ];
    const kept = [
      // Finished before the run: the video itself, and a format of it to merge.
      file(`${title}.mp4`),
      file(`${title}.f251.webm`),
      // Not reported, nor fragments of what was.
      file(`${title}.f140.m4a.part`),
      file(`${title}.f137.mp4.part-Fragments.txt`),
    ];
    await Promise.all(kept.map((name) => writeFile(name, 'finished')));
    const steps: FakeStep[] = [
      { out: `${P}info ${JSON.stringify({ title })}` },
      { create: `${target}.part`, open: true },
      { create: `${target}.ytdl` },
      { create: `${target}.part-Frag1` },
      { create: `${target}.part-Frag2.part`, open: true },
      // A tmpfilename without .part is the file itself.
      { out: progress(file(`${title}.mp4`)) },
      { out: progress(`${target}.part`) },
      { hang: true },
    ];
    return { partials, kept, steps };
  }

  it('stops when aborted, once yt-dlp has exited, deleting what it was writing and nothing else', async () => {
    const { partials, kept, steps } = await downloading();
    const controller = new AbortController();
    const handle: { killNow: (() => void) | null } = { killNow: null };
    let written = false;
    const { run } = fake(steps, {
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === 'progress' && event.tmpFile?.endsWith('.part') === true) {
          written = partials.every((name) => existsSync(name));
          controller.abort();
        }
      },
      onKillNow: (killNow) => {
        handle.killNow = killNow;
      },
    });
    await expect(run).rejects.toThrow(CanceledError);
    expect(written).toBe(true);
    expect(partials.filter((name) => existsSync(name))).toEqual([]);
    expect(kept.filter((name) => existsSync(name))).toEqual(kept);
    expect(handle.killNow).toBeNull();
    await expect(fake([]).run).resolves.toEqual({ files: [] });
    await expect(fake([], { signal: controller.signal }).run).rejects.toThrow(CanceledError);
  });

  it('kills yt-dlp and deletes its partial files synchronously when asked to, for an app about to exit', async () => {
    const { partials, kept, steps } = await downloading();
    const handle: { killNow: (() => void) | null } = { killNow: null };
    const started = Promise.withResolvers<undefined>();
    const { run } = fake(steps, {
      onEvent: (event) => {
        if (event.type === 'progress' && event.tmpFile?.endsWith('.part') === true) {
          started.resolve(undefined);
        }
      },
      onKillNow: (killNow) => {
        handle.killNow = killNow;
      },
    });
    await started.promise;
    expect(handle.killNow).toBeTypeOf('function');
    handle.killNow?.();
    // Gone before anything asynchronous runs.
    expect(partials.filter((name) => existsSync(name))).toEqual([]);
    expect(kept.filter((name) => existsSync(name))).toEqual(kept);
    await expect(run).rejects.toThrow(YtDlpError);
    expect(handle.killNow).toBeNull();
    expect((await readdir(dir)).filter((name) => name.includes('.f137.'))).toEqual([
      `${title}.f137.mp4.part-Fragments.txt`,
    ]);
  });
});
