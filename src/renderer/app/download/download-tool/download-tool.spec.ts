import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import {
  downloadItem,
  environment,
  FakeDesktop,
  jsRuntime,
  settle,
  text,
  ytDlpInfo,
} from '../../testing/fake-desktop';
import { DownloadTool } from './download-tool';

interface FakeTransfer {
  readonly types: readonly string[];
  readonly getData: (type: string) => string;
  dropEffect: string;
}

describe('DownloadTool', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<DownloadTool>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  afterEach(() => {
    host.remove();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  /** As the app initializers do, then shows the tool. */
  const mount = async (): Promise<void> => {
    await TestBed.inject(SettingsStore).load();
    await TestBed.inject(EnvironmentStore).load();
    fixture = TestBed.createComponent(DownloadTool);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  };
  const field = (): HTMLInputElement => host.querySelector('#download-link') as HTMLInputElement;
  const clearFinished = (): HTMLButtonElement =>
    host.querySelector('.toolbar-actions button') as HTMLButtonElement;
  /**
   * Dispatches a drag event from `target`, carrying `data` by type. `related` is the element the
   * drag goes to (leave): `null` outside the window.
   */
  const drag = (
    type: string,
    data: Readonly<Record<string, string>>,
    target: Element | null = host.querySelector('.list, .empty'),
    related: Element | null = null,
  ): { event: Event; transfer: FakeTransfer } => {
    const transfer: FakeTransfer = {
      types: Object.keys(data),
      getData: (format) => data[format] ?? '',
      dropEffect: 'none',
    };
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: transfer });
    Object.defineProperty(event, 'relatedTarget', { value: related });
    target?.dispatchEvent(event);
    return { event, transfer };
  };

  /** The headings of the options, the command's included. */
  const headings = (): string[] =>
    [...host.querySelectorAll('main .options h2')].map((heading) => text(heading));
  const toggle = (): HTMLButtonElement =>
    host.querySelector('.options-header button') as HTMLButtonElement;

  it('shows its toolbar, then the link, its options and the downloads, without a sidebar', async () => {
    await mount();
    expect(text(host.querySelector('header.toolbar h1'))).toBe('Download');
    expect(text(clearFinished())).toBe('Clear finished');
    expect(host.querySelector('aside')).toBeNull();
    const parts = [
      ...host.querySelectorAll('main app-link-form, main .options, main app-download-list'),
    ];
    expect(parts.map((part) => part.tagName.toLowerCase())).toEqual([
      'app-link-form',
      'section',
      'app-download-list',
    ]);
    expect(headings()).toEqual([
      'Options',
      'Save to',
      'File name',
      'Quality',
      'Browser',
      'Extras',
      'Command',
    ]);
    expect(host.querySelector('.banner')).toBeNull();
  });

  it('folds the options away under their command, and keeps that for the next time', async () => {
    await mount();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(text(toggle())).toBe('Hide');
    toggle().click();
    await render();
    expect(headings()).toEqual(['Options', 'Command']);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(text(toggle())).toBe('Show');
    expect(desktop.callsTo('updateSettings')).toEqual([
      [{ layout: { treatmentsPanelWidth: 340, downloadOptionsOpen: false } }],
    ]);
    toggle().click();
    await render();
    expect(headings()).toHaveLength(7);
  });

  it('opens with the options folded when they were left so', async () => {
    desktop.settings = {
      ...desktop.settings,
      layout: { ...desktop.settings.layout, downloadOptionsOpen: false },
    };
    await mount();
    expect(headings()).toEqual(['Options', 'Command']);
  });

  it('gives the focus to the link field when it opens', async () => {
    await mount();
    expect(document.activeElement).toBe(field());
  });

  it('clears the finished downloads, then focuses the link field', async () => {
    desktop.downloads = [downloadItem('a')];
    await mount();
    expect(clearFinished().disabled).toBe(true);

    desktop.emitDownloads([downloadItem('a'), downloadItem('b', { state: { kind: 'canceled' } })]);
    await render();
    expect(clearFinished().disabled).toBe(false);
    clearFinished().focus();
    clearFinished().click();
    await render();
    expect(desktop.callsTo('clearDownloads')).toEqual([['finished']]);
    expect(document.activeElement).toBe(field());
  });

  it('says when yt-dlp is missing, then focuses the link field once it is found', async () => {
    desktop.ytDlp = { found: null, installable: true, jsRuntime };
    await mount();
    expect(text(host.querySelector('.banner [role="alert"]'))).toBe(
      'yt-dlp was not found. Video Tool needs it to download videos.',
    );
    const lookAgain = [...host.querySelectorAll<HTMLButtonElement>('.banner button')].find(
      (button) => text(button) === 'Look again',
    );
    desktop.ytDlp = { found: ytDlpInfo, installable: true, jsRuntime };
    lookAgain?.focus();
    lookAgain?.click();
    await render();
    expect(host.querySelector('.banner')).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('puts a link dropped from a browser in the link field', async () => {
    await mount();
    const { event: over, transfer } = drag('dragover', {
      'text/uri-list': 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
      'text/plain': 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    });
    await render();
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('copy');
    expect(host.querySelector('form')?.classList).toContain('dropping');

    const { event: drop } = drag('drop', {
      'text/uri-list': '# from a web page\r\nhttps://vimeo.com/76979871\r\n',
      'text/plain': 'Me at the zoo',
    });
    await render();
    expect(drop.defaultPrevented).toBe(true);
    expect(field().value).toBe('https://vimeo.com/76979871');
    expect(document.activeElement).toBe(field());
    expect(host.querySelector('form')?.classList).not.toContain('dropping');
    expect(text(host.querySelector('.command'))).toMatch(/ https:\/\/vimeo\.com\/76979871$/);
  });

  it('takes a link from dropped text, and says when the text holds none', async () => {
    await mount();
    drag('drop', { 'text/plain': ' youtu.be/jNQXAC9IVRw ' });
    await render();
    expect(field().value).toBe('https://youtu.be/jNQXAC9IVRw');

    drag('drop', { 'text/plain': 'Me at the zoo' });
    await render();
    expect(field().value).toBe('https://youtu.be/jNQXAC9IVRw');
    expect(text(host.querySelector('#download-link-error'))).toBe(
      'Drop a link that starts with http:// or https://.',
    );
  });

  it('stops showing where the link goes once the drag leaves the tool', async () => {
    await mount();
    const link = { 'text/uri-list': 'https://vimeo.com/76979871' };
    drag('dragenter', link);
    await render();
    expect(host.querySelector('form')?.classList).toContain('dropping');

    // From element to element within the tool, the drag stays.
    drag('dragleave', link, host.querySelector('.list, .empty'), field());
    await render();
    expect(host.querySelector('form')?.classList).toContain('dropping');

    drag('dragleave', link, field(), null);
    await render();
    expect(host.querySelector('form')?.classList).not.toContain('dropping');
  });

  it('takes the link of an image dragged from a browser, which comes with its file', async () => {
    await mount();
    const image = {
      Files: '',
      'text/uri-list': 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
      'text/html': '<img src="https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg">',
    };
    const { event: over } = drag('dragover', image);
    const { event: drop } = drag('drop', image);
    await render();
    expect(over.defaultPrevented).toBe(true);
    expect(drop.defaultPrevented).toBe(true);
    expect(field().value).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw');
  });

  it('leaves files from the file manager to the window', async () => {
    await mount();
    const files = { Files: '', 'text/plain': 'C:\\clip.mp4' };
    const { event: over } = drag('dragover', files);
    const { event: drop } = drag('drop', files);
    await render();
    expect(over.defaultPrevented).toBe(false);
    expect(drop.defaultPrevented).toBe(false);
    expect(field().value).toBe('');
  });

  it('says that a file is no link, when the file manager names it in a link', async () => {
    await mount();
    drag('drop', { Files: '', 'text/uri-list': 'file:///home/me/clip.mp4' });
    await render();
    expect(field().value).toBe('');
    expect(text(host.querySelector('#download-link-error'))).toBe(
      'Drop a link that starts with http:// or https://.',
    );
  });

  it('says when ffmpeg is missing, which downloads need to merge and convert', async () => {
    desktop.respond('getEnvironment', () => Promise.resolve({ ...environment, ffmpeg: null }));
    await mount();
    expect(text(host.querySelector('.banner[role="alert"]'))).toBe(
      'ffmpeg was not found: downloads cannot merge a video with its audio, convert or embed, and may be of lower quality. Install it, then restart Video Tool: winget install Gyan.FFmpeg',
    );
  });
});
