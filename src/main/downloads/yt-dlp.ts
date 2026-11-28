import { createLogger } from '@shared/log';
import type { ImpersonateTarget, JsRuntime, YtDlpInfo, YtDlpStatus } from '@shared/model';
import { IMPERSONATE_TARGETS } from '@shared/model';
import { constants, mkdirSync, readdirSync } from 'node:fs';
import { access, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { errorMessage, execTool } from '../media/exec';
import { releaseAssetName } from './yt-dlp-release';

const log = createLogger('yt-dlp');

/**
 * How long yt-dlp may take to answer. Its release executables unpack Python before they start,
 * which takes seconds, more while an antivirus scans them.
 */
const PROBE_TIMEOUT_MS = 60_000;

/** Package-manager and system folders of macOS and Linux, before `~/.local/bin` (pipx). */
const POSIX_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin'];

/** Runs a program to completion, resolving to its standard output. */
type Exec = (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;

/** Where yt-dlp runs, and with what over the app's environment (see `ytDlpEnvironment`). */
export interface YtDlpWorkspace {
  /** Its working folder, which only Video Tool writes to. */
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface YtDlpLocatorOptions {
  /** `<data folder>/bin`: where Video Tool keeps its own copy. */
  readonly managedDir: string;
  /** Where else to look, in order; defaults to `ytDlpSearchDirs(process.env, process.platform, os.homedir())`. */
  readonly searchDirs?: readonly string[];
  /** Where to look for Deno, in order; defaults to the folders of the PATH yt-dlp gets. */
  readonly jsRuntimeDirs?: readonly string[];
  readonly platform?: NodeJS.Platform;
  /** Where yt-dlp and Deno run when probed; the app's own folder and environment otherwise. */
  readonly workspace?: YtDlpWorkspace;
  /** Runs yt-dlp to probe it; replaced in tests. Defaults to `execTool` from `../media/exec`. */
  readonly exec?: Exec;
}

/**
 * Finds yt-dlp: Video Tool's own copy first, which it keeps up to date, then the PATH, then the
 * folders where package managers put it. Runs each candidate to read its version and the browsers
 * it can pass for, so that a broken install is passed over for the next one. One search runs at a
 * time; downloads use what the last one found.
 */
export class YtDlpLocator {
  private readonly managedDir: string;
  private readonly searchDirs: readonly string[];
  private readonly jsRuntimeDirs: readonly string[];
  private readonly platform: NodeJS.Platform;
  private readonly exec: Exec;
  /** The latest search, running or finished; `null` until the first one starts. */
  private search: Promise<YtDlpStatus> | null = null;
  private found: YtDlpInfo | null = null;

  constructor(options: YtDlpLocatorOptions) {
    this.managedDir = options.managedDir;
    this.platform = options.platform ?? process.platform;
    this.searchDirs =
      options.searchDirs ?? ytDlpSearchDirs(process.env, this.platform, os.homedir());
    const workspace = options.workspace;
    this.jsRuntimeDirs =
      options.jsRuntimeDirs ??
      pathDirs({ ...process.env, ...workspace?.env }, this.platform === 'win32');
    this.exec =
      options.exec ??
      (async (file, args, timeoutMs) =>
        (
          await execTool(file, args, {
            timeoutMs,
            ...(workspace === undefined ? {} : { cwd: workspace.cwd, env: workspace.env }),
          })
        ).stdout.toString('utf8'));
  }

  /** The last search's result; the first call starts the search if none ran yet, and waits for it. */
  status(): Promise<YtDlpStatus> {
    this.search ??= this.locate();
    return this.search;
  }

  /** Searches again (a search already running is waited for, then a new one runs). */
  refresh(): Promise<YtDlpStatus> {
    const previous = this.search;
    // A search never rejects: a yt-dlp that does not run counts as missing, and is logged.
    this.search = (previous ?? Promise.resolve()).then(() => this.locate());
    return this.search;
  }

  /** What the last finished search found, without waiting; `null` before or when none. */
  current(): YtDlpInfo | null {
    return this.found;
  }

  /** Where the managed copy is (whether or not it exists). */
  managedPath(): string {
    return path.join(this.managedDir, ytDlpExecutableName(this.platform));
  }

  private async locate(): Promise<YtDlpStatus> {
    const [found, jsRuntime] = await Promise.all([this.firstThatRuns(), this.findJsRuntime()]);
    this.found = found;
    return {
      found,
      installable: releaseAssetName(process.platform, process.arch) !== null,
      jsRuntime,
    };
  }

  /** Deno, as yt-dlp looks for it: the first on its PATH that runs. */
  private async findJsRuntime(): Promise<JsRuntime | null> {
    const name = this.platform === 'win32' ? 'deno.exe' : 'deno';
    for (const file of await executables(this.jsRuntimeDirs, name, this.platform)) {
      try {
        const output = await this.exec(file, ['--version'], PROBE_TIMEOUT_MS);
        // `deno 2.6.5 (stable, release, x86_64-pc-windows-msvc)`, then V8's and TypeScript's.
        const version = /^deno\s+(\S+)/i.exec(firstLine(output) ?? '')?.[1];
        if (version !== undefined) {
          return { path: file, version };
        }
      } catch (error) {
        log.warn(`Cannot run ${file}:`, errorMessage(error));
      }
    }
    return null;
  }

  private async firstThatRuns(): Promise<YtDlpInfo | null> {
    const managed = this.managedPath();
    const dirs = [this.managedDir, ...this.searchDirs];
    const candidates = await executables(dirs, ytDlpExecutableName(this.platform), this.platform);
    for (const candidate of candidates) {
      const info = await this.probe(candidate, sameFile(candidate, managed, this.platform));
      if (info !== null) {
        log.info(`Found yt-dlp ${info.version} at ${info.path}`);
        return info;
      }
    }
    log.warn(`yt-dlp not found. Searched ${dirs.join(', ')}`);
    return null;
  }

  /** `null` when it does not run: it is then passed over. */
  private async probe(file: string, managed: boolean): Promise<YtDlpInfo | null> {
    try {
      const [version, targets] = await Promise.all([
        this.exec(file, ['--version'], PROBE_TIMEOUT_MS),
        // yt-dlp older than 2024.03.10 does not know the option: it cannot impersonate at all.
        this.exec(file, ['--list-impersonate-targets'], PROBE_TIMEOUT_MS).catch(() => ''),
      ]);
      return {
        path: file,
        version: firstLine(version) ?? 'unknown',
        source: managed ? 'managed' : 'system',
        impersonateTargets: parseImpersonateTargets(targets),
      };
    } catch (error) {
      log.warn(`Cannot run ${file}:`, errorMessage(error));
      return null;
    }
  }
}

/** `yt-dlp.exe` on Windows, `yt-dlp` elsewhere. */
export function ytDlpExecutableName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
}

/**
 * The folders of the PATH, then the ones package managers install into, which an app opened from
 * the Finder, a launcher or a shortcut may lack in its PATH: winget, Scoop and Chocolatey on
 * Windows; Homebrew, the system, Snap and pipx (`~/.local/bin`) elsewhere. Relative PATH entries are
 * left out: Video Tool never runs a program found from wherever it was started.
 */
export function ytDlpSearchDirs(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string,
): string[] {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const variable = (name: string): string | undefined => envValue(env, name, windows);
  if (!windows) {
    return [...pathDirs(env, false), ...POSIX_DIRS, paths.join(home, '.local', 'bin')];
  }
  const programData = variable('ProgramData');
  return [
    ...pathDirs(env, true),
    paths.join(
      variable('LOCALAPPDATA') ?? paths.join(home, 'AppData', 'Local'),
      ...['Microsoft', 'WinGet', 'Links'],
    ),
    paths.join(variable('USERPROFILE') ?? home, 'scoop', 'shims'),
    ...(programData === undefined ? [] : [paths.join(programData, 'chocolatey', 'bin')]),
  ];
}

/** The absolute folders of `env`'s PATH, in order. */
function pathDirs(env: NodeJS.ProcessEnv, windows: boolean): string[] {
  const paths = windows ? path.win32 : path.posix;
  return (
    (envValue(env, 'PATH', windows) ?? '')
      .split(windows ? ';' : ':')
      // PATH entries may be quoted on Windows.
      .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
      .filter((dir) => dir !== '' && paths.isAbsolute(dir))
  );
}

/**
 * What yt-dlp runs with, over the app's environment `env`:
 * - a PATH that also holds the folders package managers install into, and Deno's own
 *   (`~/.deno/bin`), so that yt-dlp finds Deno, which YouTube's scripts need, and what it starts,
 *   even when the app was opened from the Finder, a launcher or a shortcut, without the shell's PATH;
 * - its temporary folder in `workDir`, where the release executables unpack Python, and leave it
 *   behind when they are stopped: Video Tool empties it at launch.
 *
 * Variables keep the case of their name in `env`: Windows would otherwise get both `Path` and `PATH`.
 */
export function ytDlpEnvironment(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string,
  workDir: string,
): Record<string, string> {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const keyOf = (name: string): string =>
    (windows
      ? Object.keys(env).find((candidate) => candidate.toUpperCase() === name.toUpperCase())
      : undefined) ?? name;
  const current = envValue(env, 'PATH', windows) ?? '';
  const listed = new Set(pathDirs(env, windows).map((dir) => fileKey(dir, platform)));
  const added = [...ytDlpSearchDirs(env, platform, home), paths.join(home, '.deno', 'bin')].filter(
    (dir) => {
      const key = fileKey(dir, platform);
      const fresh = !listed.has(key);
      listed.add(key);
      return fresh;
    },
  );
  const temporary = windows ? ['TEMP', 'TMP'] : ['TMPDIR'];
  return {
    [keyOf('PATH')]: [current, ...added].filter((part) => part !== '').join(windows ? ';' : ':'),
    ...Object.fromEntries(temporary.map((name) => [keyOf(name), workDir])),
  };
}

/**
 * Empties yt-dlp's working folder, `workDir`, of what earlier runs left in it: the copies of Python
 * that a stopped yt-dlp did not remove, say. Only at launch, before yt-dlp runs: what is there is
 * listed at once, and deleted in the background. Failures are logged.
 */
export function emptyWorkspace(workDir: string): Promise<void> {
  let names: string[];
  try {
    mkdirSync(workDir, { recursive: true });
    names = readdirSync(workDir);
  } catch (error) {
    log.warn(`Cannot prepare ${workDir}:`, errorMessage(error));
    return Promise.resolve();
  }
  return Promise.all(
    names.map((name) =>
      rm(path.join(workDir, name), { recursive: true, force: true, maxRetries: 3 }).catch(
        (error: unknown) => {
          log.warn(`Cannot delete ${path.join(workDir, name)}:`, errorMessage(error));
        },
      ),
    ),
  ).then(() => undefined);
}

/**
 * The browsers a yt-dlp can pass for, from what `yt-dlp --list-impersonate-targets` prints: the
 * rows of the table under its `Client  OS  Source` header, like `Chrome-133  Macos-15  curl_cffi`.
 * Rows whose source is `curl_cffi (unavailable)`, as a yt-dlp built without it lists them, do not
 * count. In the order of `IMPERSONATE_TARGETS`; other clients (Tor) are left out.
 */
export function parseImpersonateTargets(output: string): ImpersonateTarget[] {
  const lines = output.split(/\r?\n/);
  const header = lines.findIndex((line) => /^\s*Client\s+OS\s+Source\s*$/i.test(line));
  if (header === -1 || !/^\s*-+\s*$/.test(lines[header + 1] ?? '')) {
    return [];
  }
  const families = new Set<string>();
  for (const line of lines.slice(header + 2)) {
    const row = /^\s*(\S+)\s+\S+\s+(.+?)\s*$/.exec(line);
    if (row === null) {
      // The table ends at the first line that is not one of its rows.
      break;
    }
    const [, client = '', source = ''] = row;
    if (!/unavailable/i.test(source)) {
      families.add((client.split('-')[0] ?? '').toLowerCase());
    }
  }
  return IMPERSONATE_TARGETS.filter((target) => families.has(target));
}

/**
 * The files named `name` in `dirs`, in order, once each: executables (any file on Windows) that are
 * files, symbolic links followed, as winget's are.
 */
async function executables(
  dirs: readonly string[],
  name: string,
  platform: NodeJS.Platform,
): Promise<string[]> {
  const files: string[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    const candidate = path.resolve(dir, name);
    const key = fileKey(candidate, platform);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) {
        files.push(candidate);
      }
    } catch {
      // Not here; keep looking.
    }
  }
  return files;
}

function sameFile(a: string, b: string, platform: NodeJS.Platform): boolean {
  return fileKey(a, platform) === fileKey(b, platform);
}

/** Windows and macOS volumes ignore case by default. */
function fileKey(file: string, platform: NodeJS.Platform): string {
  const resolved = path.resolve(file).normalize('NFC');
  return platform === 'win32' || platform === 'darwin' ? resolved.toLowerCase() : resolved;
}

/**
 * A variable that is set and not blank. Windows ignores the case of their names (`Path`,
 * `ProgramData`): its `process.env` does too, but a copy of it does not.
 */
function envValue(env: NodeJS.ProcessEnv, name: string, windows: boolean): string | undefined {
  const key = windows
    ? Object.keys(env).find((candidate) => candidate.toUpperCase() === name.toUpperCase())
    : name;
  const value = key === undefined ? undefined : env[key];
  return value === undefined || value.trim() === '' ? undefined : value;
}

/** The first line that is not blank, trimmed; `null` when there is none. */
function firstLine(output: string): string | null {
  return (
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line !== '') ?? null
  );
}
