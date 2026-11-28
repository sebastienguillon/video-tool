import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { normalizeUrl } from '@shared/download';
import { DownloadsStore } from '../../core/downloads-store';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { Icon } from '../../ui/icon/icon';
import { BrowserSection } from '../browser-section/browser-section';
import { CommandPreview } from '../command-preview/command-preview';
import { DownloadList } from '../download-list/download-list';
import { FileNameSection } from '../file-name-section/file-name-section';
import { LinkForm } from '../link-form/link-form';
import { OptionsSection } from '../options-section/options-section';
import { QualitySection } from '../quality-section/quality-section';
import { SaveToSection } from '../save-to-section/save-to-section';
import { YtDlpBanner } from '../yt-dlp-banner/yt-dlp-banner';

/**
 * The download tool: the link, the options of yt-dlp under it (which fold away under their
 * command), then the downloads. A link dragged from a browser and dropped anywhere on it goes into
 * the link field.
 */
@Component({
  selector: 'app-download-tool',
  imports: [
    Icon,
    YtDlpBanner,
    LinkForm,
    DownloadList,
    SaveToSection,
    QualitySection,
    BrowserSection,
    OptionsSection,
    FileNameSection,
    CommandPreview,
  ],
  templateUrl: './download-tool.html',
  styleUrl: './download-tool.css',
  host: {
    '(dragenter)': 'onDragOver($event)',
    '(dragover)': 'onDragOver($event)',
    '(dragleave)': 'onDragLeave($event)',
    '(drop)': 'onDrop($event)',
  },
})
export class DownloadTool {
  private readonly downloads = inject(DownloadsStore);
  private readonly ytDlp = inject(YtDlpStore);
  /** Downloads need ffmpeg to merge a video with its audio, to convert and to embed. */
  protected readonly environment = inject(EnvironmentStore);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly settings = inject(SettingsStore);
  private readonly linkForm = viewChild.required(LinkForm);

  protected readonly finishedCount = this.downloads.finishedCount;
  /** The options are shown; folded away, their command still says what they are. */
  protected readonly optionsOpen = computed(() => this.settings.layout().downloadOptionsOpen);
  /** A link is dragged over the tool: the link field shows where it will go. */
  protected readonly dropping = signal(false);
  private readonly empty = computed(() => this.downloads.items().length === 0);

  constructor() {
    // Nothing has the focus when the tool opens (at launch, or after a shortcut took the previous
    // view away with its focused element), nor once the banner (yt-dlp found or installed) or the
    // last row went with the button that had it: the link field, the next thing to use, gets it.
    afterRenderEffect(() => {
      this.ytDlp.missing();
      this.empty();
      const active = this.document.activeElement;
      if (active === null || active === this.document.body) {
        this.linkForm().focus();
      }
    });
  }

  protected toggleOptions(): void {
    void this.settings.updateLayout({ downloadOptionsOpen: !this.optionsOpen() });
  }

  protected clearFinished(): void {
    void this.downloads.clear('finished');
    // Clear finished is about to be disabled: the focus goes to the next thing to do.
    afterNextRender(() => this.linkForm().focus(), { injector: this.injector });
  }

  /**
   * Allows the drop of a link. Handled here, the drag is the tool's: the window, which refuses
   * files outside the treatments, leaves it alone (see `FileDrop`).
   */
  protected onDragOver(event: DragEvent): void {
    if (!carriesLink(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    this.dropping.set(true);
  }

  /** From element to element, the drag stays on the tool; only one to elsewhere leaves it. */
  protected onDragLeave(event: DragEvent): void {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !this.host.nativeElement.contains(next)) {
      this.dropping.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    if (!carriesLink(event) || !event.dataTransfer) {
      return;
    }
    event.preventDefault();
    this.dropping.set(false);
    this.linkForm().fill(droppedLink(event.dataTransfer));
  }
}

/**
 * Links come as `text/uri-list`, which a browser may send along with the file of an image, or as
 * text. Files alone, from the file manager, are left to the window.
 */
function carriesLink(event: DragEvent): boolean {
  const types = event.dataTransfer?.types ?? [];
  return (
    types.includes('text/uri-list') || (!types.includes('Files') && types.includes('text/plain'))
  );
}

/**
 * The first link the drop holds: browsers put links in `text/uri-list` (lines starting with `#` are
 * comments), and selected text in `text/plain`. `null` when it holds none.
 */
function droppedLink(data: DataTransfer): string | null {
  const uris = data
    .getData('text/uri-list')
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('#'));
  for (const candidate of [...uris, data.getData('text/plain')]) {
    const link = normalizeUrl(candidate);
    if (link !== null) {
      return link;
    }
  }
  return null;
}
