import { TestBed } from '@angular/core/testing';
import type { DownloadItem, DownloadState } from '@shared/model';
import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import { downloadItem, FakeDesktop, settle } from '../testing/fake-desktop';
import { DESKTOP } from './desktop';
import { downloadName, DownloadsStore } from './downloads-store';
import { SettingsStore } from './settings-store';

const running = (progress: number | null): Extract<DownloadState, { kind: 'running' }> => ({
  kind: 'running',
  phase: 'downloading',
  progress,
  speed: 3_100_000,
  etaSec: 80,
  entry: { index: 3, count: 12 },
});

describe('DownloadsStore', () => {
  let desktop: FakeDesktop;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  const create = async (): Promise<DownloadsStore> => {
    const store = TestBed.inject(DownloadsStore);
    await settle();
    return store;
  };
  const ids = (store: DownloadsStore): string[] => store.items().map((item) => item.id);
  const refusal = (message: string): Promise<never> =>
    Promise.reject(new Error(`Error invoking remote method 'downloads:x': Error: ${message}`));

  it('lists the downloads, then follows the changes', async () => {
    desktop.downloads = [downloadItem('a')];
    const store = await create();
    expect(ids(store)).toEqual(['a']);

    desktop.emitDownloads([downloadItem('a'), downloadItem('b')]);
    expect(ids(store)).toEqual(['a', 'b']);
  });

  it('ignores an initial listing that a change overtook', async () => {
    const listing = Promise.withResolvers<readonly DownloadItem[]>();
    desktop.respond('listDownloads', () => listing.promise);
    const store = await create();
    desktop.emitDownloads([downloadItem('a'), downloadItem('b')]);
    listing.resolve([downloadItem('a')]);
    await settle();
    expect(ids(store)).toEqual(['a', 'b']);
  });

  it('keeps the objects of the downloads that did not change, so that their rows are not rendered again', async () => {
    const store = await create();
    const saved = { kind: 'done', files: ['C:\\Users\\Sébastien\\Videos\\a.mp4'] } as const;
    desktop.emitDownloads([
      downloadItem('a', { state: saved }),
      downloadItem('b', { state: running(0.1) }),
    ]);
    const [a, b] = store.items();

    desktop.emitDownloads([
      downloadItem('a', { state: { ...saved, files: [...saved.files] } }),
      downloadItem('b', { state: running(0.2) }),
    ]);
    expect(store.items()[0]).toBe(a);
    expect(store.items()[1]).not.toBe(b);

    const list = store.items();
    desktop.emitDownloads([
      downloadItem('a', { state: saved }),
      downloadItem('b', { state: running(0.2) }),
    ]);
    expect(store.items()).toBe(list);

    desktop.emitDownloads([
      downloadItem('a', { state: saved }),
      downloadItem('b', { state: { ...running(0.2), entry: { index: 4, count: 12 } } }),
    ]);
    expect(store.items()).not.toBe(list);
    expect(store.items()[0]).toBe(a);
  });

  it('tells busy downloads from finished ones', async () => {
    const store = await create();
    expect(store.busy()).toBe(false);
    desktop.emitDownloads([
      downloadItem('a'),
      downloadItem('b', { state: { kind: 'done', files: [] } }),
      downloadItem('c', { state: { kind: 'failed', message: 'Video unavailable.', files: [] } }),
      downloadItem('d', { state: { kind: 'canceled' } }),
    ]);
    expect(store.busy()).toBe(true);
    expect(store.finishedCount()).toBe(3);

    desktop.emitDownloads([downloadItem('b', { state: { kind: 'done', files: [] } })]);
    expect(store.busy()).toBe(false);
    expect(store.finishedCount()).toBe(1);
  });

  it('downloads a link with the options as they are now, saved or not', async () => {
    const store = await create();
    const settings = TestBed.inject(SettingsStore);
    settings.updateDownload({ quality: '720', noPlaylist: true });
    const item = await store.add('https://youtu.be/jNQXAC9IVRw');
    expect(item.url).toBe('https://youtu.be/jNQXAC9IVRw');
    expect(desktop.callsTo('addDownload')).toEqual([
      [
        'https://youtu.be/jNQXAC9IVRw',
        { ...DEFAULT_DOWNLOAD_OPTIONS, quality: '720', noPlaylist: true },
      ],
    ]);
    expect(desktop.callsTo('updateSettings')).toEqual([]);
    expect(ids(store)).toEqual(['download-1']);
  });

  it('rejects with the reason the main process gives, without its channel', async () => {
    desktop.respond('addDownload', () =>
      refusal('yt-dlp is being updated: try again once it is done.'),
    );
    const store = await create();
    await expect(store.add('https://youtu.be/a')).rejects.toThrow(
      /^yt-dlp is being updated: try again once it is done\.$/,
    );
    expect(store.notice()).toBeNull();
  });

  it('passes the actions on, and says why one failed', async () => {
    const store = await create();
    const item = downloadItem('a', { title: 'Me at the zoo' });
    await store.cancel(['a']);
    await store.cancel(null);
    await store.retry(['a']);
    await store.remove(['a']);
    await store.clear('finished');
    await store.open(item);
    await store.reveal(item);
    await store.openFolder();
    expect(desktop.calls.map(({ method, args }) => [method, ...args])).toEqual(
      expect.arrayContaining([
        ['cancelDownloads', ['a']],
        ['cancelDownloads', null],
        ['retryDownloads', ['a']],
        ['removeDownloads', ['a']],
        ['clearDownloads', 'finished'],
        ['openDownload', 'a'],
        ['revealDownload', 'a'],
        ['openDownloadFolder'],
      ]),
    );
    expect(store.notice()).toBeNull();

    desktop.respond('openDownload', () =>
      refusal('Me at the zoo.mp4 cannot be found: it was moved or deleted.'),
    );
    await store.open(item);
    expect(store.notice()).toEqual({
      text: 'Cannot open Me at the zoo: Me at the zoo.mp4 cannot be found: it was moved or deleted.',
      tone: 'error',
    });

    desktop.respond('revealDownload', () => refusal('Nothing was saved yet.'));
    await store.reveal(downloadItem('b'));
    expect(store.notice()?.text).toBe(
      'Cannot show https://www.youtube.com/watch?v=b: Nothing was saved yet.',
    );
  });

  it('keeps what is typed in the link field', async () => {
    const store = await create();
    expect(store.draft()).toBe('');
    store.draft.set('youtu.be/abc');
    expect(TestBed.inject(DownloadsStore).draft()).toBe('youtu.be/abc');
  });

  it('names a download by its title, or by its link until yt-dlp says', () => {
    expect(downloadName(downloadItem('a'))).toBe('https://www.youtube.com/watch?v=a');
    expect(downloadName(downloadItem('a', { title: 'Me at the zoo' }))).toBe('Me at the zoo');
  });
});
