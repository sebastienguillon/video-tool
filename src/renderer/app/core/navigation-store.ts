import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import type { ToolId } from '@shared/model';
import { DESKTOP } from './desktop';
import { EnvironmentStore } from './environment-store';
import { SettingsStore } from './settings-store';

/** What the window shows: one of the tools, or Settings. */
export type View = ToolId | 'settings';

/**
 * The view the window shows. It opens on the tool shown last, which the settings keep; Settings is
 * a page, not a tool, so the window never opens on it. Videos the system asked the app to open are
 * in the video list: the treatments show then, at launch as later.
 */
@Injectable({ providedIn: 'root' })
export class NavigationStore {
  private readonly settings = inject(SettingsStore);
  private readonly environment = inject(EnvironmentStore);
  private readonly current = signal<View>(this.settings.tool());

  readonly view = this.current.asReadonly();

  constructor() {
    if (this.environment.filesOpened()) {
      this.open('treatments');
    }
    const unsubscribe = inject(DESKTOP).onFilesOpened(() => {
      this.open('treatments');
    });
    inject(DestroyRef).onDestroy(unsubscribe);
  }

  /** Shows `view`; a tool is also the one the window opens on next time. */
  open(view: View): void {
    this.current.set(view);
    if (view !== 'settings') {
      void this.settings.setTool(view);
    }
  }
}
