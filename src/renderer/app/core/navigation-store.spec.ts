import { TestBed } from '@angular/core/testing';
import { DEFAULT_SETTINGS } from '@shared/model';
import { environment, FakeDesktop, settle } from '../testing/fake-desktop';
import { DESKTOP } from './desktop';
import { EnvironmentStore } from './environment-store';
import { NavigationStore } from './navigation-store';
import { SettingsStore } from './settings-store';

describe('NavigationStore', () => {
  let desktop: FakeDesktop;

  beforeEach(() => {
    desktop = new FakeDesktop();
    desktop.settings = { ...DEFAULT_SETTINGS, tool: 'download' };
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  /** As the app initializer does, then shows the window. */
  const start = async (): Promise<NavigationStore> => {
    await TestBed.inject(SettingsStore).load();
    await TestBed.inject(EnvironmentStore).load();
    return TestBed.inject(NavigationStore);
  };
  const savedTools = (): unknown[] => desktop.callsTo('updateSettings').map(([patch]) => patch);

  it('opens on the tool shown last, without saving it again', async () => {
    const navigation = await start();
    expect(navigation.view()).toBe('download');
    expect(savedTools()).toEqual([]);
  });

  it('opens on the treatments when the launch was asked to open videos, and keeps them', async () => {
    desktop.respond('getEnvironment', () => Promise.resolve({ ...environment, openedFiles: true }));
    const navigation = await start();
    expect(navigation.view()).toBe('treatments');
    await settle();
    expect(savedTools()).toEqual([{ tool: 'treatments' }]);
  });

  it('saves each tool shown, as the one to open on next time', async () => {
    const navigation = await start();
    navigation.open('treatments');
    expect(navigation.view()).toBe('treatments');
    await settle();
    expect(savedTools()).toEqual([{ tool: 'treatments' }]);
    expect(desktop.settings.tool).toBe('treatments');
  });

  it('never opens on Settings, which is not a tool', async () => {
    const navigation = await start();
    navigation.open('settings');
    expect(navigation.view()).toBe('settings');
    await settle();
    expect(savedTools()).toEqual([]);
    expect(TestBed.inject(SettingsStore).tool()).toBe('download');
  });

  it('shows the treatments when the system opens videos with the app', async () => {
    const navigation = await start();
    navigation.open('settings');
    desktop.emitFilesOpened();
    expect(navigation.view()).toBe('treatments');
    await settle();
    expect(savedTools()).toEqual([{ tool: 'treatments' }]);
  });

  it('shows the treatments for videos opened while the window was starting', async () => {
    await TestBed.inject(SettingsStore).load();
    const environmentStore = TestBed.inject(EnvironmentStore);
    // Before the rest of the window listens: only the environment store hears it.
    desktop.emitFilesOpened();
    await environmentStore.load();
    expect(TestBed.inject(NavigationStore).view()).toBe('treatments');
  });
});
