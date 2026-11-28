import { Component, inject } from '@angular/core';
import { FFMPEG_DOWNLOAD_PAGE } from '@shared/ffmpeg-version';
import { EnvironmentStore } from '../../core/environment-store';
import { Icon } from '../../ui/icon/icon';
import { FfmpegUpdate } from '../ffmpeg-update/ffmpeg-update';

/**
 * ffmpeg in Settings: the ffmpeg and ffprobe found when Video Tool started, with their versions,
 * or what to do without them. The user installs and updates them, then restarts Video Tool; those
 * shipped with the app are updated with it.
 */
@Component({
  selector: 'app-ffmpeg-settings',
  imports: [Icon, FfmpegUpdate],
  templateUrl: './ffmpeg-settings.html',
  styleUrl: './ffmpeg-settings.css',
})
export class FfmpegSettings {
  protected readonly environment = inject(EnvironmentStore);

  protected readonly downloadPage = FFMPEG_DOWNLOAD_PAGE;
}
