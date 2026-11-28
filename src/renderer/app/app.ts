import { Component, inject } from '@angular/core';
import { TOOL_IDS } from '@shared/model';
import { DESKTOP } from './core/desktop';
import { FileDrop } from './core/file-drop';
import { ItemsStore } from './core/items-store';
import type { View } from './core/navigation-store';
import { NavigationStore } from './core/navigation-store';
import { DownloadTool } from './download/download-tool/download-tool';
import { SettingsPage } from './settings/settings-page';
import { NavRail } from './shell/nav-rail/nav-rail';
import { TreatmentsTool } from './treatments/treatments-tool/treatments-tool';
import { IconSprite } from './ui/icon/icon-sprite';

/**
 * The single window: the navigation on the left, the view it shows on the right. Each view keeps
 * what must outlive it (the lists, the options, the downloads) in root services, so that leaving
 * it loses nothing.
 */
@Component({
  selector: 'app-root',
  imports: [IconSprite, NavRail, TreatmentsTool, DownloadTool, SettingsPage],
  templateUrl: './app.html',
  styleUrl: './app.css',
  host: {
    '(document:dragenter)': 'drop.enter($event)',
    '(document:dragover)': 'drop.over($event)',
    '(document:dragleave)': 'drop.leave($event)',
    '(document:drop)': 'drop.drop($event)',
    '(document:keydown)': 'onGlobalKeydown($event)',
  },
})
export class App {
  private readonly items = inject(ItemsStore);
  private readonly isMac = inject(DESKTOP).platform === 'darwin';
  protected readonly drop = inject(FileDrop);
  protected readonly navigation = inject(NavigationStore);

  /** Ctrl+1, Ctrl+2… show the tools, Ctrl+, Settings, and Ctrl+O adds videos to the treatments. */
  protected onGlobalKeydown(event: KeyboardEvent): void {
    const modifier = this.isMac ? event.metaKey : event.ctrlKey;
    if (!modifier || event.shiftKey || event.altKey) {
      return;
    }
    const view = shortcutView(event);
    if (view !== null) {
      event.preventDefault();
      this.navigation.open(view);
    } else if (event.key.toLowerCase() === 'o' && this.navigation.view() === 'treatments') {
      event.preventDefault();
      void this.items.choose();
    }
  }
}

/**
 * The view a shortcut key shows; `null` for other keys. Digits are also read by their place: on
 * an AZERTY keyboard, the key of 1 types `&` unless Shift is down.
 */
function shortcutView(event: KeyboardEvent): View | null {
  if (event.key === ',') {
    return 'settings';
  }
  const digit = /^Digit(\d)$/.exec(event.code)?.[1] ?? /^\d$/.exec(event.key)?.[0];
  return digit === undefined ? null : (TOOL_IDS[Number(digit) - 1] ?? null);
}
