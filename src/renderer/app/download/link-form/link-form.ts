import {
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { downloadOptionsIssue, normalizeUrl } from '@shared/download';
import { DownloadsStore } from '../../core/downloads-store';
import { SettingsStore } from '../../core/settings-store';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { Icon } from '../../ui/icon/icon';
import { impersonationIssue } from '../download-options';

const INVALID_LINK = 'Enter a link that starts with http:// or https://.';
const NO_LINK_DROPPED = 'Drop a link that starts with http:// or https://.';

/**
 * The link to download, and the button that queues it with the options of the panel, or says why
 * it cannot. What is typed stays in `DownloadsStore`, for the next visit to the tool.
 */
@Component({
  selector: 'app-link-form',
  imports: [Icon],
  templateUrl: './link-form.html',
  styleUrl: './link-form.css',
})
export class LinkForm {
  private readonly downloads = inject(DownloadsStore);
  private readonly settings = inject(SettingsStore);
  private readonly ytDlp = inject(YtDlpStore);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  /** A link is dragged over the download tool: dropped, it would go into the field. */
  readonly dropping = input(false);

  protected readonly draft = this.downloads.draft;
  /** Why the link was not queued: it is not one, or the main process refused it. */
  protected readonly error = signal<string | null>(null);
  /** The error is about the text of the field. */
  protected readonly invalid = signal(false);
  protected readonly adding = signal(false);
  /** Why Download is unavailable; `null` when it is not. */
  protected readonly blocker = computed(() => {
    if (this.ytDlp.installing()) {
      // Updating a copy that was found shows no banner: say what Download waits for.
      return this.ytDlp.found() === null
        ? 'Wait for yt-dlp to finish downloading.'
        : 'yt-dlp is being updated: Download comes back once it is done.';
    }
    // Also while looking again, which downloads would wait for.
    if (this.ytDlp.status() === null || this.ytDlp.looking()) {
      return 'Looking for yt-dlp…';
    }
    if (this.ytDlp.missing()) {
      return 'Install yt-dlp to download videos.';
    }
    const options = this.settings.download();
    return downloadOptionsIssue(options) ?? impersonationIssue(options, this.ytDlp.found());
  });

  focus(): void {
    this.field().nativeElement.focus();
  }

  /** A link dropped on the tool takes the place of what was typed; `null`: the drop held none. */
  fill(link: string | null): void {
    if (link === null) {
      this.showError(NO_LINK_DROPPED, false);
    } else {
      this.draft.set(link);
      this.showError(null, false);
    }
    this.focus();
  }

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLInputElement).value);
    this.showError(null, false);
  }

  /** Enter or Download: queues the link, then empties the field for the next one. */
  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.blocker() !== null || this.adding()) {
      return;
    }
    const link = normalizeUrl(this.draft());
    if (link === null) {
      this.showError(INVALID_LINK, true);
      return;
    }
    this.showError(null, false);
    this.adding.set(true);
    const typed = this.draft();
    try {
      await this.downloads.add(link);
      // Another link typed or dropped meanwhile stays, and so does the focus, wherever it went.
      if (this.draft() === typed) {
        this.draft.set('');
      }
      const active = this.document.activeElement;
      if (active === null || active === this.document.body || this.host.contains(active)) {
        this.focus();
      }
    } catch (error) {
      this.showError(error instanceof Error ? error.message : String(error), false);
    } finally {
      this.adding.set(false);
    }
  }

  private showError(message: string | null, invalid: boolean): void {
    this.error.set(message);
    this.invalid.set(invalid);
  }
}
