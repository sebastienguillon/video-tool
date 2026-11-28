import type { DownloadOptions, Recipe } from '@shared/model';
import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  addVideos,
  downloadFilePath,
  downloadFolder,
  environmentOf,
  FileOpenings,
  itemFilePath,
  outputIssue,
  parseClearScope,
  parseDownloadOptions,
  parseId,
  parseIds,
  parseItemFile,
  parseLayout,
  parseOutput,
  parseRecipe,
  parseSettingsPatch,
  parseStrings,
  parseSuffix,
  parseText,
  parseTool,
  releaseOf,
  toolsIssue,
  YtDlpInstalls,
} from './ipc';
import type { MediaTools } from './media/media-tools';
import type * as videoFiles from './video-files';
import { expandPaths } from './video-files';

vi.mock('./video-files', async (importOriginal) => {
  const actual = await importOriginal<typeof videoFiles>();
  return { ...actual, expandPaths: vi.fn(actual.expandPaths) };
});

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: {},
  clipboard: {},
  dialog: {},
  ipcMain: {},
  nativeTheme: {},
  net: {},
  shell: {},
}));

const RECIPE: Recipe = {
  audio: 'replace',
  trackId: 'song',
  loop: true,
  trimStart: { amount: 2.5, unit: 'seconds' },
  trimEnd: { amount: 12, unit: 'frames' },
  precision: 'exact',
};

/** Every option away from its default. */
const OPTIONS: DownloadOptions = {
  folder: path.resolve('/Vidéos/Téléchargements'),
  template: '%(uploader)s/%(title)s [%(id)s].%(ext)s',
  impersonate: false,
  impersonateTarget: 'firefox',
  quality: '1080',
  container: 'mkv',
  audioFormat: 'opus',
  noPlaylist: true,
  subtitles: 'files',
  subtitleLanguages: 'en.*,fr',
  embedMetadata: true,
  cookiesFrom: 'vivaldi',
};

describe('environmentOf and toolsIssue', () => {
  const tools = (version: string, features: MediaTools['features']): MediaTools => ({
    ffmpeg: '/usr/bin/ffmpeg',
    ffprobe: '/usr/bin/ffprobe',
    version,
    ffprobeVersion: version,
    bundled: false,
    encoders: new Set(['libx264', 'aac']),
    decodable: new Set(['h264', 'aac']),
    features,
  });
  const dataDir = '/home/seb/.config/Video Tool';
  const videosDir = '/home/seb/Vidéos';

  it('says which ffmpeg and ffprobe were found, and whether they can process videos', () => {
    // Ubuntu 22.04's: the older spellings will do.
    const old = tools('4.4.2-0ubuntu0.22.04.1', { demuxTimeBase: '-1', fpsMode: '-vsync' });
    expect(environmentOf(old, '2026.10.0', dataDir, videosDir, false)).toEqual({
      appVersion: '2026.10.0',
      ffmpeg: {
        path: '/usr/bin/ffmpeg',
        version: '4.4.2-0ubuntu0.22.04.1',
        ffprobe: { path: '/usr/bin/ffprobe', version: '4.4.2-0ubuntu0.22.04.1' },
        supported: true,
        bundled: false,
      },
      dataDir,
      videosDir,
      openedFiles: false,
    });
    expect(toolsIssue(old)).toBeNull();
    expect(environmentOf(null, '2026.10.0', dataDir, videosDir, false).ffmpeg).toBeNull();
    expect(toolsIssue(null)).toBeNull();
  });

  it('says when ffmpeg and ffprobe come with the app, and each one’s version', () => {
    const shipped: MediaTools = {
      ...tools('8.0.1', { demuxTimeBase: 'demux', fpsMode: '-fps_mode:v' }),
      ffprobeVersion: '8.0',
      bundled: true,
    };
    expect(environmentOf(shipped, '2026.10.0', dataDir, videosDir, false).ffmpeg).toMatchObject({
      version: '8.0.1',
      ffprobe: { version: '8.0' },
      bundled: true,
    });
  });

  it('refuses to process anything with an ffmpeg that lacks the options exact cuts need', () => {
    // Debian 9's.
    const ancient = tools('3.2.18-0+deb9u1', { demuxTimeBase: null, fpsMode: '-vsync' });
    expect(environmentOf(ancient, '2026.10.0', dataDir, videosDir, false).ffmpeg?.supported).toBe(
      false,
    );
    expect(toolsIssue(ancient)).toBe('ffmpeg 4.4 or later is needed; this one is 3.2.18-0+deb9u1.');
  });

  it('tells where downloads go, and whether this launch was asked to open files', () => {
    expect(environmentOf(null, '2026.10.0', dataDir, videosDir, true)).toMatchObject({
      videosDir,
      openedFiles: true,
    });
  });
});

describe('parseStrings and parseIds', () => {
  it('copy arrays of strings', () => {
    const paths = ['C:\\Vidéos\\clip 1.mp4', '/home/seb/日本.mkv', ''];
    expect(parseStrings(paths, 'paths')).toEqual(paths);
    expect(parseStrings(paths, 'paths')).not.toBe(paths);
    expect(parseIds(['1', 'b9f1'])).toEqual(['1', 'b9f1']);
  });

  it('reject anything else', () => {
    for (const value of ['clip.mp4', ['clip.mp4', 3], [null], { 0: 'a' }, undefined]) {
      expect(() => parseStrings(value, 'paths')).toThrow('Invalid paths.');
    }
    expect(() =>
      parseStrings(
        Array.from({ length: 100_001 }, () => 'a'),
        'paths',
      ),
    ).toThrow();
    expect(() => parseIds(['1', ''])).toThrow('Invalid ids.');
    expect(() => parseIds(['x'.repeat(257)])).toThrow('Invalid ids.');
  });
});

describe('parseId, parseItemFile and parseClearScope', () => {
  it('accept the known values only', () => {
    expect(parseId('42')).toBe('42');
    expect(() => parseId(42)).toThrow('Invalid id.');
    expect(() => parseId('')).toThrow('Invalid id.');
    expect(parseItemFile('source')).toBe('source');
    expect(parseItemFile('output')).toBe('output');
    expect(() => parseItemFile('folder')).toThrow('Invalid file.');
    expect(parseClearScope('all')).toBe('all');
    expect(parseClearScope('finished')).toBe('finished');
    expect(() => parseClearScope('done')).toThrow('Invalid scope.');
  });
});

describe('parseText', () => {
  it('takes text for the clipboard, up to far more than a command line', () => {
    const command =
      'yt-dlp --impersonate chrome -o "C:\\Users\\Seb\\Vidéos\\%(title)s.%(ext)s" <URL>';
    expect(parseText(command)).toBe(command);
    expect(parseText('')).toBe('');
    expect(parseText('a'.repeat(100_000))).toHaveLength(100_000);
    expect(() => parseText('a'.repeat(100_001))).toThrow('Invalid text.');
    expect(() => parseText(42)).toThrow('Invalid text.');
    expect(() => parseText(null)).toThrow('Invalid text.');
  });
});

describe('parseSuffix', () => {
  it('takes any string, for the audio list to clean up, but not a whole file', () => {
    expect(parseSuffix(' Plage / 🌊 ')).toBe(' Plage / 🌊 ');
    expect(parseSuffix('')).toBe('');
    expect(() => parseSuffix(null)).toThrow('Invalid suffix.');
    expect(() => parseSuffix(['Plage'])).toThrow('Invalid suffix.');
    expect(() => parseSuffix('a'.repeat(10_001))).toThrow('Invalid suffix.');
  });
});

describe('parseRecipe', () => {
  it('rebuilds a well-formed recipe, without anything else', () => {
    const parsed = parseRecipe({
      ...RECIPE,
      extra: 'dropped',
      trimStart: { ...RECIPE.trimStart, x: 1 },
    });
    expect(parsed).toEqual(RECIPE);
    expect(Object.keys(parsed.trimStart)).toEqual(['amount', 'unit']);
    expect(parseRecipe({ ...RECIPE, audio: 'remove', trackId: null })).toMatchObject({
      trackId: null,
    });
  });

  it('leaves lengths the user got wrong for recipeIssue to explain', () => {
    const trimStart = { amount: -1, unit: 'frames' } as const;
    expect(parseRecipe({ ...RECIPE, trimStart }).trimStart).toEqual(trimStart);
    expect(
      parseRecipe({ ...RECIPE, trimEnd: { amount: Number.NaN, unit: 'seconds' } }).trimEnd.amount,
    ).toBeNaN();
  });

  it('rejects a malformed recipe', () => {
    for (const recipe of [
      null,
      [RECIPE],
      { ...RECIPE, audio: 'mute' },
      { ...RECIPE, trackId: '' },
      { ...RECIPE, trackId: 7 },
      { ...RECIPE, loop: 'yes' },
      { ...RECIPE, precision: 'rough' },
      { ...RECIPE, trimStart: 2 },
      { ...RECIPE, trimStart: { amount: '2', unit: 'seconds' } },
      { ...RECIPE, trimEnd: { amount: 2, unit: 'minutes' } },
      { ...RECIPE, trimEnd: undefined },
    ]) {
      expect(() => parseRecipe(recipe)).toThrow(/^Invalid (recipe|trim)\.$/);
    }
  });
});

describe('parseOutput and parseSettingsPatch', () => {
  const folder = path.resolve('/Vidéos/Sorties');

  it('accept a location and an absolute folder, or none', () => {
    expect(parseOutput({ location: 'folder', folder })).toEqual({ location: 'folder', folder });
    expect(parseOutput({ location: 'beside', folder: null })).toEqual({
      location: 'beside',
      folder: null,
    });
    expect(() => parseOutput({ location: 'beside', folder: 'Sorties' })).toThrow();
    expect(() => parseOutput({ location: 'desktop', folder: null })).toThrow();
    expect(() => parseOutput({ location: 'folder' })).toThrow();
  });

  it('take the parts of the settings that are given, and nothing unknown', () => {
    expect(parseSettingsPatch({})).toEqual({});
    expect(parseSettingsPatch({ recipe: RECIPE })).toEqual({ recipe: RECIPE });
    expect(parseSettingsPatch({ output: { location: 'folder', folder } })).toEqual({
      output: { location: 'folder', folder },
    });
    expect(() => parseSettingsPatch({ theme: 'dark' })).toThrow('Invalid settings.');
    expect(() => parseSettingsPatch({ recipe: {} })).toThrow('Invalid recipe.');
    expect(() => parseSettingsPatch(null)).toThrow('Invalid settings.');
  });

  it('take the tool shown and the download options', () => {
    expect(parseSettingsPatch({ tool: 'download' })).toEqual({ tool: 'download' });
    expect(parseSettingsPatch({ download: OPTIONS })).toEqual({ download: OPTIONS });
    expect(
      parseSettingsPatch({
        recipe: RECIPE,
        tool: 'treatments',
        download: DEFAULT_DOWNLOAD_OPTIONS,
      }),
    ).toEqual({ recipe: RECIPE, tool: 'treatments', download: DEFAULT_DOWNLOAD_OPTIONS });
    // Settings is a page, not a tool: the window never opens on it.
    expect(() => parseSettingsPatch({ tool: 'settings' })).toThrow('Invalid tool.');
    expect(() => parseSettingsPatch({ download: { ...OPTIONS, quality: '4k' } })).toThrow(
      'Invalid download options.',
    );
  });
});

describe('parseTool', () => {
  it('accepts the tools of the window only', () => {
    expect(parseTool('treatments')).toBe('treatments');
    expect(parseTool('download')).toBe('download');
    for (const value of ['Download', 'settings', '', null, 1]) {
      expect(() => parseTool(value)).toThrow('Invalid tool.');
    }
  });
});

describe('parseDownloadOptions', () => {
  it('rebuilds well-formed options, without anything else', () => {
    const parsed = parseDownloadOptions({ ...OPTIONS, extra: 'dropped' });
    expect(parsed).toEqual(OPTIONS);
    expect(Object.keys(parsed)).toEqual(Object.keys(DEFAULT_DOWNLOAD_OPTIONS));
    expect(parseDownloadOptions(DEFAULT_DOWNLOAD_OPTIONS)).toEqual(DEFAULT_DOWNLOAD_OPTIONS);
  });

  it('leaves options the user got wrong for downloadOptionsIssue to explain', () => {
    for (const options of [
      { ...OPTIONS, template: '' },
      { ...OPTIONS, template: '   ' },
      { ...OPTIONS, template: 'C:\\Videos\\%(title)s.%(ext)s' },
      { ...OPTIONS, template: 'x'.repeat(10_000) },
      { ...OPTIONS, subtitleLanguages: '' },
    ]) {
      expect(parseDownloadOptions(options)).toEqual(options);
    }
  });

  it('rejects each malformed field', () => {
    for (const [field, value] of [
      ['folder', 'Téléchargements'],
      ['folder', 7],
      ['folder', undefined],
      ['template', null],
      ['template', 'x'.repeat(10_001)],
      ['impersonate', 'true'],
      ['impersonateTarget', 'tor'],
      ['impersonateTarget', 'Chrome'],
      ['quality', 1080],
      ['quality', '360'],
      ['container', 'webm'],
      ['audioFormat', 'flac'],
      ['noPlaylist', 1],
      ['subtitles', true],
      ['subtitles', 'burn'],
      ['subtitleLanguages', ['en']],
      ['subtitleLanguages', 'x'.repeat(10_001)],
      ['embedMetadata', null],
      ['cookiesFrom', 'netscape'],
      ['cookiesFrom', undefined],
    ] as const) {
      expect(() => parseDownloadOptions({ ...OPTIONS, [field]: value }), field).toThrow(
        'Invalid download options.',
      );
    }
    expect(() => parseDownloadOptions(null)).toThrow('Invalid download options.');
    expect(() => parseDownloadOptions([OPTIONS])).toThrow('Invalid download options.');
  });
});

describe('releaseOf', () => {
  const asset = {
    name: 'yt-dlp.exe',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe',
    size: 23_627_865,
    sha256: null,
  };

  it('gives the version, and the size of the executable for this system', () => {
    expect(releaseOf({ version: '2026.11.23', asset, checksumsUrl: null })).toEqual({
      version: '2026.11.23',
      size: 23_627_865,
    });
  });

  it('has no size when there is no executable for this system, or GitHub does not say', () => {
    expect(releaseOf({ version: '2026.11.23', asset: null, checksumsUrl: null })).toEqual({
      version: '2026.11.23',
      size: null,
    });
    const unsized = { ...asset, size: 0 };
    expect(
      releaseOf({ version: '2026.11.23', asset: unsized, checksumsUrl: null }).size,
    ).toBeNull();
  });
});

describe('YtDlpInstalls', () => {
  it('runs one install at a time', async () => {
    const installs = new YtDlpInstalls();
    let finish: (version: string) => void = () => undefined;
    const first = installs.run(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    expect(installs.busy()).toBe(true);
    await expect(installs.run(() => Promise.resolve('again'))).rejects.toThrow(
      'yt-dlp is already being updated.',
    );

    // Let the install start, then end.
    await Promise.resolve();
    finish('2026.11.23');
    await expect(first).resolves.toBe('2026.11.23');
    expect(installs.busy()).toBe(false);
    await expect(installs.run(() => Promise.resolve('again'))).resolves.toBe('again');
  });

  it('is free again after a failure, even one thrown at once', async () => {
    const installs = new YtDlpInstalls();
    await expect(
      installs.run(() => Promise.reject(new Error('Cannot reach GitHub (offline).'))),
    ).rejects.toThrow('Cannot reach GitHub (offline).');
    expect(installs.busy()).toBe(false);
    await expect(
      installs.run(() => {
        throw new Error('Thrown at once.');
      }),
    ).rejects.toThrow('Thrown at once.');
    expect(installs.busy()).toBe(false);
  });

  it('aborts the install in progress, and waits until it has stopped', async () => {
    const installs = new YtDlpInstalls();
    await expect(installs.abort()).resolves.toBeUndefined();

    const cleanedUp = vi.fn();
    const running = installs.run(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            // As installYtDlp does: its temporary file goes before it settles.
            setTimeout(() => {
              cleanedUp();
              reject(new Error('Canceled'));
            }, 20);
          });
        }),
    );
    const outcome = expect(running).rejects.toThrow('Canceled');
    // Let the install start.
    await Promise.resolve();
    await installs.abort();
    expect(cleanedUp).toHaveBeenCalledOnce();
    expect(installs.busy()).toBe(false);
    await outcome;
  });
});

describe('with files on disk', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'video-tool-ipc-'));
  const clips = path.join(root, 'Clips é');
  mkdirSync(path.join(clips, 'more'), { recursive: true });
  const clip = (name: string): string => {
    const file = path.join(clips, name);
    writeFileSync(file, '');
    return file;
  };
  const first = clip('clip 1.mp4');
  const second = clip(path.join('more', 'clip 2.MOV'));
  const notes = clip('notes.txt');

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe('addVideos', () => {
    it('adds the videos found, and counts what was ignored', async () => {
      const add = vi.fn((files: readonly string[]) => ({ added: files.length - 1, duplicates: 1 }));
      await expect(
        addVideos({ add }, [clips, notes, path.join(root, 'gone.mp4')]),
      ).resolves.toEqual({
        added: 1,
        duplicates: 1,
        ignored: 2,
        truncated: false,
      });
      expect(add).toHaveBeenCalledWith([first, second]);
    });

    it('tells when folders held more videos than one drop takes', async () => {
      vi.mocked(expandPaths).mockResolvedValueOnce({ files: [first], ignored: 0, truncated: true });
      const add = vi.fn(() => ({ added: 1, duplicates: 0 }));
      await expect(addVideos({ add }, [clips])).resolves.toEqual({
        added: 1,
        duplicates: 0,
        ignored: 0,
        truncated: true,
      });
    });

    it('leaves the queue alone when there is nothing to add', async () => {
      const add = vi.fn(() => ({ added: 0, duplicates: 0 }));
      await expect(addVideos({ add }, [notes])).resolves.toEqual({
        added: 0,
        duplicates: 0,
        ignored: 1,
        truncated: false,
      });
      expect(add).not.toHaveBeenCalled();
    });
  });

  describe('itemFilePath', () => {
    const queue = {
      sourcePath: (id: string) => ({ a: first, gone: path.join(root, 'gone.mp4') })[id] ?? null,
      outputPath: (id: string) => (id === 'a' ? second : null),
    };

    it('gives the source or the output of an item', async () => {
      await expect(itemFilePath(queue, 'a', 'source')).resolves.toBe(first);
      await expect(itemFilePath(queue, 'a', 'output')).resolves.toBe(second);
    });

    it('says why there is no file to show', async () => {
      await expect(itemFilePath(queue, 'b', 'source')).rejects.toThrow(
        'This video is no longer in the list.',
      );
      await expect(itemFilePath(queue, 'b', 'output')).rejects.toThrow(
        'This video has not been processed yet.',
      );
      await expect(itemFilePath(queue, 'gone', 'source')).rejects.toThrow(
        'gone.mp4 cannot be found: it was moved or deleted.',
      );
      await expect(itemFilePath(queue, 'a', 'thumbnail')).rejects.toThrow('Invalid file.');
    });
  });

  describe('downloadFilePath', () => {
    const downloads = {
      firstFile: (id: string) => ({ done: first, gone: path.join(root, 'gone.webm') })[id] ?? null,
    };

    it('gives the first file a download saved', async () => {
      await expect(downloadFilePath(downloads, 'done')).resolves.toBe(first);
    });

    it('says why there is no file to open', async () => {
      await expect(downloadFilePath(downloads, 'running')).rejects.toThrow(
        'Nothing was saved yet.',
      );
      await expect(downloadFilePath(downloads, 'gone')).rejects.toThrow(
        'gone.webm cannot be found: it was moved or deleted.',
      );
      await expect(downloadFilePath(downloads, '')).rejects.toThrow('Invalid id.');
    });
  });

  describe('downloadFolder', () => {
    const videos = path.join(root, 'Vidéos');

    it('uses the folder chosen, while it exists', async () => {
      await expect(downloadFolder(clips, videos)).resolves.toBe(clips);
      const gone = path.join(root, 'Unplugged drive');
      await expect(downloadFolder(gone, videos)).rejects.toThrow(
        `The folder ${gone} cannot be found: choose another one.`,
      );
      await expect(downloadFolder(notes, videos)).rejects.toThrow(
        `The folder ${notes} cannot be found: choose another one.`,
      );
      expect(existsSync(videos)).toBe(false);
    });

    it('creates the Videos folder when there is none yet', async () => {
      const fresh = path.join(root, 'New account', 'Vidéos');
      await expect(downloadFolder(null, fresh)).resolves.toBe(fresh);
      expect(statSync(fresh).isDirectory()).toBe(true);
      // Already there: left as it is.
      await expect(downloadFolder(null, fresh)).resolves.toBe(fresh);
    });

    it('says when the Videos folder cannot be created', async () => {
      // A folder cannot be created where a file stands.
      const blocked = path.join(notes, 'Vidéos');
      await expect(downloadFolder(null, blocked)).rejects.toThrow(
        `The folder ${blocked} cannot be created: choose another one.`,
      );
    });
  });

  describe('outputIssue', () => {
    it('needs an existing folder when the videos go to one', async () => {
      await expect(outputIssue({ location: 'beside', folder: null })).resolves.toBeNull();
      await expect(outputIssue({ location: 'folder', folder: clips })).resolves.toBeNull();
      await expect(outputIssue({ location: 'folder', folder: null })).resolves.toBe(
        'Choose the folder to save the videos in.',
      );
      const gone = path.join(root, 'Unplugged drive');
      await expect(outputIssue({ location: 'folder', folder: gone })).resolves.toBe(
        `The output folder ${gone} cannot be found: choose another one.`,
      );
      await expect(outputIssue({ location: 'folder', folder: notes })).resolves.not.toBeNull();
    });
  });
});

describe('FileOpenings', () => {
  it('shows the files of the launch once', () => {
    const openings = new FileOpenings(true);
    expect(openings.take()).toBe(true);
    // A reload, or a window reopened on macOS.
    expect(openings.take()).toBe(false);
    expect(new FileOpenings(false).take()).toBe(false);
  });

  it('shows files the window heard of once, and those it missed in the next page', () => {
    const openings = new FileOpenings(false);
    expect(openings.take()).toBe(false);
    // Heard of by the window, which switched to the treatments.
    openings.seen(openings.open());
    expect(openings.take()).toBe(false);
    // Opened while the window was closed, or loading before it listened.
    openings.open();
    expect(openings.take()).toBe(true);
    expect(openings.take()).toBe(false);
  });

  it('takes no word for openings that never happened', () => {
    const openings = new FileOpenings(false);
    openings.seen(5);
    openings.open();
    expect(openings.take()).toBe(true);
  });
});

describe('parseLayout', () => {
  it('takes a layout of the right shape, and refuses others', () => {
    expect(parseLayout({ treatmentsPanelWidth: 400, downloadOptionsOpen: false })).toEqual({
      treatmentsPanelWidth: 400,
      downloadOptionsOpen: false,
    });
    for (const layout of [
      null,
      {},
      { treatmentsPanelWidth: Number.NaN, downloadOptionsOpen: true },
      { treatmentsPanelWidth: '400', downloadOptionsOpen: true },
      { treatmentsPanelWidth: 400, downloadOptionsOpen: 'yes' },
    ]) {
      expect(() => parseLayout(layout)).toThrow('Invalid layout.');
    }
  });

  it('takes the layout in a settings patch, but never the zoom', () => {
    const layout = { treatmentsPanelWidth: 300, downloadOptionsOpen: true };
    expect(parseSettingsPatch({ layout })).toEqual({ layout });
    expect(() => parseSettingsPatch({ zoomLevel: 2 })).toThrow('Invalid settings.');
  });
});
