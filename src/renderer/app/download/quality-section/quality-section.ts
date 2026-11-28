import { Component, computed, inject } from '@angular/core';
import type { AudioFormat, DownloadQuality, VideoContainer } from '@shared/model';
import { SettingsStore } from '../../core/settings-store';
import { Icon } from '../../ui/icon/icon';
import {
  AUDIO_FORMAT_CHOICES,
  CONTAINER_CHOICES,
  QUALITY_CHOICES,
  selectedValue,
} from '../download-options';

/** How good a download is, or the audio alone, and the format of its file. */
@Component({
  selector: 'app-quality-section',
  imports: [Icon],
  templateUrl: './quality-section.html',
  styleUrl: './quality-section.css',
})
export class QualitySection {
  private readonly settings = inject(SettingsStore);

  protected readonly qualities = QUALITY_CHOICES;
  protected readonly containers = CONTAINER_CHOICES;
  protected readonly audioFormats = AUDIO_FORMAT_CHOICES;
  protected readonly options = this.settings.download;
  protected readonly audioOnly = computed(() => this.options().quality === 'audio');

  protected setQuality(event: Event): void {
    this.settings.updateDownload({ quality: selectedValue(event) as DownloadQuality });
  }

  protected setContainer(event: Event): void {
    this.settings.updateDownload({ container: selectedValue(event) as VideoContainer });
  }

  protected setAudioFormat(event: Event): void {
    this.settings.updateDownload({ audioFormat: selectedValue(event) as AudioFormat });
  }
}
