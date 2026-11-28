import type { ElementRef } from '@angular/core';
import { Component, computed, inject, viewChild } from '@angular/core';
import { downloadOptionsIssue } from '@shared/download';
import { DEFAULT_OUTPUT_TEMPLATE } from '@shared/model';
import { SettingsStore } from '../../core/settings-store';
import { Icon } from '../../ui/icon/icon';

/** What downloaded files are named, as a yt-dlp output template. */
@Component({
  selector: 'app-file-name-section',
  imports: [Icon],
  templateUrl: './file-name-section.html',
  styleUrl: './file-name-section.css',
})
export class FileNameSection {
  private readonly settings = inject(SettingsStore);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected readonly template = computed(() => this.settings.download().template);
  protected readonly changed = computed(() => this.template() !== DEFAULT_OUTPUT_TEMPLATE);
  /**
   * Why the file name cannot be used; `null` when it can. Without subtitles, the only issues the
   * options can have are the file name's.
   */
  protected readonly issue = computed(() =>
    downloadOptionsIssue({ ...this.settings.download(), subtitles: 'none' }),
  );

  /** Saved after a pause in typing (see `SettingsStore.updateDownload`). */
  protected setTemplate(event: Event): void {
    this.settings.updateDownload({ template: (event.target as HTMLInputElement).value });
  }

  /** The reset button goes with the change: the focus goes back to the field. */
  protected reset(): void {
    this.field().nativeElement.focus();
    this.settings.updateDownload({ template: DEFAULT_OUTPUT_TEMPLATE });
  }
}
