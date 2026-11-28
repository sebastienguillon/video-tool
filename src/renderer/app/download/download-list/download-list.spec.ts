import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { DownloadItem } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { downloadItem, FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { DownloadList } from './download-list';

describe('DownloadList', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<DownloadList>;
  let host: HTMLElement;

  beforeEach(async () => {
    desktop = new FakeDesktop();
    desktop.downloads = [
      downloadItem('a', { title: 'Me at the zoo', state: { kind: 'done', files: ['C:\\a.mp4'] } }),
      downloadItem('b', {
        state: {
          kind: 'running',
          phase: 'downloading',
          progress: 0.2,
          speed: null,
          etaSec: null,
          entry: null,
        },
      }),
      downloadItem('c', { state: { kind: 'failed', message: 'Video unavailable.', files: [] } }),
    ];
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    await TestBed.inject(EnvironmentStore).load();
    fixture = TestBed.createComponent(DownloadList);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  });

  afterEach(() => {
    host.remove();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('li')];
  const emit = async (items: readonly DownloadItem[]): Promise<void> => {
    desktop.emitDownloads(items);
    await render();
  };
  const press = (row: HTMLElement | undefined, key: string): void => {
    row?.focus();
    row?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  };

  it('lists the downloads as named rows, newest last', () => {
    expect(host.querySelector('ul')?.getAttribute('aria-label')).toBe('Downloads');
    expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual([
      'Me at the zoo',
      'https://www.youtube.com/watch?v=b',
      'https://www.youtube.com/watch?v=c',
    ]);
  });

  it('counts the downloads in the status line', async () => {
    expect(text(host.querySelector('.summary'))).toBe('3 downloads · 1 done · 1 failed');
    await emit([downloadItem('a')]);
    expect(text(host.querySelector('.summary'))).toBe('1 download');
  });

  it('says what to do, and where videos go, while there are none', async () => {
    await emit([]);
    expect(host.querySelector('ul')).toBeNull();
    expect([...host.querySelectorAll('.empty p')].map(text)).toEqual([
      'Paste a link, then Download.',
      'Videos are saved in C:\\Users\\Sébastien\\Videos.',
    ]);
    TestBed.inject(SettingsStore).updateDownload({ folder: 'E:\\Téléchargements' });
    await render();
    expect(text(host.querySelector('.empty .folder'))).toBe(
      'Videos are saved in E:\\Téléchargements.',
    );
    expect(text(host.querySelector('.summary'))).toBe('');
  });

  it('removes the focused row with Delete or Backspace, and focuses the next one', () => {
    press(rows()[0], 'Delete');
    expect(desktop.callsTo('removeDownloads')).toEqual([[['a']]]);
    expect(document.activeElement).toBe(rows()[1]);

    press(rows()[2], 'Backspace');
    expect(desktop.callsTo('removeDownloads')).toEqual([[['a']], [['c']]]);
    expect(document.activeElement).toBe(rows()[1]);
  });

  it('keeps a running download from Delete: it needs Cancel', () => {
    press(rows()[1], 'Delete');
    expect(desktop.callsTo('removeDownloads')).toEqual([]);
  });

  it('moves between rows with the arrow keys, Home and End', () => {
    press(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    press(rows()[1], 'End');
    expect(document.activeElement).toBe(rows()[2]);
    press(rows()[2], 'Home');
    expect(document.activeElement).toBe(rows()[0]);
    press(rows()[0], 'ArrowUp');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('removes a row from its button, moving the focus to the next one', () => {
    const remove = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Me at the zoo from the list"]',
    );
    remove?.focus();
    remove?.click();
    expect(desktop.callsTo('removeDownloads')).toEqual([[['a']]]);
    expect(document.activeElement).toBe(rows()[1]);
  });

  it('gives the focus to the row when its Retry button goes', () => {
    const retry = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Retry https://www.youtube.com/watch?v=c"]',
    );
    retry?.focus();
    retry?.click();
    expect(desktop.callsTo('retryDownloads')).toEqual([[['c']]]);
    expect(document.activeElement).toBe(rows()[2]);
  });

  it('says why an action failed in the status line', async () => {
    desktop.respond('openDownload', () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'downloads:open': Error: a.mp4 cannot be found: it was moved or deleted.",
        ),
      ),
    );
    host.querySelector<HTMLButtonElement>('button[aria-label="Open Me at the zoo"]')?.click();
    await render();
    const notice = host.querySelector('.notice');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(text(notice)).toBe(
      'Cannot open Me at the zoo: a.mp4 cannot be found: it was moved or deleted.',
    );
    expect(notice?.classList).toContain('error-text');
  });
});
