import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { DownloadsStore } from '../../core/downloads-store';
import { EnvironmentStore } from '../../core/environment-store';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { CommandPreview } from './command-preview';

describe('CommandPreview', () => {
  let desktop: FakeDesktop;
  let settings: SettingsStore;
  let fixture: ComponentFixture<CommandPreview>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const mount = async (): Promise<void> => {
    await TestBed.inject(EnvironmentStore).load();
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(CommandPreview);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const command = (): string => text(host.querySelector('.command'));
  const copyButton = (): HTMLButtonElement =>
    host.querySelector('button[aria-label="Copy the command"]') as HTMLButtonElement;

  it('shows the plain command of the defaults, with the Videos folder', async () => {
    await mount();
    expect(text(host.querySelector('h2'))).toBe('Command');
    expect(command()).toBe(
      'yt-dlp --impersonate chrome -o "C:\\Users\\Sébastien\\Videos\\%(title)s.%(ext)s" <URL>',
    );
    expect(text(host.querySelector('.hint'))).toBe(
      'Video Tool adds options to follow the progress.',
    );
  });

  it('follows the options and the link typed', async () => {
    await mount();
    settings.updateDownload({
      folder: 'E:\\Vidéos 100%',
      quality: '1080',
      container: 'mp4',
      impersonateTarget: 'safari',
      noPlaylist: true,
      cookiesFrom: 'firefox',
    });
    TestBed.inject(DownloadsStore).draft.set(' https://www.youtube.com/watch?v=jNQXAC9IVRw&t=4 ');
    await render();
    const h264 = "[vcodec~='^(avc|h264)'][height<=?1080]";
    expect(command()).toBe(
      `yt-dlp --impersonate safari -f "bv*${h264}+ba/b${h264}/bv*+ba/b" -S res:1080,vcodec:h264,acodec:aac --merge-output-format mp4 --remux-video mp4 --no-playlist --cookies-from-browser firefox -o "E:\\Vidéos 100%%\\%(title)s.%(ext)s" "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=4"`,
    );

    settings.updateDownload({ impersonate: false, quality: 'audio', audioFormat: 'mp3' });
    TestBed.inject(DownloadsStore).draft.set('youtu.be/jNQXAC9IVRw');
    await render();
    expect(command()).toBe(
      'yt-dlp -x --audio-format mp3 --no-playlist --cookies-from-browser firefox -o "E:\\Vidéos 100%%\\%(title)s.%(ext)s" https://youtu.be/jNQXAC9IVRw',
    );
  });

  it('keeps <URL> while the text typed is not a link', async () => {
    await mount();
    TestBed.inject(DownloadsStore).draft.set('not a link');
    await render();
    expect(command()).toMatch(/ <URL>$/);
  });

  it('quotes for the shell of macOS and Linux elsewhere', async () => {
    desktop.platform = 'darwin';
    await mount();
    settings.updateDownload({ folder: '/Users/sébastien/Movies' });
    await render();
    expect(command()).toBe(
      "yt-dlp --impersonate chrome -o '/Users/sébastien/Movies/%(title)s.%(ext)s' <URL>",
    );
  });

  it('copies the command, and says so for two seconds', async () => {
    await mount();
    const status = host.querySelector('[aria-live="polite"]');
    const icon = (): string => copyButton().querySelector('use')?.getAttribute('href') ?? '';
    expect(text(status)).toBe('');
    expect(icon()).toBe('#icon-copy');
    // Only the timer of Copy is faked: rendering is driven by hand meanwhile.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      copyButton().click();
      await settle();
      fixture.detectChanges();
      expect(desktop.callsTo('copyText')).toEqual([[command()]]);
      expect(text(status)).toBe('Copied');
      expect(copyButton().getAttribute('title')).toBe('Copied');
      expect(icon()).toBe('#icon-check');

      vi.advanceTimersByTime(2_000);
      fixture.detectChanges();
      expect(text(status)).toBe('');
      expect(copyButton().getAttribute('title')).toBe('Copy the command');
      expect(icon()).toBe('#icon-copy');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says why it could not copy', async () => {
    desktop.respond('copyText', () =>
      Promise.reject(new Error("Error invoking remote method 'app:copy-text': Error: Too long.")),
    );
    await mount();
    copyButton().click();
    await render();
    expect(text(host.querySelector('[role="alert"]'))).toBe('Cannot copy the command: Too long.');
    expect(text(host.querySelector('[aria-live="polite"]'))).toBe('');
  });
});
