import type { ElementRef } from '@angular/core';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  Injector,
  input,
  viewChild,
} from '@angular/core';
import type { YtDlpInfo } from '@shared/model';
import { IMPERSONATE_TARGETS } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { Icon } from '../../ui/icon/icon';

/**
 * The command that updates a copy of yt-dlp installed outside Video Tool, guessed from where it
 * is; `null` when its path tells nothing. Windows paths are matched whatever their case.
 */
export function updateCommand(path: string, platform: string): string | null {
  const lower = path.toLowerCase();
  if (lower.includes('winget')) {
    return 'winget upgrade yt-dlp.yt-dlp';
  }
  if (lower.includes('scoop')) {
    return 'scoop update yt-dlp';
  }
  if (lower.includes('chocolatey')) {
    return 'choco upgrade yt-dlp';
  }
  if (
    path.includes('/opt/homebrew/') ||
    path.includes('/Cellar/') ||
    path.includes('/.linuxbrew/') ||
    (platform === 'darwin' && path.startsWith('/usr/local/bin/'))
  ) {
    return 'brew upgrade yt-dlp';
  }
  if (lower.includes('pipx')) {
    return 'pipx upgrade yt-dlp';
  }
  if (path.includes('/snap/')) {
    return 'sudo snap refresh yt-dlp';
  }
  return null;
}

/**
 * Below yt-dlp in Settings: a check, on request, for a newer release on GitHub, and what to do
 * about one. Video Tool updates its own copy; a copy installed otherwise is updated the way it was
 * installed, or replaced by Video Tool’s own.
 */
@Component({
  selector: 'app-yt-dlp-update',
  imports: [Icon],
  templateUrl: './yt-dlp-update.html',
  styleUrl: './yt-dlp-update.css',
})
export class YtDlpUpdate {
  private readonly ytDlp = inject(YtDlpStore);
  private readonly platform = inject(DESKTOP).platform;
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly checkButton = viewChild.required<ElementRef<HTMLButtonElement>>('checkButton');

  /** The copy in use. */
  readonly info = input.required<YtDlpInfo>();
  /** Video Tool can download its own copy for this system. */
  readonly installable = input.required<boolean>();

  protected readonly check = this.ytDlp.updateCheck;
  protected readonly installing = this.ytDlp.installing;
  /** The check found a newer release. */
  protected readonly outdated = computed(() => {
    const check = this.check();
    return check.step === 'done' && check.comparison === 'outdated';
  });
  /**
   * What the user can do about a newer release, here. A copy installed otherwise that lacks
   * browsers to pass for gets Video Tool’s own copy offered above already, by its impersonation.
   */
  protected readonly action = computed((): 'update' | 'replace' | null => {
    const info = this.info();
    if (!this.outdated()) {
      return null;
    }
    if (info.source === 'managed') {
      return 'update';
    }
    const everyBrowser = IMPERSONATE_TARGETS.every((target) =>
      info.impersonateTargets.includes(target),
    );
    return this.installable() && everyBrowser ? 'replace' : null;
  });
  protected readonly command = computed(() => updateCommand(this.info().path, this.platform));

  focus(): void {
    this.checkButton().nativeElement.focus();
  }

  protected checkForUpdates(): void {
    // yt-dlp may have been updated outside Video Tool since it was found: it is looked for again,
    // so that the version compared is the one installed now.
    void this.ytDlp.findAgain();
    void this.ytDlp.checkForUpdates();
  }

  protected async install(): Promise<void> {
    await this.ytDlp.installLatest();
    if (this.destroyRef.destroyed) {
      return;
    }
    // Update goes away once yt-dlp is up to date, and the focus with it: Check for updates gets
    // it, unless it went somewhere else meanwhile.
    afterNextRender(
      () => {
        const active = this.document.activeElement;
        if (active === null || active === this.document.body) {
          this.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
