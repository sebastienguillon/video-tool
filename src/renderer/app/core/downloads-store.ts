import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import type { ClearScope } from '@shared/desktop-api';
import { createLogger } from '@shared/log';
import type { DownloadItem, DownloadState, DownloadStateKind } from '@shared/model';
import { DESKTOP, ipcErrorMessage } from './desktop';
import { NoticeBoard } from './notice';
import { SettingsStore } from './settings-store';

const log = createLogger('downloads');

function isActive(kind: DownloadStateKind): boolean {
  return kind === 'queued' || kind === 'running';
}

/** The ones `clearDownloads('finished')` removes. */
function isFinished(kind: DownloadStateKind): boolean {
  return kind === 'done' || kind === 'failed' || kind === 'canceled';
}

/** What a download is called: its title once yt-dlp says it, its link until then. */
export function downloadName(item: DownloadItem): string {
  return item.title ?? item.url;
}

/**
 * The download list, as the main process sends it after every change, and the actions on it. Also
 * the link being typed, which must outlive the download tool while another view is shown.
 *
 * Progress makes the whole list arrive a few times a second. Downloads that did not change keep
 * their previous object, so that only the rows of those that did are rendered again.
 */
@Injectable({ providedIn: 'root' })
export class DownloadsStore {
  private readonly desktop = inject(DESKTOP);
  private readonly settings = inject(SettingsStore);
  private readonly list = signal<readonly DownloadItem[]>([]);
  private readonly board = new NoticeBoard();
  /** A change arrived: the initial listing, if still on its way, is older. */
  private changed = false;

  readonly items = this.list.asReadonly();
  /** What the last action on the list did, for the status line. */
  readonly notice = this.board.notice;
  /** Some downloads are queued or running. */
  readonly busy = computed(() => this.list().some((item) => isActive(item.state.kind)));
  readonly finishedCount = computed(
    () => this.list().filter((item) => isFinished(item.state.kind)).length,
  );
  /** The text of the link field, as typed: it is still there after a visit to another view. */
  readonly draft = signal('');

  constructor() {
    const unsubscribe = this.desktop.onDownloadsChanged((items) => {
      this.changed = true;
      this.apply(items);
    });
    inject(DestroyRef).onDestroy(unsubscribe);
    this.desktop
      .listDownloads()
      .then((items) => {
        if (!this.changed) {
          this.apply(items);
        }
      })
      .catch((error: unknown) => {
        log.error('Cannot list the downloads:', error);
      });
  }

  /**
   * Queues a download of `url` (a link `normalizeUrl` accepts) with the download options as they
   * are now, saved or not; rejects with a readable message.
   */
  async add(url: string): Promise<DownloadItem> {
    try {
      return await this.desktop.addDownload(url, this.settings.download());
    } catch (error) {
      log.warn('Cannot add a download:', error);
      throw new Error(ipcErrorMessage(error), { cause: error });
    }
  }

  /** `null`: every queued and running download. */
  cancel(ids: readonly string[] | null): Promise<void> {
    return this.attempt(() => this.desktop.cancelDownloads(ids), 'Cannot stop the download');
  }

  /** Failed or canceled downloads, queued again with the link and options they had. */
  retry(ids: readonly string[]): Promise<void> {
    return this.attempt(() => this.desktop.retryDownloads(ids), 'Cannot download it again');
  }

  /** The files saved stay where they are. */
  remove(ids: readonly string[]): Promise<void> {
    return this.attempt(() => this.desktop.removeDownloads(ids), 'Cannot remove from the list');
  }

  clear(scope: ClearScope): Promise<void> {
    return this.attempt(() => this.desktop.clearDownloads(scope), 'Cannot clear the list');
  }

  open(item: DownloadItem): Promise<void> {
    return this.attempt(
      () => this.desktop.openDownload(item.id),
      `Cannot open ${downloadName(item)}`,
    );
  }

  reveal(item: DownloadItem): Promise<void> {
    return this.attempt(
      () => this.desktop.revealDownload(item.id),
      `Cannot show ${downloadName(item)}`,
    );
  }

  /** The folder downloads are saved in, as the options say, in the file manager. */
  openFolder(): Promise<void> {
    return this.attempt(() => this.desktop.openDownloadFolder(), 'Cannot open the folder');
  }

  private async attempt(action: () => Promise<void>, failure: string): Promise<void> {
    try {
      await action();
    } catch (error) {
      log.warn(`${failure}:`, error);
      this.board.error(`${failure}: ${ipcErrorMessage(error)}`);
    }
  }

  private apply(incoming: readonly DownloadItem[]): void {
    const previous = this.list();
    const next = reconcile(previous, incoming);
    if (next !== previous) {
      this.list.set(next);
    }
  }
}

/** `incoming`, reusing the objects of `previous` for the downloads that did not change. */
function reconcile(
  previous: readonly DownloadItem[],
  incoming: readonly DownloadItem[],
): readonly DownloadItem[] {
  const known = new Map(previous.map((item) => [item.id, item]));
  let unchanged = previous.length === incoming.length;
  const next = incoming.map((item, index) => {
    const old = known.get(item.id);
    const kept = old !== undefined && sameItem(old, item) ? old : item;
    unchanged &&= kept === previous[index];
    return kept;
  });
  return unchanged ? previous : next;
}

function sameItem(a: DownloadItem, b: DownloadItem): boolean {
  return (
    a.url === b.url && a.folder === b.folder && a.title === b.title && sameState(a.state, b.state)
  );
}

function sameState(a: DownloadState, b: DownloadState): boolean {
  switch (a.kind) {
    case 'queued':
    case 'canceled':
      return b.kind === a.kind;
    case 'running':
      return (
        b.kind === 'running' &&
        a.phase === b.phase &&
        a.progress === b.progress &&
        a.speed === b.speed &&
        a.etaSec === b.etaSec &&
        a.entry?.index === b.entry?.index &&
        a.entry?.count === b.entry?.count
      );
    case 'done':
      return b.kind === 'done' && sameFiles(a.files, b.files);
    case 'failed':
      return b.kind === 'failed' && a.message === b.message && sameFiles(a.files, b.files);
  }
}

function sameFiles(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((file, index) => file === b[index]);
}
