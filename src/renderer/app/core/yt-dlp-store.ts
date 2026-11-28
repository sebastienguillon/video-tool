import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { createLogger } from '@shared/log';
import type { InstallProgress, YtDlpRelease, YtDlpStatus } from '@shared/model';
import type { ReleaseComparison } from '@shared/yt-dlp-version';
import { compareWithRelease } from '@shared/yt-dlp-version';
import { DESKTOP, ipcErrorMessage } from './desktop';

const log = createLogger('yt-dlp');

/** A check for a newer yt-dlp, made on request: it asks GitHub. */
export type UpdateCheck =
  | { readonly step: 'idle' }
  | { readonly step: 'checking' }
  | {
      readonly step: 'done';
      readonly release: YtDlpRelease;
      /** Of the yt-dlp found when the check ended; `unknown` when none was. */
      readonly comparison: ReleaseComparison;
    }
  | { readonly step: 'error'; readonly message: string };

/** The download of Video Tool's own copy of yt-dlp. */
export type InstallState =
  | { readonly step: 'idle' }
  | { readonly step: 'installing'; readonly progress: InstallProgress | null }
  | { readonly step: 'done'; readonly version: string }
  | { readonly step: 'error'; readonly message: string };

/**
 * yt-dlp, as the main process found it, and what the user can do about it: look again, check
 * for a newer release, download Video Tool's own copy. Shared by Settings and the download tool,
 * so that an install started in one shows in the other, and outlives leaving either.
 */
@Injectable({ providedIn: 'root' })
export class YtDlpStore {
  private readonly desktop = inject(DESKTOP);
  private readonly current = signal<YtDlpStatus | null>(null);
  private readonly searching = signal(true);
  private readonly checkState = signal<UpdateCheck>({ step: 'idle' });
  private readonly installState = signal<InstallState>({ step: 'idle' });

  /** `null` until the first search ends. */
  readonly status = this.current.asReadonly();
  /** A search is on its way: the first one, or one the user asked for. */
  readonly looking = this.searching.asReadonly();
  /** The yt-dlp in use; `null` while looking, or when there is none. */
  readonly found = computed(() => this.current()?.found ?? null);
  /** Known to be missing: nothing can be downloaded. */
  readonly missing = computed(() => this.current() !== null && this.current()?.found === null);
  readonly updateCheck = this.checkState.asReadonly();
  readonly install = this.installState.asReadonly();
  readonly installing = computed(() => this.installState().step === 'installing');

  constructor() {
    const unsubscribe = this.desktop.onYtDlpInstallProgress((progress) => {
      if (this.installState().step === 'installing') {
        this.installState.set({ step: 'installing', progress });
      }
    });
    inject(DestroyRef).onDestroy(unsubscribe);
    void this.search(() => this.desktop.getYtDlp());
  }

  /** Looks for yt-dlp again: after installing it outside the app, say. */
  async findAgain(): Promise<void> {
    if (this.searching() || this.installing()) {
      return;
    }
    // What the last install said is about the yt-dlp found before: this search may find another.
    const install = this.installState();
    if (install.step === 'done' || install.step === 'error') {
      this.installState.set({ step: 'idle' });
    }
    await this.search(() => this.desktop.findYtDlp());
  }

  /** Asks GitHub for the latest release, and compares the yt-dlp found with it. */
  async checkForUpdates(): Promise<void> {
    if (this.checkState().step === 'checking') {
      return;
    }
    this.checkState.set({ step: 'checking' });
    try {
      const release = await this.desktop.latestYtDlpRelease();
      this.checkState.set({ step: 'done', release, comparison: this.compare(release) });
    } catch (error) {
      log.warn('Cannot check for a newer yt-dlp:', error);
      this.checkState.set({ step: 'error', message: ipcErrorMessage(error) });
    }
  }

  /** Downloads the latest yt-dlp as Video Tool's own copy, which is used from then on. */
  async installLatest(): Promise<void> {
    if (this.installing()) {
      return;
    }
    this.installState.set({ step: 'installing', progress: null });
    try {
      const status = await this.desktop.installYtDlp();
      this.current.set(status);
      this.installState.set({ step: 'done', version: status.found?.version ?? '' });
      // What the check said is out of date: the copy just installed is the latest release.
      const check = this.checkState();
      if (check.step === 'done') {
        this.checkState.set({ ...check, comparison: this.compare(check.release) });
      }
    } catch (error) {
      log.warn('Cannot install yt-dlp:', error);
      this.installState.set({ step: 'error', message: ipcErrorMessage(error) });
    }
  }

  private async search(find: () => Promise<YtDlpStatus>): Promise<void> {
    this.searching.set(true);
    try {
      this.current.set(await find());
      const check = this.checkState();
      if (check.step === 'done') {
        this.checkState.set({ ...check, comparison: this.compare(check.release) });
      }
    } catch (error) {
      log.error('Cannot look for yt-dlp:', error);
      this.current.set({ found: null, installable: false, jsRuntime: null });
    } finally {
      this.searching.set(false);
    }
  }

  private compare(release: YtDlpRelease): ReleaseComparison {
    const found = this.current()?.found;
    return found ? compareWithRelease(found.version, release.version) : 'unknown';
  }
}
