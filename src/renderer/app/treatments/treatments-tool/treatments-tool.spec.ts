import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DEFAULT_SETTINGS } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, settle } from '../../testing/fake-desktop';
import { TreatmentsTool } from './treatments-tool';

describe('TreatmentsTool', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<TreatmentsTool>;
  let host: HTMLElement;

  /** jsdom lays nothing out: the body observed is as wide as a window would make it. */
  let windowWidth = 1100;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
        }
        observe(): void {
          this.callback(
            [{ contentRect: { width: windowWidth } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        disconnect(): void {
          // Nothing to stop.
        }
      },
    );
  });

  afterEach(() => {
    host.remove();
    vi.unstubAllGlobals();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  /** As the app initializers do, then shows the tool, in a window `width` pixels wide. */
  const mount = async (width = 1100): Promise<void> => {
    windowWidth = width;
    await TestBed.inject(SettingsStore).load();
    await TestBed.inject(EnvironmentStore).load();
    fixture = TestBed.createComponent(TreatmentsTool);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  };
  const panel = (): HTMLElement => host.querySelector('aside.panel') as HTMLElement;
  const splitter = (): HTMLElement => host.querySelector('app-splitter') as HTMLElement;
  const press = async (key: string): Promise<void> => {
    splitter().dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
    await render();
  };

  it('shows the panel at the width kept, with a handle before it', async () => {
    desktop.settings = {
      ...DEFAULT_SETTINGS,
      layout: { ...DEFAULT_SETTINGS.layout, treatmentsPanelWidth: 420 },
    };
    await mount();
    expect(panel().style.width).toBe('420px');
    expect(splitter().nextElementSibling).toBe(panel());
    expect(splitter().getAttribute('aria-valuenow')).toBe('420');
    expect(splitter().getAttribute('aria-label')).toBe('Resize the treatments panel');
  });

  it('resizes the panel from its handle, and keeps the width', async () => {
    await mount();
    await press('ArrowLeft');
    expect(panel().style.width).toBe('356px');
    expect(desktop.callsTo('updateSettings')).toEqual([
      [{ layout: { treatmentsPanelWidth: 356, downloadOptionsOpen: true } }],
    ]);
  });

  it('leaves the video list its share of a narrow window', async () => {
    desktop.settings = {
      ...DEFAULT_SETTINGS,
      layout: { ...DEFAULT_SETTINGS.layout, treatmentsPanelWidth: 600 },
    };
    await mount(800);
    expect(panel().style.width).toBe('440px');
    expect(splitter().getAttribute('aria-valuemax')).toBe('440');
    await press('Home');
    expect(panel().style.width).toBe('440px');
  });
});
