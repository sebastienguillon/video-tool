import { computed, DestroyRef, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import type { SettingsPatch } from '@shared/desktop-api';
import { createLogger } from '@shared/log';
import type {
  DownloadOptions,
  LayoutSettings,
  OutputLocation,
  OutputSettings,
  Recipe,
  ToolId,
  Trim,
} from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { DESKTOP } from './desktop';

const log = createLogger('settings');

/** Startup never waits longer than this for stored settings. */
const LOAD_TIMEOUT_MS = 2_000;
/** Typing in a trim field changes the recipe at every keystroke: saves wait for a pause. */
const SAVE_DELAY_MS = 400;

export type TrimField = 'trimStart' | 'trimEnd';

/**
 * The treatments, the output location, the tool shown and the download options, persisted by the
 * main process so that they survive a restart. The recipe and the download options are saved after
 * a pause in changes, as they change at every keystroke in a text field; the rest at once.
 * Downloads take their options from the renderer, so they never wait for a save.
 */
@Injectable({ providedIn: 'root' })
export class SettingsStore {
  private readonly desktop = inject(DESKTOP);
  private readonly currentRecipe = signal<Recipe>(DEFAULT_SETTINGS.recipe);
  private readonly currentOutput = signal<OutputSettings>(DEFAULT_SETTINGS.output);
  private readonly currentTool = signal<ToolId>(DEFAULT_SETTINGS.tool);
  private readonly currentDownload = signal<DownloadOptions>(DEFAULT_SETTINGS.download);
  private readonly currentLayout = signal<LayoutSettings>(DEFAULT_SETTINGS.layout);
  private readonly invalidTrims = signal<ReadonlySet<TrimField>>(new Set());
  /** The recipe and download options as the main process has them, last loaded or sent. */
  private savedRecipe = DEFAULT_SETTINGS.recipe;
  private savedDownload = DEFAULT_SETTINGS.download;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  readonly recipe = this.currentRecipe.asReadonly();
  readonly output = this.currentOutput.asReadonly();
  /** The tool shown last, which the window opens on. */
  readonly tool = this.currentTool.asReadonly();
  readonly download = this.currentDownload.asReadonly();
  /** How the window is laid out: the width of the treatments panel, the download options shown. */
  readonly layout = this.currentLayout.asReadonly();
  /** A trim field holds text that is not a length: the recipe still has the last valid one. */
  readonly trimInputInvalid = computed(() => this.invalidTrims().size > 0);

  constructor() {
    // A change made just before the window closes is not lost.
    const view = inject(DOCUMENT).defaultView;
    const flush = (): void => {
      void this.flush();
    };
    view?.addEventListener('beforeunload', flush);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.saveTimer);
      view?.removeEventListener('beforeunload', flush);
    });
  }

  /** Loads the stored settings; used as an app initializer so that the first render is final. */
  async load(): Promise<void> {
    const timeout = new Promise<null>((resolve) => setTimeout(resolve, LOAD_TIMEOUT_MS, null));
    const settings = await Promise.race([this.desktop.getSettings(), timeout]).catch(
      (error: unknown) => {
        log.warn('Cannot load the settings:', error);
        return null;
      },
    );
    if (settings) {
      this.savedRecipe = settings.recipe;
      this.savedDownload = settings.download;
      this.currentRecipe.set(settings.recipe);
      this.currentOutput.set(settings.output);
      this.currentTool.set(settings.tool);
      this.currentDownload.set(settings.download);
      this.currentLayout.set(settings.layout);
    }
  }

  updateRecipe(patch: Partial<Recipe>): void {
    const next: Recipe = { ...this.currentRecipe(), ...patch };
    if (sameRecipe(next, this.currentRecipe())) {
      return;
    }
    this.currentRecipe.set(next);
    this.saveLater();
  }

  setTrimValidity(field: TrimField, valid: boolean): void {
    const invalid = this.invalidTrims();
    if (invalid.has(field) === !valid) {
      return;
    }
    const next = new Set(invalid);
    if (valid) {
      next.delete(field);
    } else {
      next.add(field);
    }
    this.invalidTrims.set(next);
  }

  async setOutput(output: OutputSettings): Promise<void> {
    this.currentOutput.set(output);
    await this.save({ output }, 'Cannot save the output settings:');
  }

  /**
   * Saving in a folder needs one: when none was chosen yet, it is asked for, and the results stay
   * next to the videos if the dialog is canceled.
   */
  async setLocation(location: OutputLocation): Promise<void> {
    const current = this.currentOutput();
    if (location === current.location) {
      return;
    }
    if (location === 'beside' || current.folder !== null) {
      await this.setOutput({ ...current, location });
      return;
    }
    // Shown as chosen while the dialog is open.
    this.currentOutput.set({ location, folder: null });
    if (!(await this.chooseOutputFolder())) {
      this.currentOutput.set(current);
    }
  }

  /** Asks for the output folder, and saves in it; resolves to whether one was chosen. */
  async chooseOutputFolder(): Promise<boolean> {
    let folder: string | null = null;
    try {
      folder = await this.desktop.chooseOutputFolder();
    } catch (error) {
      log.warn('Cannot ask for the output folder:', error);
    }
    if (folder === null) {
      return false;
    }
    await this.setOutput({ location: 'folder', folder });
    return true;
  }

  /** Shows another tool; it is the one the window opens on next time. */
  /** Changes the layout, saved at once: it changes at the end of a drag, or of a click. */
  async updateLayout(patch: Partial<LayoutSettings>): Promise<void> {
    const current = this.currentLayout();
    const next: LayoutSettings = { ...current, ...patch };
    if (
      next.treatmentsPanelWidth === current.treatmentsPanelWidth &&
      next.downloadOptionsOpen === current.downloadOptionsOpen
    ) {
      return;
    }
    this.currentLayout.set(next);
    await this.save({ layout: next }, 'Cannot save the layout:');
  }

  async setTool(tool: ToolId): Promise<void> {
    if (tool === this.currentTool()) {
      return;
    }
    this.currentTool.set(tool);
    await this.save({ tool }, 'Cannot save the tool shown:');
  }

  /** Changes download options; saved after a pause, as typing in a text field changes them too. */
  updateDownload(patch: Partial<DownloadOptions>): void {
    const next: DownloadOptions = { ...this.currentDownload(), ...patch };
    if (sameDownload(next, this.currentDownload())) {
      return;
    }
    this.currentDownload.set(next);
    this.saveLater();
  }

  /** Asks for the download folder, and saves there from now on; resolves to whether one was chosen. */
  async chooseDownloadFolder(): Promise<boolean> {
    let folder: string | null = null;
    try {
      folder = await this.desktop.chooseDownloadFolder();
    } catch (error) {
      log.warn('Cannot ask for the download folder:', error);
    }
    if (folder === null) {
      return false;
    }
    this.updateDownload({ folder });
    await this.flush();
    return true;
  }

  /** Saves downloads in the user's Videos folder again. */
  async resetDownloadFolder(): Promise<void> {
    this.updateDownload({ folder: null });
    await this.flush();
  }

  /** Saves the changes still waiting for their pause, now. */
  async flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    const recipe = this.currentRecipe();
    const download = this.currentDownload();
    const patch: SettingsPatch = {
      ...(recipe === this.savedRecipe ? {} : { recipe }),
      ...(download === this.savedDownload ? {} : { download }),
    };
    if (Object.keys(patch).length === 0) {
      return;
    }
    this.savedRecipe = recipe;
    this.savedDownload = download;
    await this.save(patch, 'Cannot save the settings:');
  }

  private saveLater(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.flush();
    }, SAVE_DELAY_MS);
  }

  private async save(patch: SettingsPatch, failure: string): Promise<void> {
    try {
      await this.desktop.updateSettings(patch);
    } catch (error) {
      log.warn(failure, error);
    }
  }
}

function sameTrim(a: Trim, b: Trim): boolean {
  return a.amount === b.amount && a.unit === b.unit;
}

function sameRecipe(a: Recipe, b: Recipe): boolean {
  return (
    a.audio === b.audio &&
    a.trackId === b.trackId &&
    a.loop === b.loop &&
    a.precision === b.precision &&
    sameTrim(a.trimStart, b.trimStart) &&
    sameTrim(a.trimEnd, b.trimEnd)
  );
}

/** Every option is a string, a boolean or `null`. */
function sameDownload(a: DownloadOptions, b: DownloadOptions): boolean {
  return (Object.keys(a) as (keyof DownloadOptions)[]).every((key) => a[key] === b[key]);
}
