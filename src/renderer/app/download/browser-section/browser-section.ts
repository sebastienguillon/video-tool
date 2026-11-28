import { Component, computed, inject } from '@angular/core';
import type { CookiesBrowser, ImpersonateTarget } from '@shared/model';
import { SettingsStore } from '../../core/settings-store';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { Icon } from '../../ui/icon/icon';
import {
  COOKIES_CHOICES,
  IMPERSONATE_CHOICES,
  impersonationIssue,
  selectedValue,
} from '../download-options';

/**
 * What yt-dlp borrows from a browser: its looks, for the sites that only answer browsers, and its
 * cookies, for the videos that need a sign-in.
 */
@Component({
  selector: 'app-browser-section',
  imports: [Icon],
  templateUrl: './browser-section.html',
  styleUrl: './browser-section.css',
})
export class BrowserSection {
  private readonly settings = inject(SettingsStore);
  private readonly ytDlp = inject(YtDlpStore);

  protected readonly targets = IMPERSONATE_CHOICES;
  protected readonly browsers = COOKIES_CHOICES;
  protected readonly options = this.settings.download;
  /** The yt-dlp found cannot pass for the browser chosen. */
  protected readonly issue = computed(() => impersonationIssue(this.options(), this.ytDlp.found()));

  protected setImpersonate(event: Event): void {
    this.settings.updateDownload({ impersonate: (event.target as HTMLInputElement).checked });
  }

  protected setTarget(event: Event): void {
    this.settings.updateDownload({ impersonateTarget: selectedValue(event) as ImpersonateTarget });
  }

  /** The empty value is None. */
  protected setCookies(event: Event): void {
    const browser = selectedValue(event) as CookiesBrowser | '';
    this.settings.updateDownload({ cookiesFrom: browser === '' ? null : browser });
  }
}
