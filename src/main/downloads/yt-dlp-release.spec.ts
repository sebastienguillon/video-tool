import type { InstallProgress } from '@shared/model';
import { createHash, randomBytes } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanceledError } from '../media/runner';
import { ytDlpExecutableName } from './yt-dlp';
import type { Fetch, InstallOptions } from './yt-dlp-release';
import {
  installYtDlp,
  latestYtDlpRelease,
  releaseAssetName,
  removeUnfinishedInstalls,
  YT_DLP_LATEST_RELEASE_URL,
} from './yt-dlp-release';

const DOWNLOADS = 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23';
const SUMS_URL = `${DOWNLOADS}/SHA2-256SUMS`;
const RATE_LIMITED =
  'GitHub refused the check: too many requests from this network. Try again in an hour.';

/** The executable for this system, under test: its bytes, in chunks, and their SHA-256. */
const CHUNKS = [randomBytes(1000), randomBytes(1000), randomBytes(500)];
const BINARY = Buffer.concat(CHUNKS);
const SHA256 = createHash('sha256').update(BINARY).digest('hex');
const PLATFORM = process.platform;
const ARCH = 'x64';
const ASSET = releaseAssetName(PLATFORM, ARCH) ?? 'yt-dlp_linux';

interface AssetFixture {
  readonly name?: unknown;
  readonly browser_download_url?: unknown;
  readonly size?: unknown;
  readonly digest?: unknown;
}

const asset = (
  name: string,
  digest: string | null = SHA256,
  size = BINARY.length,
): AssetFixture => ({
  name,
  browser_download_url: `${DOWNLOADS}/${name}`,
  size,
  ...(digest === null ? {} : { digest: `sha256:${digest}` }),
});

/** Shaped like GitHub's answer, with fewer fields. */
const release = (assets: readonly AssetFixture[] = [asset(ASSET)]): Record<string, unknown> => ({
  url: 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/123',
  tag_name: '2026.11.23',
  name: 'yt-dlp 2026.11.23',
  draft: false,
  prerelease: false,
  assets: [asset('SHA2-256SUMS', 'a'.repeat(64), 1200), ...assets],
});

interface FetchCall {
  readonly url: string;
  readonly init: RequestInit;
}

interface GitHubOptions {
  /** The release description, or a status GitHub answers with. */
  readonly release?: Record<string, unknown> | number;
  /** The contents of SHA2-256SUMS. */
  readonly sums?: string;
  /** Status of the executable's download. */
  readonly binaryStatus?: number;
  readonly chunks?: readonly Buffer[];
  /** Before each chunk is sent. */
  readonly chunkDelayMs?: number;
  /** Called as chunk `index` is sent. */
  readonly onChunk?: (index: number) => void;
}

/** GitHub, its API and its downloads, as `fetch` reaches them; aborted as fetch is. */
function gitHub(options: GitHubOptions = {}): { fetch: Fetch; requests: FetchCall[] } {
  const requests: FetchCall[] = [];
  const fetch: Fetch = (url, init) => {
    requests.push({ url, init });
    const signal = init.signal ?? null;
    if (signal?.aborted === true) {
      return Promise.reject(signal.reason as Error);
    }
    if (url === YT_DLP_LATEST_RELEASE_URL) {
      const answer = options.release ?? release();
      return Promise.resolve(
        typeof answer === 'number'
          ? new Response('{"message": "API rate limit exceeded"}', { status: answer })
          : Response.json(answer),
      );
    }
    if (url === SUMS_URL) {
      return Promise.resolve(new Response(options.sums ?? ''));
    }
    if (url.startsWith(DOWNLOADS)) {
      if (options.binaryStatus !== undefined) {
        return Promise.resolve(new Response('Not Found', { status: options.binaryStatus }));
      }
      const chunks = options.chunks ?? CHUNKS;
      let index = 0;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          signal?.addEventListener('abort', () => {
            controller.error(signal.reason);
          });
        },
        async pull(controller) {
          if (options.chunkDelayMs !== undefined) {
            await new Promise((resolve) => setTimeout(resolve, options.chunkDelayMs));
          }
          const chunk = chunks[index];
          if (chunk === undefined) {
            controller.close();
            return;
          }
          options.onChunk?.(index);
          index++;
          controller.enqueue(new Uint8Array(chunk));
        },
      });
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      return Promise.resolve(new Response(body, { headers: { 'content-length': String(length) } }));
    }
    return Promise.resolve(new Response('Not Found', { status: 404 }));
  };
  return { fetch, requests };
}

describe('releaseAssetName', () => {
  it('names the executable yt-dlp publishes for each system and processor', () => {
    expect(releaseAssetName('win32', 'x64')).toBe('yt-dlp.exe');
    expect(releaseAssetName('win32', 'ia32')).toBe('yt-dlp_x86.exe');
    expect(releaseAssetName('win32', 'arm64')).toBe('yt-dlp_arm64.exe');
    expect(releaseAssetName('darwin', 'x64')).toBe('yt-dlp_macos');
    expect(releaseAssetName('darwin', 'arm64')).toBe('yt-dlp_macos');
    expect(releaseAssetName('linux', 'x64')).toBe('yt-dlp_linux');
    expect(releaseAssetName('linux', 'arm64')).toBe('yt-dlp_linux_aarch64');
  });

  it('names none where it publishes none', () => {
    expect(releaseAssetName('linux', 'arm')).toBeNull();
    expect(releaseAssetName('linux', 'ia32')).toBeNull();
    expect(releaseAssetName('win32', 'arm')).toBeNull();
    expect(releaseAssetName('freebsd', 'x64')).toBeNull();
    expect(releaseAssetName('linux', 'constructor')).toBeNull();
  });
});

describe('latestYtDlpRelease', () => {
  it('reads the version, the executable for this system and the checksums from GitHub', async () => {
    const { fetch, requests } = gitHub({
      release: release([asset('yt-dlp.exe', 'AB'.repeat(32)), asset('yt-dlp_linux', null)]),
    });
    expect(await latestYtDlpRelease(fetch, 'win32', 'x64')).toEqual({
      version: '2026.11.23',
      asset: {
        name: 'yt-dlp.exe',
        url: `${DOWNLOADS}/yt-dlp.exe`,
        size: BINARY.length,
        sha256: 'ab'.repeat(32),
      },
      checksumsUrl: SUMS_URL,
    });
    expect(requests.map(({ url }) => url)).toEqual([YT_DLP_LATEST_RELEASE_URL]);
    expect(requests[0]?.init.headers).toEqual({ Accept: 'application/vnd.github+json' });
    expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal);

    // Releases from before GitHub computed digests.
    expect((await latestYtDlpRelease(fetch, 'linux', 'x64')).asset?.sha256).toBeNull();
  });

  it('finds no executable for a system the release has none for', async () => {
    const { fetch } = gitHub({ release: release([asset('yt-dlp.exe')]) });
    expect(await latestYtDlpRelease(fetch, 'linux', 'arm64')).toEqual({
      version: '2026.11.23',
      asset: null,
      checksumsUrl: SUMS_URL,
    });
    expect((await latestYtDlpRelease(fetch, 'freebsd', 'x64')).asset).toBeNull();
  });

  it('passes over assets that cannot be downloaded safely', async () => {
    const { fetch } = gitHub({
      release: {
        tag_name: '2026.11.23',
        assets: [
          { ...asset('yt-dlp.exe'), browser_download_url: 'http://example.com/yt-dlp.exe' },
          { browser_download_url: `${DOWNLOADS}/nameless` },
          'yt-dlp.exe',
        ],
      },
    });
    expect(await latestYtDlpRelease(fetch, 'win32', 'x64')).toEqual({
      version: '2026.11.23',
      asset: null,
      checksumsUrl: null,
    });
  });

  it('says when GitHub cannot be reached, refuses, or lists no release', async () => {
    const failing: Fetch = () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'));
    await expect(latestYtDlpRelease(failing, 'win32', 'x64')).rejects.toThrow(
      'Cannot reach GitHub (net::ERR_INTERNET_DISCONNECTED).',
    );
    for (const status of [403, 429]) {
      await expect(
        latestYtDlpRelease(gitHub({ release: status }).fetch, 'win32', 'x64'),
      ).rejects.toThrow(RATE_LIMITED);
    }
    await expect(
      latestYtDlpRelease(gitHub({ release: 502 }).fetch, 'win32', 'x64'),
    ).rejects.toThrow('Cannot reach GitHub (HTTP 502).');
    for (const answer of [{ assets: [] }, { tag_name: ' ', assets: [] }, { tag_name: 42 }]) {
      await expect(
        latestYtDlpRelease(gitHub({ release: answer }).fetch, 'win32', 'x64'),
      ).rejects.toThrow('GitHub lists no yt-dlp release.');
    }
  });
});

describe('installYtDlp', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'video-tool-yt-dlp-install-'));
  let count = 0;
  let bin: string;
  let destination: string;
  let progress: InstallProgress[];
  let verified: string[];

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    bin = path.join(root, String(++count), 'bin');
    destination = path.join(bin, ytDlpExecutableName(PLATFORM));
    progress = [];
    verified = [];
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Installs from `fetch`; the download runs when it prints its version. */
  const install = (fetch: Fetch, options: Partial<InstallOptions> = {}): Promise<string> =>
    installYtDlp({
      fetch,
      destination,
      platform: PLATFORM,
      arch: ARCH,
      onProgress: (report) => progress.push(report),
      verify: (file) => {
        verified.push(file);
        return Promise.resolve('2026.11.23\n');
      },
      ...options,
    });

  /** A previous copy of yt-dlp, which a failed install must leave as it was. */
  const previousCopy = (): void => {
    mkdirSync(bin, { recursive: true });
    writeFileSync(destination, 'previous');
  };

  const filesInBin = (): string[] => readdirSync(bin);

  it('downloads the executable, checks it, runs it, then puts it in place', async () => {
    const { fetch, requests } = gitHub();
    expect(await install(fetch)).toBe('2026.11.23');
    expect(readFileSync(destination)).toEqual(BINARY);
    expect(filesInBin()).toEqual([path.basename(destination)]);
    expect(requests.map(({ url }) => url)).toEqual([
      YT_DLP_LATEST_RELEASE_URL,
      `${DOWNLOADS}/${ASSET}`,
    ]);
    // Under a temporary name next to it, until it is known to run.
    expect(verified).toHaveLength(1);
    expect(path.dirname(verified[0] ?? '')).toBe(bin);
    expect(path.basename(verified[0] ?? '')).toMatch(
      PLATFORM === 'win32'
        ? /^yt-dlp-[0-9a-f-]{36}\.download\.exe$/
        : /^yt-dlp-[0-9a-f-]{36}\.download$/,
    );
  });

  it.skipIf(PLATFORM === 'win32')('makes the executable executable', async () => {
    await install(gitHub().fetch);
    expect(statSync(destination).mode & 0o777).toBe(0o755);
  });

  it('replaces the previous copy', async () => {
    previousCopy();
    await install(gitHub().fetch);
    expect(readFileSync(destination)).toEqual(BINARY);
    expect(filesInBin()).toEqual([path.basename(destination)]);
  });

  it('resolves to the release when the executable prints no version', async () => {
    expect(await install(gitHub().fetch, { verify: () => Promise.resolve('\n') })).toBe(
      '2026.11.23',
    );
  });

  it('reports the progress of the download, from 0 to its whole size', async () => {
    const chunks = [randomBytes(300), randomBytes(300), randomBytes(300), randomBytes(100)];
    const sha256 = createHash('sha256').update(Buffer.concat(chunks)).digest('hex');
    const { fetch } = gitHub({
      release: release([asset(ASSET, sha256, 0)]),
      chunks,
      chunkDelayMs: 120,
    });
    await install(fetch);
    expect(progress[0]).toEqual({ receivedBytes: 0, totalBytes: 1000 });
    expect(progress.at(-1)).toEqual({ receivedBytes: 1000, totalBytes: 1000 });
    // Some in between, and only ever more.
    expect(progress.length).toBeGreaterThan(2);
    const received = progress.map(({ receivedBytes }) => receivedBytes);
    expect(received).toEqual([...received].sort((a, b) => a - b));
  });

  it('refuses a download that does not match its checksum, leaving the previous copy', async () => {
    previousCopy();
    const { fetch } = gitHub({ release: release([asset(ASSET, 'f'.repeat(64))]) });
    await expect(install(fetch)).rejects.toThrow('The yt-dlp download is damaged: try again.');
    expect(readFileSync(destination, 'utf8')).toBe('previous');
    expect(filesInBin()).toEqual([path.basename(destination)]);
    expect(verified).toEqual([]);
  });

  it('checks against SHA2-256SUMS when GitHub computed no digest', async () => {
    const sums = [
      `${'0'.repeat(64)}  yt-dlp.tar.gz`,
      `${SHA256}  ${ASSET}`,
      `${'1'.repeat(64)}  ${ASSET}.zip`,
      '',
    ].join('\n');
    const { fetch, requests } = gitHub({ release: release([asset(ASSET, null)]), sums });
    expect(await install(fetch)).toBe('2026.11.23');
    expect(readFileSync(destination)).toEqual(BINARY);
    expect(requests.map(({ url }) => url)).toEqual([
      YT_DLP_LATEST_RELEASE_URL,
      SUMS_URL,
      `${DOWNLOADS}/${ASSET}`,
    ]);

    const damaged = gitHub({
      release: release([asset(ASSET, null)]),
      sums: `${'2'.repeat(64)} *${ASSET}\n`,
    });
    await expect(install(damaged.fetch)).rejects.toThrow(
      'The yt-dlp download is damaged: try again.',
    );
    expect(readFileSync(destination)).toEqual(BINARY);
  });

  it('installs nothing without a checksum', async () => {
    const unlisted = gitHub({ release: release([asset(ASSET, null)]), sums: `${SHA256}  other\n` });
    await expect(install(unlisted.fetch)).rejects.toThrow(
      'GitHub publishes no checksum for it: not installed.',
    );
    // Without SHA2-256SUMS either; nothing is downloaded for naught.
    const { fetch, requests } = gitHub({
      release: { tag_name: '2026.11.23', assets: [asset(ASSET, null)] },
    });
    await expect(install(fetch)).rejects.toThrow(
      'GitHub publishes no checksum for it: not installed.',
    );
    expect(requests.map(({ url }) => url)).toEqual([YT_DLP_LATEST_RELEASE_URL]);
    expect(progress).toEqual([]);
  });

  it('installs nothing for a system without an executable', async () => {
    await expect(install(gitHub().fetch, { platform: 'freebsd' })).rejects.toThrow(
      'yt-dlp publishes no executable for this system.',
    );
  });

  it('removes a download that does not run, leaving the previous copy', async () => {
    previousCopy();
    const verify = (file: string): Promise<string> => {
      verified.push(file);
      return Promise.reject(new Error('spawn UNKNOWN'));
    };
    await expect(install(gitHub().fetch, { verify })).rejects.toThrow(
      'The downloaded yt-dlp does not run: try again.',
    );
    expect(verified).toHaveLength(1);
    expect(readFileSync(destination, 'utf8')).toBe('previous');
    expect(filesInBin()).toEqual([path.basename(destination)]);
  });

  it('says when the executable cannot be downloaded', async () => {
    previousCopy();
    await expect(install(gitHub({ binaryStatus: 404 }).fetch)).rejects.toThrow(
      'Cannot download yt-dlp (HTTP 404).',
    );
    expect(filesInBin()).toEqual([path.basename(destination)]);
  });

  it('stops when aborted, removing what was downloaded', async () => {
    previousCopy();
    const controller = new AbortController();
    let partial: string[] = [];
    const { fetch } = gitHub({
      chunkDelayMs: 20,
      onChunk: (index) => {
        if (index === 2) {
          partial = filesInBin();
          controller.abort();
        }
      },
    });
    await expect(install(fetch, { signal: controller.signal })).rejects.toBeInstanceOf(
      CanceledError,
    );
    expect(partial).toHaveLength(2);
    expect(readFileSync(destination, 'utf8')).toBe('previous');
    expect(filesInBin()).toEqual([path.basename(destination)]);
    expect(verified).toEqual([]);
  });

  it('stops when aborted before it starts, or while the download runs', async () => {
    const before = new AbortController();
    before.abort();
    await expect(install(gitHub().fetch, { signal: before.signal })).rejects.toBeInstanceOf(
      CanceledError,
    );

    const during = new AbortController();
    const verify = (): Promise<string> => {
      during.abort();
      return Promise.resolve('2026.11.23');
    };
    await expect(install(gitHub().fetch, { signal: during.signal, verify })).rejects.toBeInstanceOf(
      CanceledError,
    );
    expect(filesInBin()).toEqual([]);
  });
});

describe('removeUnfinishedInstalls', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'video-tool-unfinished-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('deletes the downloads an install left, and nothing else', async () => {
    const dir = path.join(root, 'bin');
    mkdirSync(dir);
    const left = [
      'yt-dlp-0f8fad5b-d9cb-469f-a165-70867728950e.download.exe',
      'yt-dlp-7c9e6679-7425-40de-944b-e07fc1f90ae7.download',
    ];
    const kept = ['yt-dlp.exe', 'yt-dlp', 'yt-dlp-notes.download', 'other.download.exe'];
    for (const name of [...left, ...kept]) {
      writeFileSync(path.join(dir, name), 'x');
    }
    await removeUnfinishedInstalls(dir);
    expect(readdirSync(dir).sort()).toEqual([...kept].sort());
  });

  it('does nothing without the folder', async () => {
    await expect(removeUnfinishedInstalls(path.join(root, 'missing'))).resolves.toBeUndefined();
  });
});
