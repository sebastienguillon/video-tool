import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { downloadArgs, normalizeUrl, pathSeparator, quoteArg } from '@shared/download';
import { createLogger } from '@shared/log';
import { DESKTOP, ipcErrorMessage } from '../../core/desktop';
import { DownloadsStore } from '../../core/downloads-store';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { Icon } from '../../ui/icon/icon';

const log = createLogger('command');

/** How long Copy says it copied. */
const COPIED_MS = 2_000;

/**
 * The yt-dlp command the options make, for the link typed, to read or to run elsewhere: without
 * the options Video Tool adds to follow the progress.
 */
@Component({
  selector: 'app-command-preview',
  imports: [Icon],
  templateUrl: './command-preview.html',
  styleUrl: './command-preview.css',
})
export class CommandPreview {
  private readonly desktop = inject(DESKTOP);
  private readonly settings = inject(SettingsStore);
  private readonly environment = inject(EnvironmentStore);
  private readonly downloads = inject(DownloadsStore);
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * The program and its arguments, each as typed in the platform's shell (see `commandLine`).
   * `<URL>` stands for the link until one is typed, as `<Videos>` does for the Videos folder in
   * the rare case it is not known yet.
   */
  protected readonly words = computed(() => {
    const { platform } = this.desktop;
    const options = this.settings.download();
    const folder = options.folder ?? this.environment.environment()?.videosDir ?? '<Videos>';
    const args = downloadArgs(options, folder, pathSeparator(platform));
    const link = normalizeUrl(this.downloads.draft());
    return [
      'yt-dlp',
      ...args.map((arg) => quoteArg(arg, platform)),
      link === null ? '<URL>' : quoteArg(link, platform),
    ];
  });
  protected readonly command = computed(() => this.words().join(' '));
  protected readonly copied = signal(false);
  protected readonly failure = signal<string | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
    });
  }

  protected async copy(): Promise<void> {
    clearTimeout(this.timer);
    try {
      await this.desktop.copyText(this.command());
      this.failure.set(null);
      this.copied.set(true);
      this.timer = setTimeout(() => {
        this.copied.set(false);
      }, COPIED_MS);
    } catch (error) {
      log.warn('Cannot copy the command:', error);
      this.copied.set(false);
      this.failure.set(`Cannot copy the command: ${ipcErrorMessage(error)}`);
    }
  }
}
