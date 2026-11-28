import { Component, computed, input } from '@angular/core';

export type IconName =
  | 'alert'
  | 'ban'
  | 'check'
  | 'chevron-down'
  | 'chevron-up'
  | 'circle-check'
  | 'circle-x'
  | 'clock'
  | 'copy'
  | 'download'
  | 'external-link'
  | 'film'
  | 'folder-open'
  | 'link'
  | 'loader'
  | 'music'
  | 'pause'
  | 'play'
  | 'plus'
  | 'refresh-cw'
  | 'rotate-ccw'
  | 'scissors'
  | 'settings'
  | 'square'
  | 'x';

/** A symbol from the sprite rendered once by `IconSprite`; sized by `font-size`, coloured by `color`. */
@Component({
  selector: 'app-icon',
  template: `<svg aria-hidden="true" focusable="false"><use [attr.href]="href()" /></svg>`,
  styleUrl: './icon.css',
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly href = computed(() => `#icon-${this.name()}`);
}
