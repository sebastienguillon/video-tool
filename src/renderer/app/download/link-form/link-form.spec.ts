import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { YtDlpStatus } from '@shared/model';
import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { DownloadsStore } from '../../core/downloads-store';
import { SettingsStore } from '../../core/settings-store';
import { YtDlpStore } from '../../core/yt-dlp-store';
import { FakeDesktop, jsRuntime, settle, text, ytDlpInfo } from '../../testing/fake-desktop';
import { LinkForm } from './link-form';

describe('LinkForm', () => {
  let desktop: FakeDesktop;
  let settings: SettingsStore;
  let fixture: ComponentFixture<LinkForm>;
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
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(LinkForm);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  };
  const field = (): HTMLInputElement => host.querySelector('input') as HTMLInputElement;
  const button = (): HTMLButtonElement => host.querySelector('button') as HTMLButtonElement;
  const reason = (): string => text(host.querySelector('#download-reason'));
  const error = (): string => text(host.querySelector('#download-link-error'));
  const unavailable = (): boolean => button().getAttribute('aria-disabled') === 'true';
  const type = async (value: string): Promise<void> => {
    field().focus();
    field().value = value;
    field().dispatchEvent(new Event('input'));
    await render();
  };
  /** What Enter in the field does. */
  const pressEnter = async (): Promise<void> => {
    host.querySelector('form')?.requestSubmit();
    await render();
  };
  const clickDownload = async (): Promise<void> => {
    button().focus();
    button().click();
    await render();
  };

  it('names the field for screen readers and says what to paste', async () => {
    await mount();
    expect(text(host.querySelector('label[for="download-link"]'))).toBe('Video link');
    expect(field().id).toBe('download-link');
    expect(field().placeholder).toBe('Paste a link to a video or a playlist');
    expect(field().getAttribute('inputmode')).toBe('url');
    expect(field().getAttribute('spellcheck')).toBe('false');
    expect(text(button())).toBe('Download');
    expect(button().type).toBe('submit');
  });

  it('downloads the link typed when Enter is pressed, then empties the field and keeps the focus', async () => {
    await mount();
    settings.updateDownload({ quality: '1080' });
    await type('  https://www.youtube.com/watch?v=jNQXAC9IVRw ');
    await pressEnter();
    expect(desktop.callsTo('addDownload')).toEqual([
      [
        'https://www.youtube.com/watch?v=jNQXAC9IVRw',
        { ...DEFAULT_DOWNLOAD_OPTIONS, quality: '1080' },
      ],
    ]);
    expect(field().value).toBe('');
    expect(TestBed.inject(DownloadsStore).draft()).toBe('');
    expect(document.activeElement).toBe(field());
  });

  it('downloads the link typed from Download, adding https:// when it was left out', async () => {
    await mount();
    await type('youtu.be/jNQXAC9IVRw');
    await clickDownload();
    expect(desktop.callsTo('addDownload').map(([url]) => url)).toEqual([
      'https://youtu.be/jNQXAC9IVRw',
    ]);
    expect(field().value).toBe('');
    expect(document.activeElement).toBe(field());
  });

  it('refuses what is not a link, until it is changed', async () => {
    await mount();
    await type('not a link');
    await pressEnter();
    expect(desktop.callsTo('addDownload')).toEqual([]);
    expect(error()).toBe('Enter a link that starts with http:// or https://.');
    expect(host.querySelector('#download-link-error')?.getAttribute('role')).toBe('alert');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(field().getAttribute('aria-describedby')).toBe('download-link-error');
    expect(field().value).toBe('not a link');

    await clickDownload();
    expect(desktop.callsTo('addDownload')).toEqual([]);

    await type('ftp://example.com/video.mp4');
    expect(error()).toBe('');
    expect(field().getAttribute('aria-invalid')).toBe('false');
    expect(field().hasAttribute('aria-describedby')).toBe(false);
    await pressEnter();
    expect(error()).toBe('Enter a link that starts with http:// or https://.');

    await type('');
    await pressEnter();
    expect(error()).toBe('Enter a link that starts with http:// or https://.');
    expect(desktop.callsTo('addDownload')).toEqual([]);
  });

  it('says why the main process refused the link, and keeps it', async () => {
    desktop.respond('addDownload', () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'downloads:add': Error: The folder E:\\Gone cannot be found: choose another one.",
        ),
      ),
    );
    await mount();
    await type('https://vimeo.com/76979871');
    await pressEnter();
    expect(error()).toBe('The folder E:\\Gone cannot be found: choose another one.');
    expect(field().getAttribute('aria-invalid')).toBe('false');
    expect(field().value).toBe('https://vimeo.com/76979871');
  });

  it('keeps what was typed for the next visit', async () => {
    await mount();
    await type('https://vimeo.com/76979871');
    fixture.destroy();
    host.remove();
    await mount();
    expect(field().value).toBe('https://vimeo.com/76979871');
  });

  it('waits for the first search for yt-dlp', async () => {
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('getYtDlp', () => search.promise);
    await mount();
    expect(unavailable()).toBe(true);
    expect(reason()).toBe('Looking for yt-dlp…');
    expect(button().getAttribute('aria-describedby')).toBe('download-reason');

    search.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
    await render();
    expect(unavailable()).toBe(false);
    expect(reason()).toBe('');
    expect(button().hasAttribute('aria-describedby')).toBe(false);
  });

  it('is unavailable while yt-dlp is missing or being installed, keeping the focus', async () => {
    desktop.ytDlp = { found: null, installable: true, jsRuntime };
    const install = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('installYtDlp', () => install.promise);
    await mount();
    expect(unavailable()).toBe(true);
    expect(reason()).toBe('Install yt-dlp to download videos.');
    await type('https://vimeo.com/76979871');
    await clickDownload();
    await pressEnter();
    expect(desktop.callsTo('addDownload')).toEqual([]);
    expect(document.activeElement).toBe(button());

    void TestBed.inject(YtDlpStore).installLatest();
    await render();
    expect(reason()).toBe('Wait for yt-dlp to finish downloading.');

    install.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
    await render();
    expect(unavailable()).toBe(false);
    await clickDownload();
    expect(desktop.callsTo('addDownload')).toHaveLength(1);
  });

  it('is unavailable with options yt-dlp cannot use', async () => {
    await mount();
    await type('https://vimeo.com/76979871');
    settings.updateDownload({ template: '  ' });
    await render();
    expect(reason()).toBe('Enter a file name.');

    settings.updateDownload({ template: 'C:\\Videos\\%(title)s.%(ext)s' });
    await render();
    expect(reason()).toBe('The file name cannot be a full path: choose the folder in Save to.');

    settings.updateDownload({
      template: '%(title)s.%(ext)s',
      subtitles: 'embed',
      subtitleLanguages: '',
    });
    await render();
    expect(reason()).toBe('Enter the languages of the subtitles.');
    await pressEnter();
    expect(desktop.callsTo('addDownload')).toEqual([]);
  });

  it('is unavailable when yt-dlp cannot impersonate the browser chosen', async () => {
    desktop.ytDlp = {
      found: { ...ytDlpInfo, impersonateTargets: ['chrome'] },
      installable: true,
      jsRuntime,
    };
    await mount();
    settings.updateDownload({ impersonateTarget: 'firefox' });
    await render();
    expect(unavailable()).toBe(true);
    expect(reason()).toBe(
      'This yt-dlp cannot impersonate Firefox: turn this off, or download Video Tool’s own copy in Settings.',
    );

    settings.updateDownload({ impersonate: false });
    await render();
    expect(unavailable()).toBe(false);
  });

  it('is unavailable while yt-dlp is looked for again, or updated', async () => {
    await mount();
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('findYtDlp', () => search.promise);
    void TestBed.inject(YtDlpStore).findAgain();
    await render();
    expect(reason()).toBe('Looking for yt-dlp…');
    search.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
    await render();
    expect(reason()).toBe('');

    desktop.respond('installYtDlp', () => new Promise<YtDlpStatus>(() => undefined));
    void TestBed.inject(YtDlpStore).installLatest();
    await render();
    expect(reason()).toBe('yt-dlp is being updated: Download comes back once it is done.');
  });

  it('keeps a link typed while the previous one was being queued', async () => {
    await mount();
    const added = Promise.withResolvers<undefined>();
    desktop.respond('addDownload', async (url) => {
      await added.promise;
      return { id: '1', url, folder: 'C:\\Videos', title: null, state: { kind: 'queued' } };
    });
    await type('https://vimeo.com/76979871');
    await pressEnter();
    await type('https://vimeo.com/22439234');
    added.resolve(undefined);
    await render();
    expect(field().value).toBe('https://vimeo.com/22439234');
  });
});
