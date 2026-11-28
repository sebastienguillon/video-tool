import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { YtDlpLocatorOptions } from './yt-dlp';
import {
  emptyWorkspace,
  parseImpersonateTargets,
  ytDlpExecutableName,
  ytDlpEnvironment,
  ytDlpSearchDirs,
  YtDlpLocator,
} from './yt-dlp';
import { releaseAssetName } from './yt-dlp-release';

/** As yt-dlp 2026.11.23 prints it, with curl_cffi (a few rows of it). */
const TARGETS = [
  '[info] Available impersonate targets',
  'Client          OS           Source',
  '--------------------------------------',
  'Chrome-133      Macos-15     curl_cffi',
  'Safari-17.2     Ios-17.2     curl_cffi',
  'Tor-14.5        Macos-14     curl_cffi',
  'Edge-101        Windows-10   curl_cffi',
  'Firefox-135     Macos-14     curl_cffi',
  '',
].join('\n');

/** As a yt-dlp built without curl_cffi prints it. */
const UNAVAILABLE = [
  '[info] Available impersonate targets',
  'Client          OS           Source',
  '---------------------------------------',
  'Chrome          -            curl_cffi (unavailable)',
  'Edge            -            curl_cffi (unavailable)',
  'Firefox         -            curl_cffi (unavailable)',
  'Safari          -            curl_cffi (unavailable)',
  'Tor             -            curl_cffi (unavailable)',
  '',
].join('\n');

const installable = releaseAssetName(process.platform, process.arch) !== null;

describe('parseImpersonateTargets', () => {
  it('reads the browsers of the table, in the order of the model, without Tor', () => {
    expect(parseImpersonateTargets(TARGETS)).toEqual(['chrome', 'edge', 'firefox', 'safari']);
    expect(parseImpersonateTargets(TARGETS.replaceAll('\n', '\r\n'))).toEqual([
      'chrome',
      'edge',
      'firefox',
      'safari',
    ]);
  });

  it('leaves out the rows that are unavailable', () => {
    expect(parseImpersonateTargets(UNAVAILABLE)).toEqual([]);
    expect(
      parseImpersonateTargets(
        UNAVAILABLE.replace(
          'Edge            -            curl_cffi (unavailable)',
          'Edge-101  Windows-10  curl_cffi',
        ),
      ),
    ).toEqual(['edge']);
  });

  it('reads nothing without the table, and stops where it ends', () => {
    expect(parseImpersonateTargets('')).toEqual([]);
    expect(
      parseImpersonateTargets('yt-dlp: error: no such option: --list-impersonate-targets'),
    ).toEqual([]);
    // A header without its line of dashes is not the table.
    expect(parseImpersonateTargets('Client  OS  Source\nChrome-133  Macos-15  curl_cffi')).toEqual(
      [],
    );
    expect(
      parseImpersonateTargets(
        [
          'Client  OS  Source',
          '------',
          'Edge-101  Windows-10  curl_cffi',
          '',
          'Chrome-133  Macos-15  curl_cffi',
        ].join('\n'),
      ),
    ).toEqual(['edge']);
  });
});

describe('ytDlpExecutableName', () => {
  it('has the .exe extension on Windows only', () => {
    expect(ytDlpExecutableName('win32')).toBe('yt-dlp.exe');
    expect(ytDlpExecutableName('darwin')).toBe('yt-dlp');
    expect(ytDlpExecutableName('linux')).toBe('yt-dlp');
  });
});

describe('ytDlpSearchDirs', () => {
  it('lists the PATH, then where winget, Scoop and Chocolatey install on Windows', () => {
    expect(
      ytDlpSearchDirs(
        {
          Path: 'C:\\Windows;"C:\\Program Files\\Tools";;relative\\bin; D:\\bin ',
          LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
          USERPROFILE: 'C:\\Users\\me',
          ProgramData: 'C:\\ProgramData',
        },
        'win32',
        'C:\\Users\\home',
      ),
    ).toEqual([
      'C:\\Windows',
      'C:\\Program Files\\Tools',
      'D:\\bin',
      'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links',
      'C:\\Users\\me\\scoop\\shims',
      'C:\\ProgramData\\chocolatey\\bin',
    ]);
  });

  it('falls back on the home folder when Windows variables are missing', () => {
    expect(ytDlpSearchDirs({ PATH: '', LOCALAPPDATA: ' ' }, 'win32', 'C:\\Users\\me')).toEqual([
      'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links',
      'C:\\Users\\me\\scoop\\shims',
    ]);
  });

  it('lists the PATH, then where Homebrew, the system, Snap and pipx install elsewhere', () => {
    const wellKnown = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin'];
    expect(ytDlpSearchDirs({ PATH: '/usr/bin:/bin::bin' }, 'darwin', '/Users/me')).toEqual([
      '/usr/bin',
      '/bin',
      ...wellKnown,
      '/Users/me/.local/bin',
    ]);
    // Variables are named in capitals there, and only so.
    expect(ytDlpSearchDirs({ Path: '/usr/bin' }, 'linux', '/home/me')).toEqual([
      ...wellKnown,
      '/home/me/.local/bin',
    ]);
  });
});

describe('YtDlpLocator', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'video-tool-yt-dlp-'));
  let count = 0;

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  /** A new, empty folder. */
  const folder = (name: string): string => {
    const dir = path.join(root, `${String(++count)}-${name}`);
    mkdirSync(dir);
    return dir;
  };

  /** An executable file named `name` (yt-dlp for this system by default) in `dir`. */
  const executable = (dir: string, name = ytDlpExecutableName(process.platform)): string => {
    const file = path.join(dir, name);
    writeFileSync(file, '', { mode: 0o755 });
    return file;
  };

  /**
   * Runs as yt-dlp 2026.11.23 would, recording each call as `<file> <args>`. The files of
   * `broken` do not run; `--list-impersonate-targets` fails when `targets` is `null`.
   */
  const fakeExec = (broken: readonly string[] = [], targets: string | null = TARGETS) => {
    const calls: string[] = [];
    const exec: NonNullable<YtDlpLocatorOptions['exec']> = (file, args) => {
      calls.push(`${file} ${args.join(' ')}`);
      if (broken.includes(file)) {
        return Promise.reject(new Error('spawn UNKNOWN'));
      }
      if (args[0] === '--version') {
        return Promise.resolve('2026.11.23\r\n');
      }
      return targets === null
        ? Promise.reject(new Error('yt-dlp: error: no such option: --list-impersonate-targets'))
        : Promise.resolve(targets);
    };
    return { calls, exec };
  };

  it('looks for its own copy first, then in the PATH, then in the well-known folders', async () => {
    const managedDir = path.join(folder('data'), 'bin');
    mkdirSync(managedDir);
    const onPath = folder('path');
    const wellKnown = folder('well-known');
    const { exec } = fakeExec();
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [onPath, wellKnown],
      exec,
    });

    const last = executable(wellKnown);
    expect((await locator.status()).found?.path).toBe(last);
    const first = executable(onPath);
    expect((await locator.refresh()).found?.path).toBe(first);
    const managed = executable(managedDir);
    expect(managed).toBe(locator.managedPath());
    expect(await locator.refresh()).toEqual({
      found: {
        path: managed,
        version: '2026.11.23',
        source: 'managed',
        impersonateTargets: ['chrome', 'edge', 'firefox', 'safari'],
      },
      installable,
      jsRuntime: null,
    });
  });

  it('says whether yt-dlp is installed outside Video Tool', async () => {
    const managedDir = folder('bin');
    const onPath = folder('path');
    const file = executable(onPath);
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [onPath],
      exec: fakeExec().exec,
    });
    expect((await locator.status()).found).toEqual({
      path: file,
      version: '2026.11.23',
      source: 'system',
      impersonateTargets: ['chrome', 'edge', 'firefox', 'safari'],
    });
  });

  it('passes over a yt-dlp that does not run, trying each file once', async () => {
    const managedDir = folder('bin');
    const managed = executable(managedDir);
    const onPath = folder('path');
    const file = executable(onPath);
    const { calls, exec } = fakeExec([managed]);
    // The PATH may list a folder twice, or the data folder itself.
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [managedDir, onPath, onPath],
      exec,
    });
    expect((await locator.status()).found?.path).toBe(file);
    expect(calls.filter((call) => call.endsWith('--version'))).toEqual([
      `${managed} --version`,
      `${file} --version`,
    ]);
  });

  it('finds no impersonation without the listing', async () => {
    const managedDir = folder('bin');
    executable(managedDir);
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [],
      exec: fakeExec([], null).exec,
    });
    expect((await locator.status()).found?.impersonateTargets).toEqual([]);
    const without = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [],
      exec: fakeExec([], UNAVAILABLE).exec,
    });
    expect((await without.status()).found?.impersonateTargets).toEqual([]);
  });

  it('counts only yt-dlp.exe on Windows, which runs without a shell', async () => {
    const managedDir = folder('bin');
    const scripts = folder('scripts');
    for (const name of ['yt-dlp', 'yt-dlp.cmd', 'yt-dlp.bat']) {
      executable(scripts, name);
    }
    const { exec } = fakeExec();
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [scripts],
      platform: 'win32',
      exec,
    });
    expect((await locator.status()).found).toBeNull();
    const file = executable(scripts, 'yt-dlp.exe');
    expect((await locator.refresh()).found?.path).toBe(file);
    expect(locator.managedPath()).toBe(path.join(managedDir, 'yt-dlp.exe'));
  });

  it('passes over folders, and follows symbolic links', async (context) => {
    const managedDir = folder('bin');
    mkdirSync(path.join(managedDir, ytDlpExecutableName(process.platform)));
    const links = folder('links');
    const target = executable(folder('package'));
    const link = path.join(links, ytDlpExecutableName(process.platform));
    try {
      symlinkSync(target, link, 'file');
    } catch {
      context.skip('Cannot create a symbolic link here (Windows without the privilege)');
    }
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [links],
      exec: fakeExec().exec,
    });
    expect((await locator.status()).found?.path).toBe(link);
  });

  it('says when yt-dlp is nowhere', async () => {
    const managedDir = folder('bin');
    const { calls, exec } = fakeExec();
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [folder('empty')],
      exec,
    });
    expect(await locator.status()).toEqual({ found: null, installable, jsRuntime: null });
    expect(locator.current()).toBeNull();
    expect(calls).toEqual([]);
  });

  it('searches once until asked again, and remembers what it found', async () => {
    const managedDir = folder('bin');
    const managed = executable(managedDir);
    const { calls, exec } = fakeExec();
    const locator = new YtDlpLocator({ jsRuntimeDirs: [], managedDir, searchDirs: [], exec });
    expect(locator.current()).toBeNull();
    const [first, second] = await Promise.all([locator.status(), locator.status()]);
    expect(second).toBe(first);
    expect(await locator.status()).toBe(first);
    expect(locator.current()?.path).toBe(managed);
    expect(calls).toHaveLength(2);

    rmSync(managed);
    expect((await locator.refresh()).found).toBeNull();
    expect(locator.current()).toBeNull();
    expect((await locator.status()).found).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('waits for the search in progress before searching again', async () => {
    const managedDir = folder('bin');
    const managed = executable(managedDir);
    const events: string[] = [];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let searches = 0;
    const locator = new YtDlpLocator({
      jsRuntimeDirs: [],
      managedDir,
      searchDirs: [],
      exec: async (_file, args) => {
        if (args[0] === '--version') {
          const search = ++searches;
          events.push(`start ${String(search)}`);
          if (search === 1) {
            await held;
          }
          events.push(`end ${String(search)}`);
          return `2026.11.2${String(search)}`;
        }
        return TARGETS;
      },
    });
    const first = locator.status();
    const second = locator.refresh();
    // While the second search waits, asking for the status waits for it too.
    const latest = locator.status();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(['start 1']);
    release();
    expect((await first).found?.version).toBe('2026.11.21');
    expect((await second).found?.version).toBe('2026.11.22');
    expect(await latest).toBe(await second);
    expect(events).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
    expect(locator.current()?.path).toBe(managed);
  });

  it('finds Deno where yt-dlp would, passing over one that does not run', async () => {
    const managedDir = folder('bin');
    executable(managedDir);
    const deno = process.platform === 'win32' ? 'deno.exe' : 'deno';
    const broken = executable(folder('broken'), deno);
    const working = executable(folder('deno'), deno);
    const exec: NonNullable<YtDlpLocatorOptions['exec']> = (file, args) => {
      if (file === broken) {
        return Promise.reject(new Error('spawn UNKNOWN'));
      }
      if (file === working) {
        return Promise.resolve(
          'deno 2.6.5 (stable, release, x86_64-pc-windows-msvc)\nv8 14.0\ntypescript 5.9.2\n',
        );
      }
      return args[0] === '--version' ? Promise.resolve('2026.11.23') : Promise.resolve(TARGETS);
    };
    const locator = new YtDlpLocator({
      managedDir,
      searchDirs: [],
      jsRuntimeDirs: [path.dirname(broken), path.dirname(working)],
      exec,
    });
    expect((await locator.status()).jsRuntime).toEqual({ path: working, version: '2.6.5' });
    const none = new YtDlpLocator({ managedDir, searchDirs: [], jsRuntimeDirs: [], exec });
    expect((await none.status()).jsRuntime).toBeNull();
  });
});

describe('ytDlpEnvironment', () => {
  it('adds the package-manager folders and Deno’s to the PATH, keeping the variable’s case, on Windows', () => {
    const env = {
      Path: 'C:\\Windows\\system32;C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links',
      LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
      USERPROFILE: 'C:\\Users\\me',
      ProgramData: 'C:\\ProgramData',
      TEMP: 'C:\\Users\\me\\AppData\\Local\\Temp',
    };
    expect(ytDlpEnvironment(env, 'win32', 'C:\\Users\\me', 'D:\\data\\yt-dlp-work')).toEqual({
      Path: [
        env.Path,
        'C:\\Users\\me\\scoop\\shims',
        'C:\\ProgramData\\chocolatey\\bin',
        'C:\\Users\\me\\.deno\\bin',
      ].join(';'),
      TEMP: 'D:\\data\\yt-dlp-work',
      TMP: 'D:\\data\\yt-dlp-work',
    });
  });

  it('does the same with TMPDIR on macOS and Linux, from a bare PATH', () => {
    expect(
      ytDlpEnvironment({ PATH: '/usr/bin:/bin' }, 'darwin', '/Users/me', '/data/work'),
    ).toEqual({
      PATH: [
        '/usr/bin:/bin',
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/snap/bin',
        '/Users/me/.local/bin',
        '/Users/me/.deno/bin',
      ].join(':'),
      TMPDIR: '/data/work',
    });
  });
});

describe('emptyWorkspace', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'video-tool-workspace-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('creates the folder, or empties it of what runs left', async () => {
    const dir = path.join(root, 'yt-dlp-work');
    await emptyWorkspace(dir);
    expect(readdirSync(dir)).toEqual([]);
    mkdirSync(path.join(dir, '_MEI12345', 'lib'), { recursive: true });
    writeFileSync(path.join(dir, '_MEI12345', 'lib', 'python.dll'), 'x');
    writeFileSync(path.join(dir, 'yt-dlp.conf'), '--exec "calc"');
    await emptyWorkspace(dir);
    expect(readdirSync(dir)).toEqual([]);
  });
});
