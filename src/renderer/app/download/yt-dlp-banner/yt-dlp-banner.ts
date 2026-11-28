import { Component, computed, inject, LOCALE_ID } from '@angular/core';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { formatFileSize } from '../../ui/format/file-size-pipe';
import { Icon } from '../../ui/icon/icon';

/**
 * Says when yt-dlp is missing, with the ways out: Video Tool’s own copy, downloaded here, or one
 * installed otherwise, then looked for again. Nothing shows while the first search runs: the
 * Download button says why it waits.
 */
@Component({
  selector: 'app-yt-dlp-banner',
  imports: [Icon],
  templateUrl: './yt-dlp-banner.html',
  styleUrl: './yt-dlp-banner.css',
})
export class YtDlpBanner {
  private readonly ytDlp = inject(YtDlpStore);
  private readonly locale = inject(LOCALE_ID);

  protected readonly missing = this.ytDlp.missing;
  protected readonly looking = this.ytDlp.looking;
  protected readonly installing = this.ytDlp.installing;
  /** Video Tool can download a copy for this system and processor. */
  protected readonly installable = computed(() => this.ytDlp.status()?.installable ?? false);
  private readonly progress = computed(() => {
    const install = this.ytDlp.install();
    return install.step === 'installing' ? install.progress : null;
  });
  /** Whole percents of the download; `null` while its size is unknown. */
  protected readonly percent = computed(() => {
    const progress = this.progress();
    const total = progress?.totalBytes ?? 0;
    return progress === null || total === 0
      ? null
      : Math.floor((progress.receivedBytes / total) * 100);
  });
  /** `12.3 MB of 23.6 MB`. */
  protected readonly received = computed(() => {
    const progress = this.progress();
    if (progress === null) {
      return '';
    }
    const received = formatFileSize(progress.receivedBytes, this.locale);
    return progress.totalBytes === null
      ? received
      : `${received} of ${formatFileSize(progress.totalBytes, this.locale)}`;
  });
  protected readonly error = computed(() => {
    const install = this.ytDlp.install();
    return install.step === 'error' ? install.message : null;
  });

  protected install(): void {
    if (!this.installing()) {
      void this.ytDlp.installLatest();
    }
  }

  protected findAgain(): void {
    if (!this.looking() && !this.installing()) {
      void this.ytDlp.findAgain();
    }
  }
}
