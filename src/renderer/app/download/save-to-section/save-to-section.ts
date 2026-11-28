import type { ElementRef } from '@angular/core';
import { Component, computed, inject, viewChild } from '@angular/core';
import { DESKTOP } from '../../core/desktop';
import { DownloadsStore } from '../../core/downloads-store';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { Icon } from '../../ui/icon/icon';

/** The folder downloads are saved in: the user's Videos folder, unless another was chosen. */
@Component({
  selector: 'app-save-to-section',
  imports: [Icon],
  templateUrl: './save-to-section.html',
  styleUrl: './save-to-section.css',
})
export class SaveToSection {
  private readonly settings = inject(SettingsStore);
  private readonly environment = inject(EnvironmentStore);
  private readonly downloads = inject(DownloadsStore);
  private readonly platform = inject(DESKTOP).platform;
  private readonly chooseButton = viewChild.required<ElementRef<HTMLButtonElement>>('chooseButton');

  /** The user's Videos folder is their Movies folder on macOS. */
  protected readonly resetLabel =
    this.platform === 'darwin' ? 'Use Movies folder' : 'Use Videos folder';
  /** Another folder than the Videos folder was chosen. */
  protected readonly chosen = computed(() => this.settings.download().folder !== null);
  /** `null` while the Videos folder is not known yet. */
  protected readonly folder = computed(
    () => this.settings.download().folder ?? this.environment.environment()?.videosDir ?? null,
  );

  protected choose(): void {
    void this.settings.chooseDownloadFolder();
  }

  protected open(): void {
    void this.downloads.openFolder();
  }

  /** The button goes once the Videos folder is back: the focus goes to Choose…. */
  protected useVideosFolder(): void {
    this.chooseButton().nativeElement.focus();
    void this.settings.resetDownloadFolder();
  }
}
