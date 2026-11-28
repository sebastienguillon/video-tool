import { Component, computed, inject } from '@angular/core';
import type { SubtitleMode } from '@shared/model';
import { SettingsStore } from '../../core/settings-store';
import { Icon } from '../../ui/icon/icon';
import { selectedValue, SUBTITLE_CHOICES } from '../download-options';

/** The rest of what a download can take: the playlist or not, subtitles, metadata. */
@Component({
  selector: 'app-options-section',
  imports: [Icon],
  templateUrl: './options-section.html',
  styleUrl: './options-section.css',
})
export class OptionsSection {
  private readonly settings = inject(SettingsStore);

  protected readonly subtitleModes = SUBTITLE_CHOICES;
  protected readonly options = this.settings.download;
  /** Subtitles go with a video: the audio alone takes none. */
  protected readonly audioOnly = computed(() => this.options().quality === 'audio');
  protected readonly languagesMissing = computed(
    () => this.options().subtitleLanguages.trim() === '',
  );

  protected setNoPlaylist(event: Event): void {
    this.settings.updateDownload({ noPlaylist: (event.target as HTMLInputElement).checked });
  }

  protected setSubtitles(event: Event): void {
    this.settings.updateDownload({ subtitles: selectedValue(event) as SubtitleMode });
  }

  /** Saved after a pause in typing (see `SettingsStore.updateDownload`). */
  protected setLanguages(event: Event): void {
    this.settings.updateDownload({ subtitleLanguages: (event.target as HTMLInputElement).value });
  }

  protected setEmbedMetadata(event: Event): void {
    this.settings.updateDownload({ embedMetadata: (event.target as HTMLInputElement).checked });
  }
}
