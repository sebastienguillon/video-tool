import { FFMPEG_DOWNLOAD_PAGE, FFMPEG_RELEASES_URL } from '@shared/ffmpeg-version';
import { YT_DLP_PAGE } from '@shared/yt-dlp-version';
import type { BrowserWindow, WindowSessionEndEvent } from 'electron';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createMainWindow, guardSessionEnd, originOf, stopQuestion } from './window';

type OpenHandler = (details: { readonly url: string }) => { readonly action: 'allow' | 'deny' };
type NavigateListener = (event: { readonly preventDefault: () => void }, target: string) => void;

/** Just what `createMainWindow` uses of a window; the last one made is kept. */
const electron = vi.hoisted(() => {
  class FakeWindow {
    static last: FakeWindow | null = null;
    openHandler: OpenHandler | null = null;
    willNavigate: NavigateListener | null = null;
    readonly webContents = {
      setWindowOpenHandler: (handler: OpenHandler): void => {
        this.openHandler = handler;
      },
      on: (name: string, listener: NavigateListener): void => {
        if (name === 'will-navigate') {
          this.willNavigate = listener;
        }
      },
      // Zooming listens here too (see zoom.spec.ts).
      ipc: { on: (): void => undefined },
    };

    constructor() {
      FakeWindow.last = this;
    }

    once(): void {
      // Never shown.
    }

    loadURL(): Promise<void> {
      return Promise.resolve();
    }
  }
  return { FakeWindow, openExternal: vi.fn(() => Promise.resolve()) };
});

vi.mock('electron', () => ({
  BrowserWindow: electron.FakeWindow,
  nativeTheme: { shouldUseDarkColors: false },
  shell: { openExternal: electron.openExternal },
}));

describe('originOf', () => {
  it('gives the scheme and host of the app and of the dev server', () => {
    expect(originOf('app://bundle/index.html')).toBe('app://bundle');
    expect(originOf('APP://Bundle/settings?x=1')).toBe('app://bundle');
    expect(originOf('http://localhost:4318/')).toBe('http://localhost:4318');
  });

  it('tells other pages apart, where URL.origin would say "null" for all of them', () => {
    const app = originOf('app://bundle/');
    for (const url of [
      'file:///C:/Users/Seb/Vid%C3%A9os/clip.mp4',
      'file:///home/seb/clip.mp4',
      'data:text/html,<p>hi</p>',
      'about:blank',
      'app://other/',
      'http://localhost:4200/',
    ]) {
      expect(originOf(url), url).not.toBe(app);
    }
    expect(originOf('not a url')).toBeNull();
  });
});

describe('createMainWindow', () => {
  const open = (): InstanceType<typeof electron.FakeWindow> => {
    createMainWindow({ url: 'app://bundle/', preload: '/app/preload.cjs' });
    const window = electron.FakeWindow.last;
    if (window === null) {
      throw new Error('No window was made.');
    }
    return window;
  };

  it('opens the pages the interface links to in the default browser, and nothing else', () => {
    const window = open();
    for (const url of [YT_DLP_PAGE, FFMPEG_DOWNLOAD_PAGE]) {
      electron.openExternal.mockClear();
      expect(window.openHandler?.({ url }), url).toEqual({ action: 'deny' });
      expect(electron.openExternal).toHaveBeenCalledExactlyOnceWith(url);
    }

    electron.openExternal.mockClear();
    for (const url of [
      `${YT_DLP_PAGE}/releases`,
      FFMPEG_RELEASES_URL,
      'https://example.com/',
      'file:///C:/Windows/System32/calc.exe',
      'app://bundle/settings',
    ]) {
      expect(window.openHandler?.({ url }), url).toEqual({ action: 'deny' });
    }
    expect(electron.openExternal).not.toHaveBeenCalled();
  });

  it('never leaves the pages of the app', () => {
    const window = open();
    const navigate = (target: string): boolean => {
      const preventDefault = vi.fn();
      window.willNavigate?.({ preventDefault }, target);
      return preventDefault.mock.calls.length === 0;
    };
    expect(navigate('app://bundle/index.html')).toBe(true);
    expect(navigate(YT_DLP_PAGE)).toBe(false);
    expect(navigate('file:///home/seb/clip.mp4')).toBe(false);
  });
});

describe('stopQuestion', () => {
  it('names what quitting would stop', () => {
    expect(stopQuestion({ processing: true, downloading: false })).toMatchObject({
      message: 'Videos are still being processed.',
      detail: 'Quit and stop them? Unfinished videos are deleted; originals are not touched.',
      buttons: ['Keep processing', 'Quit'],
    });
    expect(stopQuestion({ processing: false, downloading: true })).toMatchObject({
      message: 'Videos are still being downloaded.',
      detail: 'Quit and stop them? Unfinished downloads are deleted; files already saved are kept.',
      buttons: ['Keep downloading', 'Quit'],
    });
    expect(stopQuestion({ processing: true, downloading: true })).toMatchObject({
      message: 'Videos are still being processed and downloaded.',
      buttons: ['Keep going', 'Quit'],
    });
  });

  it('keeps going unless told to quit', () => {
    expect(stopQuestion({ processing: false, downloading: true })).toMatchObject({
      type: 'warning',
      defaultId: 0,
      cancelId: 0,
    });
  });
});

describe('guardSessionEnd', () => {
  it('asks Windows to wait while busy, then cleans up as the session ends', () => {
    const window = new EventEmitter();
    let busy = true;
    const end = vi.fn();
    guardSessionEnd(window as unknown as BrowserWindow, { busy: () => busy, end });
    /** Whether the handler asked Windows to wait. */
    const emit = (name: 'query-session-end' | 'session-end'): boolean => {
      const preventDefault = vi.fn();
      const event: Partial<WindowSessionEndEvent> = { reasons: ['shutdown'], preventDefault };
      window.emit(name, event);
      return preventDefault.mock.calls.length > 0;
    };

    expect(emit('query-session-end')).toBe(true);
    busy = false;
    expect(emit('query-session-end')).toBe(false);
    expect(end).not.toHaveBeenCalled();

    expect(emit('session-end')).toBe(false);
    expect(end).toHaveBeenCalledOnce();
  });
});
