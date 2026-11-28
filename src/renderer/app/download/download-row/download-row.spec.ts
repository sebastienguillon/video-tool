import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { DownloadItem, DownloadState } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { downloadItem, FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { DownloadRow } from './download-row';

const VIDEOS = 'C:\\Users\\Sébastien\\Videos';
const URL = 'https://www.youtube.com/watch?v=zoo';

describe('DownloadRow', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<DownloadRow>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  const show = async (item: DownloadItem): Promise<void> => {
    fixture = TestBed.createComponent(DownloadRow);
    host = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('item', item);
    await settle();
    await fixture.whenStable();
  };
  const inState = (state: DownloadState, title: string | null = 'Me at the zoo'): DownloadItem =>
    downloadItem('zoo', { title, state });
  const running = (
    overrides: Partial<Extract<DownloadState, { kind: 'running' }>> = {},
  ): DownloadState => ({
    kind: 'running',
    phase: 'downloading',
    progress: 0.42,
    speed: 3_100_000,
    etaSec: 80,
    entry: null,
    ...overrides,
  });
  const status = (): string => text(host.querySelector('.state .status'));
  /** The labels of the action buttons, in order. */
  const actions = (): (string | null)[] =>
    [...host.querySelectorAll('.actions button')].map((button) =>
      button.getAttribute('aria-label'),
    );
  const button = (label: string): HTMLButtonElement | null =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const bar = (): Element | null => host.querySelector('[role="progressbar"]');

  it('shows the link until yt-dlp gives the title, then the title over the link', async () => {
    await show(inState({ kind: 'queued' }, null));
    expect(text(host.querySelector('.name'))).toBe(URL);
    expect(host.querySelector('.detail')).toBeNull();

    await show(inState({ kind: 'queued' }));
    const name = host.querySelector('.name');
    expect(text(name)).toBe('Me at the zoo');
    expect(name?.getAttribute('title')).toBe(URL);
    expect(text(host.querySelector('.detail'))).toBe(URL);
  });

  it('waits its turn, and can be canceled', async () => {
    await show(inState({ kind: 'queued' }));
    expect(status()).toBe('Waiting');
    expect(actions()).toEqual(['Cancel Me at the zoo']);
    expect(button('Cancel Me at the zoo')?.getAttribute('title')).toBe('Cancel');
    button('Cancel Me at the zoo')?.click();
    expect(desktop.callsTo('cancelDownloads')).toEqual([[['zoo']]]);
  });

  it('follows the download of a file', async () => {
    await show(inState(running()));
    expect(status()).toBe('42% · 3.1 MB/s · 1:20 left');
    expect(bar()?.getAttribute('aria-valuenow')).toBe('42');
    expect(bar()?.getAttribute('aria-label')).toBe('Downloading Me at the zoo');
    expect(bar()?.classList).not.toContain('indeterminate');
    expect(actions()).toEqual(['Cancel Me at the zoo']);
  });

  it('counts the videos of a playlist', async () => {
    await show(inState(running({ entry: { index: 3, count: 12 } })));
    expect(status()).toBe('Video 3 of 12 · 42% · 3.1 MB/s · 1:20 left');
  });

  it('slides while it does not know how far it is', async () => {
    await show(inState(running({ phase: 'starting', progress: null, speed: null, etaSec: null })));
    expect(status()).toBe('Starting…');
    expect(bar()?.classList).toContain('indeterminate');
    expect(bar()?.hasAttribute('aria-valuenow')).toBe(false);

    await show(inState(running({ phase: 'processing', progress: null })));
    expect(status()).toBe('Processing…');
    expect(bar()?.classList).toContain('indeterminate');

    await show(inState(running({ progress: null, etaSec: null })));
    expect(status()).toBe('3.1 MB/s');
    expect(bar()?.classList).toContain('indeterminate');
  });

  it('names the file saved, and opens it or shows it in the file manager', async () => {
    await show(inState({ kind: 'done', files: [`${VIDEOS}\\Me at the zoo.mp4`] }));
    expect(status()).toBe('Saved');
    expect(host.querySelector('.state .status')?.classList).toContain('done');
    const detail = host.querySelector('.detail');
    expect(text(detail)).toBe('Me at the zoo.mp4');
    expect(detail?.getAttribute('title')).toBe(`${VIDEOS}\\Me at the zoo.mp4`);
    expect(actions()).toEqual([
      'Open Me at the zoo',
      'Show in Explorer: Me at the zoo',
      'Remove Me at the zoo from the list',
    ]);
    expect(button('Show in Explorer: Me at the zoo')?.getAttribute('title')).toBe(
      'Show in Explorer',
    );

    button('Open Me at the zoo')?.click();
    button('Show in Explorer: Me at the zoo')?.click();
    expect(desktop.callsTo('openDownload')).toEqual([['zoo']]);
    expect(desktop.callsTo('revealDownload')).toEqual([['zoo']]);
  });

  it('counts the files of a playlist, saved in its folder', async () => {
    const files = Array.from({ length: 12 }, (_, index) => `${VIDEOS}\\${index + 1}.mp4`);
    await show(inState({ kind: 'done', files }));
    expect(status()).toBe('Saved 12 files');
    expect(text(host.querySelector('.detail'))).toBe(VIDEOS);
  });

  it('says when nothing was downloaded, and offers no file to open', async () => {
    await show(inState({ kind: 'done', files: [] }));
    expect(status()).toBe('Nothing was downloaded');
    expect(actions()).toEqual([
      'Show in Explorer: Me at the zoo',
      'Remove Me at the zoo from the list',
    ]);
  });

  it('says why it failed, and what it saved before', async () => {
    await show(inState({ kind: 'failed', message: 'Video unavailable.', files: [] }));
    expect(status()).toBe('Failed');
    expect(text(host.querySelector('.message.error-text'))).toBe('Video unavailable.');
    expect(actions()).toEqual(['Retry Me at the zoo', 'Remove Me at the zoo from the list']);

    await show(
      inState({
        kind: 'failed',
        message: 'Video unavailable.',
        files: [`${VIDEOS}\\1.mp4`, `${VIDEOS}\\2.mp4`],
      }),
    );
    expect([...host.querySelectorAll('.text > span')].map(text).slice(2)).toEqual([
      'Video unavailable.',
      '2 files saved',
    ]);
  });

  it('downloads a failed or canceled one again', async () => {
    await show(inState({ kind: 'canceled' }));
    expect(status()).toBe('Canceled');
    expect(actions()).toEqual(['Retry Me at the zoo', 'Remove Me at the zoo from the list']);
    let focusRequests = 0;
    fixture.componentInstance.rowFocusRequested.subscribe(() => focusRequests++);
    button('Retry Me at the zoo')?.click();
    expect(desktop.callsTo('retryDownloads')).toEqual([[['zoo']]]);
    expect(focusRequests).toBe(1);
  });

  it('leaves its removal to the list', async () => {
    await show(inState({ kind: 'canceled' }));
    let removals = 0;
    fixture.componentInstance.removeRequested.subscribe(() => removals++);
    button('Remove Me at the zoo from the list')?.click();
    expect(removals).toBe(1);
    expect(desktop.callsTo('removeDownloads')).toEqual([]);
  });
});
