import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { SaveToSection } from './save-to-section';

describe('SaveToSection', () => {
  let desktop: FakeDesktop;
  let settings: SettingsStore;
  let fixture: ComponentFixture<SaveToSection>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  afterEach(() => {
    host.remove();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const mount = async (): Promise<void> => {
    await TestBed.inject(EnvironmentStore).load();
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(SaveToSection);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  };
  const path = (): Element | null => host.querySelector('.path');
  const button = (label: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find((candidate) => text(candidate) === label);

  it('saves in the Videos folder unless told otherwise', async () => {
    await mount();
    expect(text(host.querySelector('h2'))).toBe('Save to');
    expect(text(path())).toBe('C:\\Users\\Sébastien\\Videos');
    expect(path()?.getAttribute('title')).toBe('C:\\Users\\Sébastien\\Videos');
    expect(button('Use Videos folder')).toBeUndefined();
  });

  it('saves in the folder chosen', async () => {
    desktop.respond('chooseDownloadFolder', () => Promise.resolve('E:\\Téléchargements'));
    await mount();
    button('Choose…')?.click();
    await render();
    expect(text(path())).toBe('E:\\Téléchargements');
    expect(settings.download().folder).toBe('E:\\Téléchargements');
    expect(desktop.settings.download.folder).toBe('E:\\Téléchargements');
  });

  it('keeps the folder when the dialog is canceled', async () => {
    await mount();
    button('Choose…')?.click();
    await render();
    expect(desktop.callsTo('chooseDownloadFolder')).toHaveLength(1);
    expect(text(path())).toBe('C:\\Users\\Sébastien\\Videos');
  });

  it('opens the folder in the file manager', async () => {
    await mount();
    button('Open')?.click();
    await render();
    expect(desktop.callsTo('openDownloadFolder')).toEqual([[]]);
  });

  it('goes back to the Videos folder, leaving the focus on Choose…', async () => {
    desktop.settings = {
      ...desktop.settings,
      download: { ...desktop.settings.download, folder: 'E:\\Téléchargements' },
    };
    await TestBed.inject(SettingsStore).load();
    await mount();
    const reset = button('Use Videos folder');
    reset?.focus();
    reset?.click();
    await render();
    expect(text(path())).toBe('C:\\Users\\Sébastien\\Videos');
    expect(desktop.settings.download.folder).toBeNull();
    expect(button('Use Videos folder')).toBeUndefined();
    expect(document.activeElement).toBe(button('Choose…'));
  });

  it('names the Movies folder on macOS', async () => {
    desktop.platform = 'darwin';
    await mount();
    settings.updateDownload({ folder: '/Volumes/Archive' });
    await render();
    expect(button('Use Movies folder')).toBeDefined();
  });
});
