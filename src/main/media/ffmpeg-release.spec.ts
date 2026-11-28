import { FFMPEG_RELEASES_URL } from '@shared/ffmpeg-version';
import { describe, expect, it } from 'vitest';
import { latestFfmpegRelease } from './ffmpeg-release';

describe('latestFfmpegRelease', () => {
  it('reads the newest release from the index on ffmpeg.org', async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const latest = await latestFfmpegRelease((url, init) => {
      requests.push({ url, init });
      return Promise.resolve(
        new Response('<a href="ffmpeg-8.0.tar.xz">…</a> <a href="ffmpeg-8.0.1.tar.xz">…</a>'),
      );
    });
    expect(latest).toBe('8.0.1');
    expect(requests.map(({ url }) => url)).toEqual([FFMPEG_RELEASES_URL]);
    // Times out rather than leaving the check waiting on a dead connection.
    expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('says when ffmpeg.org cannot be reached, or does not answer with the index', async () => {
    await expect(
      latestFfmpegRelease(() => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'))),
    ).rejects.toThrow('Cannot reach ffmpeg.org (net::ERR_INTERNET_DISCONNECTED).');
    await expect(
      latestFfmpegRelease(() => Promise.resolve(new Response('Busy', { status: 503 }))),
    ).rejects.toThrow('Cannot reach ffmpeg.org (HTTP 503).');
    await expect(
      latestFfmpegRelease(() => Promise.resolve(new Response('<html>Moved</html>'))),
    ).rejects.toThrow('ffmpeg.org lists no release.');
  });
});
