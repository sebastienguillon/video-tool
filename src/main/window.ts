import { FFMPEG_DOWNLOAD_PAGE } from '@shared/ffmpeg-version';
import { YT_DLP_PAGE } from '@shared/yt-dlp-version';
import type { MessageBoxOptions } from 'electron';
import { BrowserWindow, nativeTheme, shell } from 'electron';
import { handleZoom } from './zoom';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
}

/** The web pages the interface links to (`target="_blank"`): they open in the default browser. */
const EXTERNAL_PAGES: ReadonlySet<string> = new Set([YT_DLP_PAGE, FFMPEG_DOWNLOAD_PAGE]);

/** Matches the renderer's background tokens, so the window never flashes white on open. */
const BACKGROUND = { light: '#f6f6f7', dark: '#141518' } as const;

/**
 * `scheme://host[:port]` of `url`; `null` when it is not a URL. Node's `URL.origin` is `"null"` for
 * schemes it does not know, `app:` included: comparing those would let `file:` or `data:` pages
 * pass for the app.
 */
export function originOf(url: string): string | null {
  const parsed = URL.parse(url);
  return parsed === null ? null : `${parsed.protocol}//${parsed.host.toLowerCase()}`;
}

export function createMainWindow({ url, preload }: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 800,
    minHeight: 540,
    show: false,
    title: 'Video Tool',
    backgroundColor: nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light,
    // On macOS the toolbar doubles as the title bar.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 } }
      : { autoHideMenuBar: true }),
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  window.once('ready-to-show', () => {
    window.show();
  });

  // The app never leaves its own pages: this also keeps a video dropped outside the drop zone from
  // replacing the app (Chromium would navigate to it). The few web pages it links to open in the
  // default browser.
  const origin = originOf(url);
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (EXTERNAL_PAGES.has(target)) {
      void shell.openExternal(target);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (originOf(target) !== origin) {
      event.preventDefault();
    }
  });
  handleZoom(window.webContents, {
    platform: process.platform,
    isTrusted: (frameUrl) => originOf(frameUrl) === origin,
  });

  void window.loadURL(url);
  return window;
}

/** What would stop if the app quit now. */
export interface Work {
  /** Videos are queued or being processed. */
  readonly processing: boolean;
  /** Downloads are queued or running. */
  readonly downloading: boolean;
}

/** The question asked before quitting stops `work`, at least one part of which is going on. */
export function stopQuestion({ processing, downloading }: Work): MessageBoxOptions {
  /** `keep`: the button that cancels, which is the default. */
  const question = (message: string, detail: string, keep: string): MessageBoxOptions => ({
    type: 'warning',
    message,
    detail,
    buttons: [keep, 'Quit'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (!downloading) {
    return question(
      'Videos are still being processed.',
      'Quit and stop them? Unfinished videos are deleted; originals are not touched.',
      'Keep processing',
    );
  }
  if (!processing) {
    return question(
      'Videos are still being downloaded.',
      'Quit and stop them? Unfinished downloads are deleted; files already saved are kept.',
      'Keep downloading',
    );
  }
  return question(
    'Videos are still being processed and downloaded.',
    'Quit and stop them? Unfinished videos and downloads are deleted; originals are not touched.',
    'Keep going',
  );
}

export interface SessionEndHooks {
  /** Whether ending the session now would lose work. */
  readonly busy: () => boolean;
  /** Synchronous: the app exits as soon as it returns. */
  readonly end: () => void;
}

/**
 * Windows only. A shutdown, a restart or a log-off skips `before-quit` and `will-quit`, and the app
 * exits as soon as `session-end` returns. While `busy`, Windows is asked to wait: it lists the app
 * among those keeping the session from ending, where the user can cancel. If it ends anyway, `end`
 * is the last chance to clean up.
 */
export function guardSessionEnd(window: BrowserWindow, { busy, end }: SessionEndHooks): void {
  window.on('query-session-end', (event) => {
    if (busy()) {
      event.preventDefault();
    }
  });
  window.on('session-end', () => {
    end();
  });
}
