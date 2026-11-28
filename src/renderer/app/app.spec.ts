import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DEFAULT_RECIPE, DEFAULT_SETTINGS } from '@shared/model';
import { App } from './app';
import { DESKTOP } from './core/desktop';
import { EnvironmentStore } from './core/environment-store';
import { SettingsStore } from './core/settings-store';
import {
  environment,
  FakeDesktop,
  ffmpegInfo,
  queueItem,
  settle,
  text,
} from './testing/fake-desktop';

interface FakeTransfer {
  readonly types: readonly string[];
  readonly files: readonly File[];
  dropEffect: string;
}

describe('App', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<App>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };
  /** As the app initializer does, then shows the window. */
  const mount = async (): Promise<void> => {
    await TestBed.inject(SettingsStore).load();
    await TestBed.inject(EnvironmentStore).load();
    fixture = TestBed.createComponent(App);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  /**
   * Dispatches a drag event from `target`, carrying `files` (or text, for `null`). `related` is the
   * element the drag comes from (enter) or goes to (leave): `null` outside the window.
   */
  const drag = (
    type: string,
    files: readonly File[] | null,
    target: Element | null = host.querySelector('.stage'),
    related: Element | null = null,
  ): { event: Event; transfer: FakeTransfer } => {
    const transfer: FakeTransfer = {
      types: files === null ? ['text/plain'] : ['Files'],
      files: files ?? [],
      dropEffect: 'none',
    };
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: transfer });
    Object.defineProperty(event, 'relatedTarget', { value: related });
    target?.dispatchEvent(event);
    return { event, transfer };
  };
  const status = (): string => text(host.querySelector('.status [role="status"]'));

  it('adds dropped videos and folders, leaving out what is not on this computer', async () => {
    desktop.respond('pathForFile', (file) =>
      file.name === 'page.html' ? '' : `D:\\Vidéos\\${file.name}`,
    );
    desktop.respond('addVideos', () =>
      Promise.resolve({ added: 3, duplicates: 1, ignored: 1, truncated: false }),
    );
    await mount();
    const files = [
      new File([''], 'a.mp4'),
      new File([''], 'été 日本'),
      new File([''], 'page.html'),
    ];

    drag('dragenter', files);
    const { event: over, transfer } = drag('dragover', files);
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('copy');
    await render();
    expect(text(host.querySelector('.zone.active h2'))).toBe('Drop to add');

    const { event: drop } = drag('drop', files);
    expect(drop.defaultPrevented).toBe(true);
    await render();
    expect(desktop.callsTo('addVideos')).toEqual([[['D:\\Vidéos\\a.mp4', 'D:\\Vidéos\\été 日本']]]);
    expect(status()).toBe('3 videos added · 1 already in the list · 2 files ignored: not videos');
    expect(host.querySelector('.zone.active')).toBeNull();
  });

  it('shows Drop to add over the list while files are dragged, from element to element', async () => {
    desktop.items = [queueItem('clip')];
    await mount();
    const files = [new File([''], 'b.mp4')];
    const stage = host.querySelector('.stage');
    const row = host.querySelector('app-video-list li');

    // As Chromium does: the next element is entered, then the previous one is left.
    drag('dragenter', files);
    drag('dragenter', files, row, stage);
    drag('dragleave', files, stage, row);
    await render();
    expect(text(host.querySelector('.overlay'))).toBe('Drop to add');

    drag('dragleave', files, row, null);
    await render();
    expect(host.querySelector('.overlay')).toBeNull();
  });

  it('hides Drop to add once the drag leaves the window, even if a leave got lost', async () => {
    desktop.items = [queueItem('clip')];
    await mount();
    const files = [new File([''], 'b.mp4')];
    const stage = host.querySelector('.stage');
    const row = host.querySelector('app-video-list li');
    const name = row?.querySelector('.name') ?? null;

    drag('dragenter', files);
    drag('dragenter', files, row, stage);
    drag('dragleave', files, stage, row);
    // The row is rendered again under the pointer: the leave of the old element never arrives.
    drag('dragenter', files, name, row);
    drag('dragleave', files, name, null);
    await render();
    expect(host.querySelector('.overlay')).toBeNull();
  });

  it('keeps saying, in a warning, that a drop stopped at the folder limit', async () => {
    desktop.respond('addVideos', () =>
      Promise.resolve({ added: 5_000, duplicates: 0, ignored: 0, truncated: true }),
    );
    await mount();
    const files = [new File([''], 'Archive')];
    drag('dragenter', files);
    drag('drop', files);
    await render();
    expect(status()).toBe(
      '5,000 videos added · stopped at 5,000 videos from folders: drop the rest separately',
    );
    expect(host.querySelector('.status [role="status"]')?.classList).toContain('warning-text');
  });

  it('gives the focus to Choose videos when the last video leaves the list', async () => {
    desktop.items = [queueItem('clip')];
    await mount();
    document.body.append(host);
    try {
      const row = host.querySelector<HTMLElement>('app-video-list li');
      row?.focus();
      row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(desktop.callsTo('removeItems')).toEqual([[['clip']]]);
      desktop.emitItems([]);
      await render();
      expect(document.activeElement?.textContent.trim()).toBe('Choose videos…');
    } finally {
      host.remove();
    }
  });

  it('gives the focus to Add videos after Clear finished, which gets disabled', async () => {
    desktop.items = [
      queueItem('a', { state: { kind: 'done', outputPath: 'D:\\a (no audio).mp4' } }),
      queueItem('b'),
    ];
    await mount();
    document.body.append(host);
    try {
      const clear = [...host.querySelectorAll<HTMLButtonElement>('app-toolbar button')].find(
        (button) => text(button) === 'Clear finished',
      );
      clear?.focus();
      clear?.click();
      expect(desktop.callsTo('clearItems')).toEqual([['finished']]);
      desktop.emitItems([queueItem('b')]);
      await render();
      expect(clear?.disabled).toBe(true);
      expect(text(document.activeElement)).toBe('Add videos…');
    } finally {
      host.remove();
    }
  });

  it('leaves drags without files alone', async () => {
    await mount();
    drag('dragenter', null);
    const { event } = drag('dragover', null);
    expect(event.defaultPrevented).toBe(false);
    drag('drop', null);
    await render();
    expect(host.querySelector('.zone.active')).toBeNull();
    expect(desktop.callsTo('addVideos')).toEqual([]);
  });

  it('adds audio files dropped on the audio list to it, not to the videos', async () => {
    desktop.settings = { ...DEFAULT_SETTINGS, recipe: { ...DEFAULT_RECIPE, audio: 'replace' } };
    desktop.respond('addTracks', () =>
      Promise.resolve({ added: 1, duplicates: 0, ignored: 0, truncated: false }),
    );
    await mount();
    const files = [new File([''], 'song.mp3')];
    const tracks = host.querySelector('app-track-list');

    drag('dragenter', files, tracks);
    drag('dragover', files, tracks);
    await render();
    expect(text(host.querySelector('.drop-overlay'))).toBe('Drop to add to the audio list');
    expect(host.querySelector('.zone.active')).toBeNull();

    drag('drop', files, tracks);
    await render();
    expect(desktop.callsTo('addTracks')).toEqual([[['D:\\Vidéos\\song.mp3']]]);
    expect(desktop.callsTo('addVideos')).toEqual([]);
    expect(text(tracks?.querySelector('[role="status"]'))).toBe('1 audio file added');
  });

  it('says how to install ffmpeg when it is missing, and processes nothing', async () => {
    desktop.items = [queueItem('clip')];
    desktop.respond('getEnvironment', () => Promise.resolve({ ...environment, ffmpeg: null }));
    await mount();
    expect(text(host.querySelector('.banner'))).toBe(
      'ffmpeg was not found. Install it, then restart Video Tool: winget install Gyan.FFmpeg',
    );
    const process = host.querySelector('app-process-bar button');
    expect(process?.getAttribute('aria-disabled')).toBe('true');
    expect(text(host.querySelector('#process-reason'))).toBe('Install ffmpeg to process videos.');
  });

  it('says which ffmpeg is needed when the one found is too old, and processes nothing', async () => {
    desktop.items = [queueItem('clip')];
    const outdated = (version: string) =>
      Promise.resolve({
        ...environment,
        ffmpeg: { ...ffmpegInfo, path: 'C:\\tools\\ffmpeg.exe', version, supported: false },
      });
    desktop.respond('getEnvironment', () => outdated('3.2.4-full_build-www.gyan.dev'));
    await mount();
    expect(text(host.querySelector('.banner'))).toBe(
      'ffmpeg 4.4 or later is needed; this one is 3.2.4. Update it, then restart Video Tool: winget install Gyan.FFmpeg',
    );
    const process = host.querySelector('app-process-bar button');
    expect(process?.getAttribute('aria-disabled')).toBe('true');
    expect(text(host.querySelector('#process-reason'))).toBe('Update ffmpeg to process videos.');
  });

  it('gives the command that updates ffmpeg on macOS, and none on Linux', async () => {
    const outdated = (version: string) =>
      Promise.resolve({
        ...environment,
        ffmpeg: { ...ffmpegInfo, path: '/usr/bin/ffmpeg', version, supported: false },
      });
    desktop.platform = 'darwin';
    desktop.respond('getEnvironment', () => outdated('3.3.9'));
    await mount();
    expect(text(host.querySelector('.banner'))).toBe(
      'ffmpeg 4.4 or later is needed; this one is 3.3.9. Update it, then restart Video Tool: brew upgrade ffmpeg',
    );
    TestBed.resetTestingModule();
    desktop = new FakeDesktop();
    desktop.platform = 'linux';
    desktop.respond('getEnvironment', () => outdated('N-90012-g8c57a84a2a'));
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    await mount();
    // A build from git: its name says no version.
    expect(text(host.querySelector('.banner'))).toBe(
      'ffmpeg 4.4 or later is needed; this one is N-90012-g8c57a84a2a. Update it, then restart Video Tool.',
    );
    expect(host.querySelector('.banner code')).toBeNull();
  });

  it('shows no warning when ffmpeg is there', async () => {
    await mount();
    expect(host.querySelector('.banner')).toBeNull();
  });

  it('asks for videos with Ctrl+O', async () => {
    await mount();
    const event = new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(desktop.callsTo('chooseVideos')).toHaveLength(1);
  });

  describe('navigation', () => {
    const entries = (): HTMLButtonElement[] => [
      ...host.querySelectorAll<HTMLButtonElement>('nav[aria-label="Tools"] button'),
    ];
    const entry = (label: string): HTMLButtonElement | undefined =>
      entries().find((button) => text(button) === label);
    /** The view shown, by its heading. */
    const heading = (): string => text(host.querySelector('.view h1'));
    const savedTools = (): unknown[] =>
      desktop.callsTo('updateSettings').map(([patch]) => (patch as { tool?: unknown }).tool);
    const press = async (init: KeyboardEventInit): Promise<KeyboardEvent> => {
      const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
      document.dispatchEvent(event);
      await render();
      return event;
    };

    it('lists the tools, then Settings, and marks the one shown', async () => {
      await mount();
      expect(entries().map((button) => text(button))).toEqual([
        'Treatments',
        'Download',
        'Settings',
      ]);
      expect(entries().map((button) => button.getAttribute('aria-current'))).toEqual([
        'page',
        null,
        null,
      ]);
      expect(entries().map((button) => button.title)).toEqual([
        'Treatments (Ctrl+1)',
        'Download (Ctrl+2)',
        'Settings (Ctrl+,)',
      ]);
      expect(heading()).toBe('Treatments');
      // Only the macOS title bar needs room for its buttons.
      expect(host.querySelector('app-nav-rail .titlebar')).toBeNull();
    });

    it('shows the view chosen, and keeps the tool to open on next time', async () => {
      await mount();
      entry('Download')?.click();
      await render();
      expect(host.querySelector('app-download-tool')).not.toBeNull();
      expect(host.querySelector('app-treatments-tool')).toBeNull();
      expect(entry('Download')?.getAttribute('aria-current')).toBe('page');
      expect(entry('Treatments')?.hasAttribute('aria-current')).toBe(false);
      expect(desktop.callsTo('updateSettings')).toEqual([[{ tool: 'download' }]]);

      // Settings is a page, not a tool: the window never opens on it.
      entry('Settings')?.click();
      await render();
      expect(heading()).toBe('Settings');
      expect(host.querySelector('app-download-tool')).toBeNull();
      expect(savedTools()).toEqual(['download']);

      entry('Treatments')?.click();
      await render();
      expect(heading()).toBe('Treatments');
      expect(savedTools()).toEqual(['download', 'treatments']);
    });

    it('keeps the videos when the treatments come back', async () => {
      desktop.items = [queueItem('clip')];
      await mount();
      entry('Download')?.click();
      await render();
      entry('Treatments')?.click();
      await render();
      expect(text(host.querySelector('.status .summary'))).toBe('1 video');
    });

    it('lets Process work again after leaving a trim field that held no length', async () => {
      await mount();
      const field = host.querySelector<HTMLInputElement>('app-length-field input');
      if (field) {
        field.value = 'abc';
        field.dispatchEvent(new Event('input'));
      }
      await render();
      expect(text(host.querySelector('#process-reason'))).toBe('Enter a valid length to trim.');

      entry('Settings')?.click();
      await render();
      entry('Treatments')?.click();
      await render();
      expect(host.querySelector('app-length-field input')?.getAttribute('aria-invalid')).toBe(
        'false',
      );
      expect(text(host.querySelector('#process-reason'))).toBe('Add videos to process.');
    });

    it('opens on the tool shown last', async () => {
      desktop.settings = { ...DEFAULT_SETTINGS, tool: 'download' };
      await mount();
      expect(host.querySelector('app-download-tool')).not.toBeNull();
      expect(entry('Download')?.getAttribute('aria-current')).toBe('page');
      expect(desktop.callsTo('updateSettings')).toEqual([]);
    });

    it('opens on the treatments when the launch was asked to open videos', async () => {
      desktop.settings = { ...DEFAULT_SETTINGS, tool: 'download' };
      desktop.respond('getEnvironment', () =>
        Promise.resolve({ ...environment, openedFiles: true }),
      );
      await mount();
      expect(heading()).toBe('Treatments');
      expect(savedTools()).toEqual(['treatments']);
    });

    it('shows the treatments when the system opens videos with the app', async () => {
      await mount();
      entry('Settings')?.click();
      await render();
      desktop.emitFilesOpened();
      await render();
      expect(heading()).toBe('Treatments');
      expect(entry('Treatments')?.getAttribute('aria-current')).toBe('page');
    });

    it('switches views with Ctrl+1, Ctrl+2 and Ctrl+,', async () => {
      await mount();
      expect((await press({ key: '2', code: 'Digit2', ctrlKey: true })).defaultPrevented).toBe(
        true,
      );
      expect(host.querySelector('app-download-tool')).not.toBeNull();
      await press({ key: ',', code: 'Comma', ctrlKey: true });
      expect(heading()).toBe('Settings');
      // On an AZERTY keyboard, the key of 1 types & without Shift.
      await press({ key: '&', code: 'Digit1', ctrlKey: true });
      expect(heading()).toBe('Treatments');
      expect(savedTools()).toEqual(['download', 'treatments']);

      // Not with Shift or Alt (AltGr on Windows), nor without Ctrl.
      for (const init of [
        { key: '2', code: 'Digit2', ctrlKey: true, shiftKey: true },
        { key: '2', code: 'Digit2', ctrlKey: true, altKey: true },
        { key: '2', code: 'Digit2' },
        { key: '3', code: 'Digit3', ctrlKey: true },
      ]) {
        expect((await press(init)).defaultPrevented).toBe(false);
      }
      expect(heading()).toBe('Treatments');
    });

    it('uses ⌘ for the shortcuts on macOS, and leaves room for the traffic lights', async () => {
      desktop.platform = 'darwin';
      await mount();
      expect(entries().map((button) => button.title)).toEqual([
        'Treatments (⌘1)',
        'Download (⌘2)',
        'Settings (⌘,)',
      ]);
      expect(host.querySelector('app-nav-rail .titlebar')).not.toBeNull();
      await press({ key: '2', code: 'Digit2', ctrlKey: true });
      expect(heading()).toBe('Treatments');
      await press({ key: '2', code: 'Digit2', metaKey: true });
      expect(host.querySelector('app-download-tool')).not.toBeNull();
    });

    it('asks for videos with Ctrl+O only while the treatments show', async () => {
      await mount();
      await press({ key: ',', code: 'Comma', ctrlKey: true });
      const event = await press({ key: 'o', code: 'KeyO', ctrlKey: true });
      expect(event.defaultPrevented).toBe(false);
      expect(desktop.callsTo('chooseVideos')).toEqual([]);
    });

    it('refuses files dropped outside the treatments, without letting Chromium open them', async () => {
      await mount();
      await press({ key: ',', code: 'Comma', ctrlKey: true });
      const files = [new File([''], 'a.mp4')];
      const page = host.querySelector('app-settings-page .page');

      drag('dragenter', files, page);
      const { event: over, transfer } = drag('dragover', files, page);
      expect(over.defaultPrevented).toBe(true);
      expect(transfer.dropEffect).toBe('none');
      const { event: drop } = drag('drop', files, page);
      expect(drop.defaultPrevented).toBe(true);
      await render();
      expect(desktop.callsTo('addVideos')).toEqual([]);
      expect(desktop.callsTo('pathForFile')).toEqual([]);
    });

    it('leaves a drag with files to a view that takes it', async () => {
      await mount();
      await press({ key: ',', code: 'Comma', ctrlKey: true });
      const files = [new File([''], 'thumbnail.jpg')];
      const page = host.querySelector('app-settings-page .page');
      // As the download tool does with a link, which a browser may send along with a file.
      const take = (event: Event): void => {
        event.preventDefault();
        (event as DragEvent).dataTransfer!.dropEffect = 'copy';
      };
      page?.addEventListener('dragover', take);
      page?.addEventListener('drop', take);

      const { transfer } = drag('dragover', files, page);
      expect(transfer.dropEffect).toBe('copy');
      drag('drop', files, page);
      await render();
      expect(desktop.callsTo('addVideos')).toEqual([]);
    });
  });
});
