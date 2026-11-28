import { Component, computed, DOCUMENT, inject } from '@angular/core';
import type { DownloadItem } from '@shared/model';
import { downloadName, DownloadsStore } from '../../core/downloads-store';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { DownloadRow } from '../download-row/download-row';

/**
 * The downloads, one row each, newest last, above a status line; a word on what to do while there
 * are none. Rows take the focus: the arrow keys move between them, Delete or Backspace removes the
 * focused one (unless it is running).
 */
@Component({
  selector: 'app-download-list',
  imports: [DownloadRow],
  templateUrl: './download-list.html',
  styleUrl: './download-list.css',
})
export class DownloadList {
  private readonly store = inject(DownloadsStore);
  private readonly settings = inject(SettingsStore);
  private readonly environment = inject(EnvironmentStore);
  private readonly document = inject(DOCUMENT);

  protected readonly items = this.store.items;
  protected readonly notice = this.store.notice;
  protected readonly name = downloadName;
  /** Where new downloads go; `null` while the Videos folder is not known yet. */
  protected readonly folder = computed(
    () => this.settings.download().folder ?? this.environment.environment()?.videosDir ?? null,
  );
  /** `3 downloads · 1 done · 1 failed`. */
  protected readonly summary = computed(() => {
    const items = this.items();
    if (items.length === 0) {
      return '';
    }
    const done = items.filter((item) => item.state.kind === 'done').length;
    const failed = items.filter((item) => item.state.kind === 'failed').length;
    return [
      `${items.length} ${items.length === 1 ? 'download' : 'downloads'}`,
      done > 0 ? `${done} done` : null,
      failed > 0 ? `${failed} failed` : null,
    ]
      .filter((part) => part !== null)
      .join(' · ');
  });

  protected onKeydown(event: KeyboardEvent, item: DownloadItem): void {
    const row = event.currentTarget as HTMLElement;
    // Keys pressed on the row's buttons are theirs.
    if (event.target !== row) {
      return;
    }
    const list = row.parentElement;
    const targets: Partial<Record<string, Element | null | undefined>> = {
      ArrowDown: row.nextElementSibling,
      ArrowUp: row.previousElementSibling,
      Home: list?.firstElementChild,
      End: list?.lastElementChild,
    };
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (item.state.kind !== 'running') {
        event.preventDefault();
        this.remove(item, row);
      }
    } else if (event.key in targets) {
      event.preventDefault();
      const target = targets[event.key];
      if (target instanceof HTMLElement) {
        target.focus();
      }
    }
  }

  /**
   * Removes a download; if the focus was on its row, it goes to the row that takes its place. The
   * last one leaves the focus to the link field (see `DownloadTool`).
   */
  protected remove(item: DownloadItem, row: HTMLElement): void {
    const neighbour = row.nextElementSibling ?? row.previousElementSibling;
    if (row.contains(this.document.activeElement) && neighbour instanceof HTMLElement) {
      neighbour.focus();
    }
    void this.store.remove([item.id]);
  }

  /** The button of the row that had the focus is about to go: the row takes it. */
  protected keepFocus(row: HTMLElement): void {
    if (row.contains(this.document.activeElement)) {
      row.focus();
    }
  }
}
