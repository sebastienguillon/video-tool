import { createLogger } from '@shared/log';
import type { InstallProgress } from '@shared/model';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { errorMessage, execTool } from '../media/exec';
import { CanceledError } from '../media/runner';
import type { YtDlpWorkspace } from './yt-dlp';

const log = createLogger('yt-dlp-release');

/** GitHub's description of the latest yt-dlp release: its version and the files published with it. */
export const YT_DLP_LATEST_RELEASE_URL =
  'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';

/** Electron's `net.fetch`, which follows the system's proxy; replaced in tests. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The release description weighs a few dozen kilobytes: room for a slow connection. */
const CHECK_TIMEOUT_MS = 20_000;
/** The executable weighs a few dozen megabytes: room for a slow connection, not a stalled one. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
/** Progress is reported at most this often, then once more at the end. */
const PROGRESS_INTERVAL_MS = 100;
/** How long the downloaded executable may take to print its version (see `PROBE_TIMEOUT_MS`). */
const VERIFY_TIMEOUT_MS = 60_000;
/** The asset that lists the SHA-256 of every other one, as `<hex>  <name>` lines. */
const CHECKSUMS_ASSET = 'SHA2-256SUMS';
/** Attempts at renaming the download over the previous copy (about 3 s in all, see `renameWithRetries`). */
const RENAME_ATTEMPTS = 8;

const RATE_LIMITED =
  'GitHub refused the check: too many requests from this network. Try again in an hour.';

/**
 * The executable yt-dlp publishes for a system and processor (`process.platform`, `process.arch`):
 * standalone, Python included. `null` where it publishes none: then only an install of the user's
 * own (pip, a package manager) can be used.
 */
export function releaseAssetName(platform: NodeJS.Platform, arch: string): string | null {
  // A universal executable, for Intel and Apple processors alike.
  return platform === 'darwin' ? 'yt-dlp_macos' : (ASSETS.get(`${platform}-${arch}`) ?? null);
}

/** By `<platform>-<arch>`, macOS aside. */
const ASSETS: ReadonlyMap<string, string> = new Map([
  ['win32-x64', 'yt-dlp.exe'],
  ['win32-ia32', 'yt-dlp_x86.exe'],
  ['win32-arm64', 'yt-dlp_arm64.exe'],
  ['linux-x64', 'yt-dlp_linux'],
  ['linux-arm64', 'yt-dlp_linux_aarch64'],
]);

/** A file published with a release. */
export interface ReleaseAsset {
  readonly name: string;
  /** Where to download it; GitHub redirects to its storage. */
  readonly url: string;
  /** In bytes; `0` when GitHub does not say. */
  readonly size: number;
  /** Lowercase hex, as GitHub computed it (`digest`); `null` for releases it did not compute it for. */
  readonly sha256: string | null;
}

export interface LatestRelease {
  /** `2026.11.23`. */
  readonly version: string;
  /** The executable for the system asked for; `null` when the release has none for it. */
  readonly asset: ReleaseAsset | null;
  /** URL of SHA2-256SUMS, which lists the SHA-256 of every asset; `null` when it is missing. */
  readonly checksumsUrl: string | null;
}

/**
 * The latest yt-dlp release, as GitHub lists it, with what Video Tool would install for this
 * system. Asked for only when the user checks for updates, or installs. Rejects with a message
 * meant for the user.
 */
export function latestYtDlpRelease(
  fetch: Fetch,
  platform: NodeJS.Platform,
  arch: string,
): Promise<LatestRelease> {
  return fetchRelease(fetch, platform, arch, null);
}

export interface InstallOptions {
  readonly fetch: Fetch;
  /** The managed executable to create or replace, e.g. `<userData>/bin/yt-dlp.exe`. */
  readonly destination: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly signal?: AbortSignal;
  readonly onProgress: (progress: InstallProgress) => void;
  /** Runs the downloaded file with `--version`, resolving to what it prints; replaced in tests. */
  readonly verify?: (file: string) => Promise<string>;
  /**
   * Where the downloaded yt-dlp runs to be checked: its temporary files go there, not in the
   * system's temporary folder, where a check stopped midway would leave them.
   */
  readonly workspace?: YtDlpWorkspace;
}

/**
 * Installs the latest yt-dlp release as Video Tool's own copy. The executable is downloaded next to
 * `destination` under a temporary name, checked against the SHA-256 that GitHub publishes for it,
 * run once to make sure it starts, then renamed over `destination`: until then, the previous copy
 * is left as it was, and whatever fails removes the temporary file. Rejects with a message meant
 * for the user, or with `CanceledError` when `signal` aborts it.
 *
 * Resolves to the version installed.
 */
export async function installYtDlp(options: InstallOptions): Promise<string> {
  const { fetch, destination, platform, arch, onProgress } = options;
  const signal = options.signal ?? null;
  let temporary: string | null = null;
  try {
    const release = await fetchRelease(fetch, platform, arch, signal);
    const asset = release.asset;
    if (asset === null) {
      throw new Error('yt-dlp publishes no executable for this system.');
    }
    // Known before the download, so that nothing is downloaded for naught.
    const expected =
      asset.sha256 ?? (await publishedChecksum(fetch, release.checksumsUrl, asset.name, signal));
    if (expected === null) {
      throw new Error('GitHub publishes no checksum for it: not installed.');
    }
    const dir = path.dirname(destination);
    await mkdir(dir, { recursive: true });
    temporary = path.join(
      dir,
      `yt-dlp-${randomUUID()}.download${platform === 'win32' ? '.exe' : ''}`,
    );
    const sha256 = await download(fetch, asset, temporary, signal, onProgress);
    if (sha256 !== expected) {
      log.warn(`${asset.name}: SHA-256 ${sha256} instead of ${expected}`);
      throw new Error('The yt-dlp download is damaged: try again.');
    }
    if (platform !== 'win32') {
      await chmod(temporary, 0o755);
    }
    const version = (await verifyDownload(options, temporary, signal)) ?? release.version;
    signal?.throwIfAborted();
    try {
      await renameWithRetries(temporary, destination);
    } catch (error) {
      throw new Error(`Cannot install yt-dlp in ${dir} (${errorMessage(error)}).`, {
        cause: error,
      });
    }
    log.info(`Installed yt-dlp ${version} at ${destination}`);
    return version;
  } catch (error) {
    if (temporary !== null) {
      await removeTemporary(temporary);
    }
    throw signal?.aborted === true ? new CanceledError() : error;
  }
}

/** The temporary name of an executable being downloaded by `installYtDlp`. */
const TEMPORARY_NAME = /^yt-dlp-[\da-f-]{36}\.download(?:\.exe)?$/i;

/**
 * Deletes the downloads an install left in `dir` when the app could not finish it: it crashed, or
 * Windows ended the session meanwhile. Only at launch, when no install runs. Failures are logged.
 */
export async function removeUnfinishedInstalls(dir: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    // No folder yet: no install ever started.
    return;
  }
  await Promise.all(
    names
      .filter((name) => TEMPORARY_NAME.test(name))
      .map((name) => removeTemporary(path.join(dir, name))),
  );
}

/** Deletes a download that was not installed. Windows may hold it a moment after it ran. */
async function removeTemporary(file: string): Promise<void> {
  try {
    await rm(file, { force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    log.warn(`Cannot delete ${file}:`, errorMessage(error));
  }
}

async function fetchRelease(
  fetch: Fetch,
  platform: NodeJS.Platform,
  arch: string,
  signal: AbortSignal | null,
): Promise<LatestRelease> {
  let data: unknown;
  let refused = false;
  try {
    const response = await fetch(YT_DLP_LATEST_RELEASE_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: withTimeout(signal, CHECK_TIMEOUT_MS),
    });
    // Anonymous requests to GitHub's API are limited to 60 an hour for each address: an office
    // behind a single one may run out.
    refused = response.status === 403 || response.status === 429;
    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)}`);
    }
    data = await response.json();
  } catch (error) {
    if (signal?.aborted === true) {
      throw error;
    }
    throw new Error(refused ? RATE_LIMITED : `Cannot reach GitHub (${errorMessage(error)}).`, {
      cause: error,
    });
  }
  const { tag_name: tag, assets } = fields(data);
  if (typeof tag !== 'string' || tag.trim() === '') {
    throw new Error('GitHub lists no yt-dlp release.');
  }
  const listed = Array.isArray(assets) ? (assets as unknown[]).map(toAsset) : [];
  const name = releaseAssetName(platform, arch);
  return {
    version: tag.trim(),
    asset: listed.find((asset) => asset?.name === name) ?? null,
    checksumsUrl: listed.find((asset) => asset?.name === CHECKSUMS_ASSET)?.url ?? null,
  };
}

/** An entry of a release's `assets`; `null` without a name and an HTTPS link. */
function toAsset(value: unknown): ReleaseAsset | null {
  const { name, browser_download_url: url, size, digest } = fields(value);
  if (typeof name !== 'string' || typeof url !== 'string' || !url.startsWith('https://')) {
    return null;
  }
  const sha256 = typeof digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(digest)?.[1] : null;
  return {
    name,
    url,
    size: typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? size : 0,
    sha256: sha256?.toLowerCase() ?? null,
  };
}

/**
 * The SHA-256 of `name` in the release's SHA2-256SUMS, for releases older than GitHub's own
 * digests; `null` when there is no such file, or it does not list `name`.
 */
async function publishedChecksum(
  fetch: Fetch,
  url: string | null,
  name: string,
  signal: AbortSignal | null,
): Promise<string | null> {
  if (url === null) {
    return null;
  }
  let text: string;
  try {
    const response = await fetch(url, { signal: withTimeout(signal, CHECK_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)}`);
    }
    text = await response.text();
  } catch (error) {
    if (signal?.aborted === true) {
      throw error;
    }
    throw new Error(`Cannot reach GitHub (${errorMessage(error)}).`, { cause: error });
  }
  for (const line of text.split(/\r?\n/)) {
    // `*` marks a file hashed in binary mode, as `sha256sum -b` writes it.
    const match = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (match?.[2] === name) {
      return match[1]?.toLowerCase() ?? null;
    }
  }
  return null;
}

/**
 * Streams `asset` into `file`, hashing it on the way, and resolves to its SHA-256 (lowercase hex).
 * Fails past `DOWNLOAD_TIMEOUT_MS` in all.
 */
async function download(
  fetch: Fetch,
  asset: ReleaseAsset,
  file: string,
  signal: AbortSignal | null,
  onProgress: (progress: InstallProgress) => void,
): Promise<string> {
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const combined = signal === null ? timeout : AbortSignal.any([signal, timeout]);
  const hash = createHash('sha256');
  try {
    const response = await fetch(asset.url, { signal: combined });
    if (!response.ok || response.body === null) {
      throw new Error(`HTTP ${String(response.status)}`);
    }
    // The length of what is sent, else the size GitHub lists.
    const sent = Number(response.headers.get('content-length'));
    const size = Number.isSafeInteger(sent) && sent > 0 ? sent : asset.size;
    const totalBytes = size > 0 ? size : null;
    let receivedBytes = 0;
    let reportedAt = Date.now();
    onProgress({ receivedBytes, totalBytes });
    await pipeline(
      Readable.fromWeb(response.body),
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          receivedBytes += chunk.length;
          if (Date.now() - reportedAt >= PROGRESS_INTERVAL_MS) {
            reportedAt = Date.now();
            onProgress({ receivedBytes, totalBytes });
          }
          yield chunk;
        }
      },
      createWriteStream(file),
      { signal: combined },
    );
    onProgress({ receivedBytes, totalBytes: totalBytes ?? receivedBytes });
  } catch (error) {
    if (signal?.aborted === true) {
      throw error;
    }
    if (timeout.aborted) {
      throw new Error('The yt-dlp download took more than 10 minutes: try again.', {
        cause: error,
      });
    }
    throw new Error(`Cannot download yt-dlp (${errorMessage(error)}).`, { cause: error });
  }
  return hash.digest('hex');
}

/**
 * Runs the downloaded file once: one that does not start (blocked, damaged) is not installed.
 * Resolves to the version it prints; `null` when it prints none.
 */
async function verifyDownload(
  options: InstallOptions,
  file: string,
  signal: AbortSignal | null,
): Promise<string | null> {
  let output: string;
  try {
    output = await (options.verify ?? defaultVerify(signal, options.workspace ?? null))(file);
  } catch (error) {
    if (signal?.aborted === true) {
      throw error;
    }
    log.warn(`Cannot run ${file}:`, errorMessage(error));
    throw new Error('The downloaded yt-dlp does not run: try again.', { cause: error });
  }
  return (
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line !== '') ?? null
  );
}

function defaultVerify(
  signal: AbortSignal | null,
  workspace: YtDlpWorkspace | null,
): (file: string) => Promise<string> {
  return async (file) =>
    (
      await execTool(file, ['--version'], {
        timeoutMs: VERIFY_TIMEOUT_MS,
        ...(signal === null ? {} : { signal }),
        ...(workspace === null ? {} : { cwd: workspace.cwd, env: workspace.env }),
      })
    ).stdout.toString('utf8');
}

/**
 * Renames, trying again a few times on the errors of a file held open: on Windows an antivirus
 * may scan the new executable, or the previous one, for a moment.
 */
async function renameWithRetries(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      if (
        attempt === RENAME_ATTEMPTS ||
        (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')
      ) {
        throw error;
      }
      await delay(attempt * 100);
    }
  }
}

/** `signal`, if any, and a timeout. */
function withTimeout(signal: AbortSignal | null, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === null ? timeout : AbortSignal.any([signal, timeout]);
}

function fields(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}
