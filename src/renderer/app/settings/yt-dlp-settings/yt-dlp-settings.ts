import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  Injector,
  LOCALE_ID,
  viewChild,
} from '@angular/core';
import type { ImpersonateTarget, InstallProgress, YtDlpInfo } from '@shared/model';
import { IMPERSONATE_TARGETS } from '@shared/model';
import { YT_DLP_PAGE } from '@shared/yt-dlp-version';
import { DESKTOP } from '../../core/desktop';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { formatFileSize } from '../../ui/format/file-size-pipe';
import { Icon } from '../../ui/icon/icon';
import { YtDlpUpdate } from '../yt-dlp-update/yt-dlp-update';

/** The browsers yt-dlp can pass for, as people name them. */
const BROWSER_NAMES: Readonly<Record<ImpersonateTarget, string>> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
};

/** Commands that install yt-dlp, for whoever would rather install it themselves. */
const INSTALL_COMMANDS: Readonly<Record<string, string>> = {
  darwin: 'brew install yt-dlp',
  win32: 'winget install yt-dlp.yt-dlp',
};

/**
 * Linux distributions ship yt-dlp releases that many sites have outgrown: pipx installs the latest,
 * with curl_cffi, which impersonation needs.
 */
const LINUX_INSTALL_COMMAND = 'pipx install "yt-dlp[default,curl-cffi]"';

/**
 * Commands that install Deno, which yt-dlp runs YouTube's scripts with; elsewhere than on Windows
 * and macOS, Deno's own installer, into `~/.deno/bin`, where Video Tool has yt-dlp look.
 */
const DENO_COMMANDS: Readonly<Record<string, string>> = {
  darwin: 'brew install deno',
  win32: 'winget install DenoLand.Deno',
};
const DENO_INSTALLER = 'curl -fsSL https://deno.land/install.sh | sh';

/**
 * yt-dlp in Settings: the copy in use and what it can do, or what to do without one. Video Tool
 * downloads its own copy on request, from here or from the download tool: the progress shows in
 * both, as it lives in `YtDlpStore`.
 */
@Component({
  selector: 'app-yt-dlp-settings',
  imports: [Icon, YtDlpUpdate],
  templateUrl: './yt-dlp-settings.html',
  styleUrl: './yt-dlp-settings.css',
})
export class YtDlpSettings {
  private readonly platform = inject(DESKTOP).platform;
  private readonly locale = inject(LOCALE_ID);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly ytDlp = inject(YtDlpStore);
  private readonly update = viewChild(YtDlpUpdate);

  protected readonly installCommand = INSTALL_COMMANDS[this.platform] ?? LINUX_INSTALL_COMMAND;
  protected readonly denoCommand = DENO_COMMANDS[this.platform] ?? DENO_INSTALLER;
  protected readonly page = YT_DLP_PAGE;
  /** Video Tool can download its own copy for this system. */
  protected readonly installable = computed(() => this.ytDlp.status()?.installable ?? false);
  private readonly progress = computed((): InstallProgress | null => {
    const install = this.ytDlp.install();
    return install.step === 'installing' ? install.progress : null;
  });
  /** `12.3 MB of 23.6 MB` while Video Tool’s own copy downloads; `null` before its first bytes. */
  protected readonly received = computed(() => {
    const progress = this.progress();
    if (progress === null) {
      return null;
    }
    const received = formatFileSize(progress.receivedBytes, this.locale);
    return progress.totalBytes === null
      ? received
      : `${received} of ${formatFileSize(progress.totalBytes, this.locale)}`;
  });
  /** 0 to 1; `null` while the size is unknown. */
  protected readonly fraction = computed(() => {
    const progress = this.progress();
    const total = progress?.totalBytes ?? 0;
    return progress === null || total <= 0 ? null : Math.min(1, progress.receivedBytes / total);
  });
  protected readonly percent = computed(() => Math.floor((this.fraction() ?? 0) * 100));

  /** `Chrome, Edge, Firefox and Safari`. */
  protected browsers(targets: readonly ImpersonateTarget[]): string {
    const names = targets.map((target) => BROWSER_NAMES[target]);
    const last = names.pop();
    return names.length === 0 ? (last ?? '') : `${names.join(', ')} and ${last ?? ''}`;
  }

  /**
   * A copy installed otherwise may lack browsers to pass for, which the download tool needs, and
   * sends the user here for: Video Tool’s own copy has them all.
   */
  protected offersOwnCopy(info: YtDlpInfo): boolean {
    return (
      info.source === 'system' &&
      this.installable() &&
      IMPERSONATE_TARGETS.some((target) => !info.impersonateTargets.includes(target))
    );
  }

  protected async install(): Promise<void> {
    await this.ytDlp.installLatest();
    this.refocus();
  }

  protected async findAgain(): Promise<void> {
    await this.ytDlp.findAgain();
    this.refocus();
  }

  /**
   * The button pressed goes away once yt-dlp is found, and the focus with it: Check for updates
   * gets it, unless it went somewhere else meanwhile.
   */
  private refocus(): void {
    if (this.destroyRef.destroyed) {
      return;
    }
    afterNextRender(
      () => {
        const active = this.document.activeElement;
        if (active === null || active === this.document.body) {
          this.update()?.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
