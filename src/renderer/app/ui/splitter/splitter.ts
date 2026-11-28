import { Component, DOCUMENT, inject, input, output, signal } from '@angular/core';

/** How far an arrow key moves it, in pixels; with Shift, four times as far. */
const KEY_STEP = 16;

/**
 * The handle between two panes, which sets the width of the one after it (a panel on the right):
 * dragged with the pointer, moved with the arrow keys (Home and End go to the widest and the
 * narrowest), back to the default width with a double click. `resized` follows a drag; `committed`
 * gives the width to keep, once dropped or moved by a key.
 */
@Component({
  selector: 'app-splitter',
  template: '',
  styleUrl: './splitter.css',
  host: {
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    '[attr.aria-label]': 'label()',
    '[attr.aria-valuenow]': 'value()',
    '[attr.aria-valuemin]': 'min()',
    '[attr.aria-valuemax]': 'max()',
    '[title]': 'label()',
    '[class.dragging]': 'dragging()',
    '(pointerdown)': 'onPointerDown($event)',
    '(pointermove)': 'onPointerMove($event)',
    '(pointerup)': 'onPointerUp()',
    '(pointercancel)': 'onPointerUp()',
    '(keydown)': 'onKeydown($event)',
    '(dblclick)': 'commit(defaultValue())',
  },
})
export class Splitter {
  private readonly root = inject(DOCUMENT).documentElement;

  /** The width of the pane, in CSS pixels. */
  readonly value = input.required<number>();
  readonly min = input.required<number>();
  readonly max = input.required<number>();
  /** What a double click goes back to. */
  readonly defaultValue = input.required<number>();
  /** Says what it resizes, for screen readers and as a tooltip. */
  readonly label = input.required<string>();
  readonly resized = output<number>();
  readonly committed = output<number>();

  protected readonly dragging = signal(false);
  /** Where the drag started, the width then, and the width it gives now. */
  private drag: { readonly x: number; readonly value: number; width: number } | null = null;

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    this.drag = { x: event.clientX, value: this.value(), width: this.value() };
    this.dragging.set(true);
    // The pointer may leave the handle while it drags: it keeps the cursor of a resize.
    this.root.style.cursor = 'col-resize';
  }

  protected onPointerMove(event: PointerEvent): void {
    if (this.drag !== null) {
      // The pane is on the right: moving left widens it.
      this.drag.width = this.clamp(this.drag.value + this.drag.x - event.clientX);
      this.resized.emit(this.drag.width);
    }
  }

  /** Dropped, or taken away (`pointercancel`, whose position means nothing): the last width. */
  protected onPointerUp(): void {
    if (this.drag === null) {
      return;
    }
    const { width } = this.drag;
    this.drag = null;
    this.dragging.set(false);
    this.root.style.cursor = '';
    this.commit(width);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const widths: Readonly<Record<string, number>> = {
      ArrowLeft: this.value() + step,
      ArrowRight: this.value() - step,
      Home: this.max(),
      End: this.min(),
    };
    const width = widths[event.key];
    if (width !== undefined) {
      event.preventDefault();
      this.commit(width);
    }
  }

  protected commit(width: number): void {
    this.committed.emit(this.clamp(width));
  }

  private clamp(width: number): number {
    return Math.round(Math.min(this.max(), Math.max(this.min(), width)));
  }
}
