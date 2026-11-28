import type { ElementRef } from '@angular/core';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { TREATMENTS_PANEL_WIDTHS } from '@shared/model';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { Toolbar } from '../../toolbar/toolbar';
import { Icon } from '../../ui/icon/icon';
import { Splitter } from '../../ui/splitter/splitter';
import { Workspace } from '../../workspace/workspace';
import { AudioSection } from '../audio-section/audio-section';
import { OutputSection } from '../output-section/output-section';
import { ProcessBar } from '../process-bar/process-bar';
import { TrimSection } from '../trim-section/trim-section';

/** The video list keeps at least this much of the window, however wide the panel is made. */
const WORKSPACE_MIN_WIDTH = 360;

/**
 * The treatments tool: the video list on the left, the treatments on the right, in a panel whose
 * width the handle between them sets, and the settings keep.
 */
@Component({
  selector: 'app-treatments-tool',
  imports: [
    Icon,
    Toolbar,
    Workspace,
    AudioSection,
    TrimSection,
    OutputSection,
    ProcessBar,
    Splitter,
  ],
  templateUrl: './treatments-tool.html',
  styleUrl: './treatments-tool.css',
})
export class TreatmentsTool {
  private readonly settings = inject(SettingsStore);
  protected readonly environment = inject(EnvironmentStore);
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');

  protected readonly minWidth = TREATMENTS_PANEL_WIDTHS.min;
  protected readonly defaultWidth = TREATMENTS_PANEL_WIDTHS.default;
  /** The width the body has room for, the video list keeping its share. */
  private readonly room = signal<number>(TREATMENTS_PANEL_WIDTHS.max);
  protected readonly maxWidth = computed(() =>
    Math.max(this.minWidth, Math.min(TREATMENTS_PANEL_WIDTHS.max, this.room())),
  );
  /** While the handle is dragged: the width it gives. */
  private readonly dragged = signal<number | null>(null);
  /** The width shown: the one kept, within what the window has room for. */
  protected readonly panelWidth = computed(() =>
    Math.min(this.maxWidth(), this.dragged() ?? this.settings.layout().treatmentsPanelWidth),
  );

  constructor() {
    // Leaving for another view drops the text typed in the trim fields, valid or not. The recipe
    // kept the last valid lengths, which the fields show when the treatments come back: a field
    // left invalid would otherwise keep Process unavailable, with nothing on screen to say why.
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => {
      this.settings.setTrimValidity('trimStart', true);
      this.settings.setTrimValidity('trimEnd', true);
    });
    afterNextRender(() => {
      const observer = new ResizeObserver(([entry]) => {
        if (entry !== undefined) {
          this.room.set(Math.floor(entry.contentRect.width) - WORKSPACE_MIN_WIDTH);
        }
      });
      observer.observe(this.body().nativeElement);
      destroyRef.onDestroy(() => {
        observer.disconnect();
      });
    });
  }

  protected onResized(width: number): void {
    this.dragged.set(width);
  }

  protected onCommitted(width: number): void {
    this.dragged.set(null);
    void this.settings.updateLayout({ treatmentsPanelWidth: width });
  }
}
