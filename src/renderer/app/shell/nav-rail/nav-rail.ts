import { Component, inject } from '@angular/core';
import type { ToolId } from '@shared/model';
import { TOOL_IDS } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import type { View } from '../../core/navigation-store';
import { NavigationStore } from '../../core/navigation-store';
import type { IconName } from '../../ui/icon/icon';
import { Icon } from '../../ui/icon/icon';

interface Entry {
  readonly view: View;
  readonly label: string;
  readonly icon: IconName;
  /** `Treatments (Ctrl+1)`. */
  readonly title: string;
}

const TOOLS: Readonly<Record<ToolId, { readonly label: string; readonly icon: IconName }>> = {
  treatments: { label: 'Treatments', icon: 'scissors' },
  download: { label: 'Download', icon: 'download' },
};

/**
 * The navigation, down the left side of the window: the tools, in order, then Settings at the
 * bottom. On macOS, its top is left to the traffic lights, and moves the window.
 */
@Component({
  selector: 'app-nav-rail',
  imports: [Icon],
  templateUrl: './nav-rail.html',
  styleUrl: './nav-rail.css',
})
export class NavRail {
  private readonly navigation = inject(NavigationStore);

  protected readonly mac = inject(DESKTOP).platform === 'darwin';
  protected readonly view = this.navigation.view;
  /** The shortcuts are those the window answers to: Ctrl+1 for the first tool, and so on. */
  protected readonly entries: readonly Entry[] = [
    ...TOOL_IDS.map((tool, index) => this.entry(tool, TOOLS[tool], String(index + 1))),
    this.entry('settings', { label: 'Settings', icon: 'settings' }, ','),
  ];

  protected open(view: View): void {
    this.navigation.open(view);
  }

  private entry(
    view: View,
    { label, icon }: { readonly label: string; readonly icon: IconName },
    key: string,
  ): Entry {
    return { view, label, icon, title: `${label} (${this.mac ? '⌘' : 'Ctrl+'}${key})` };
  }
}
