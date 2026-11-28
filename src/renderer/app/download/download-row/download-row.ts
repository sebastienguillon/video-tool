import { Component, computed, inject, input, LOCALE_ID, output } from '@angular/core';
import type { DownloadItem } from '@shared/model';
import { DESKTOP, revealLabel } from '../../core/desktop';
import { downloadName, DownloadsStore } from '../../core/downloads-store';
import { Icon } from '../../ui/icon/icon';
import { describeRunning, downloadPercent, fileName } from '../format';

/** The second line of a row: what it says, and its tooltip. */
interface Detail {
  readonly text: string;
  readonly title: string;
}

/**
 * A download of the list: its title (the link until yt-dlp says), where it stands, and what can be
 * done with it. Only rendered again when its item changes, not when another one makes progress.
 */
@Component({
  selector: 'app-download-row',
  imports: [Icon],
  templateUrl: './download-row.html',
  styleUrl: './download-row.css',
})
export class DownloadRow {
  private readonly store = inject(DownloadsStore);
  private readonly locale = inject(LOCALE_ID);
  private readonly platform = inject(DESKTOP).platform;

  readonly item = input.required<DownloadItem>();
  /** Remove was asked for: the list removes it, and moves the focus. */
  readonly removeRequested = output();
  /**
   * Cancel and Retry give way to other buttons once the download changes state: the list moves the
   * focus to the row first, so that it is not lost.
   */
  readonly rowFocusRequested = output();

  protected readonly revealLabel = revealLabel(this.platform);
  protected readonly name = computed(() => downloadName(this.item()));
  /**
   * The file saved, once there is one; the folder of a playlist's files; the link while the
   * title stands in its place, and nothing while the link does.
   */
  protected readonly detail = computed<Detail | null>(() => {
    const { url, folder, title, state } = this.item();
    if (state.kind === 'done' && state.files.length > 0) {
      const [first] = state.files;
      return state.files.length === 1 && first !== undefined
        ? { text: fileName(first), title: first }
        : { text: folder, title: folder };
    }
    return title === null ? null : { text: url, title: url };
  });
  /** Of a running download: whole percents of its file, `null` while unknown. */
  protected readonly percent = computed(() => {
    const { state } = this.item();
    return state.kind === 'running' ? downloadPercent(state) : null;
  });
  protected readonly progressText = computed(() => {
    const { state } = this.item();
    return state.kind === 'running' ? describeRunning(state, this.locale) : '';
  });
  /** Files a failed download saved before it stopped (other videos of a playlist). */
  protected readonly savedBeforeFailure = computed(() => {
    const { state } = this.item();
    if (state.kind !== 'failed' || state.files.length === 0) {
      return null;
    }
    return state.files.length === 1 ? '1 file saved' : `${state.files.length} files saved`;
  });

  protected open(): void {
    void this.store.open(this.item());
  }

  protected reveal(): void {
    void this.store.reveal(this.item());
  }

  protected cancel(): void {
    this.rowFocusRequested.emit();
    void this.store.cancel([this.item().id]);
  }

  protected retry(): void {
    this.rowFocusRequested.emit();
    void this.store.retry([this.item().id]);
  }
}
