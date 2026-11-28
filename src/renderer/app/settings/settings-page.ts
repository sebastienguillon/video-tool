import { Component, inject } from '@angular/core';
import { EnvironmentStore } from '../core/environment-store';
import { Icon } from '../ui/icon/icon';
import { YtDlpSettings } from './yt-dlp-settings/yt-dlp-settings';

/**
 * Settings: the programs Video Tool runs (yt-dlp, which it can download and update, and ffmpeg,
 * which the user installs), then this copy of Video Tool and where it keeps its data.
 */
@Component({
  selector: 'app-settings-page',
  imports: [Icon, YtDlpSettings],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.css',
})
export class SettingsPage {
  protected readonly environment = inject(EnvironmentStore);
}
