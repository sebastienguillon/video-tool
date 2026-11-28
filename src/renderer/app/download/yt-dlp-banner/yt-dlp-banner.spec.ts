import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { YtDlpStatus } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { FakeDesktop, jsRuntime, settle, text, ytDlpInfo } from '../../testing/fake-desktop';
import { YtDlpBanner } from './yt-dlp-banner';

describe('YtDlpBanner', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<YtDlpBanner>;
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
    fixture = TestBed.createComponent(YtDlpBanner);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const button = (label: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find((candidate) => text(candidate) === label);

  it('shows nothing while looking for yt-dlp the first time, nor once it is found', async () => {
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('getYtDlp', () => search.promise);
    await mount();
    expect(host.querySelector('.banner')).toBeNull();
    search.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
    await render();
    expect(host.querySelector('.banner')).toBeNull();
  });

  it('says when yt-dlp is missing, and offers to download it or to look again', async () => {
    desktop.ytDlp = { found: null, installable: true, jsRuntime };
    await mount();
    expect(text(host.querySelector('[role="alert"]'))).toBe(
      'yt-dlp was not found. Video Tool needs it to download videos.',
    );
    expect(button('Download yt-dlp')).toBeDefined();
    expect(button('Look again')).toBeDefined();
  });

  it('offers no download where Video Tool has no copy for the system', async () => {
    desktop.ytDlp = { found: null, installable: false, jsRuntime };
    await mount();
    expect(button('Download yt-dlp')).toBeUndefined();
    expect(button('Look again')).toBeDefined();
  });

  it('downloads yt-dlp, showing how far it is, then goes', async () => {
    desktop.ytDlp = { found: null, installable: true, jsRuntime };
    const install = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('installYtDlp', () => install.promise);
    await mount();
    button('Download yt-dlp')?.click();
    await render();
    const downloading = button('Downloading yt-dlp…');
    expect(downloading?.getAttribute('aria-disabled')).toBe('true');
    expect(button('Look again')?.getAttribute('aria-disabled')).toBe('true');
    const bar = host.querySelector('[role="progressbar"]');
    expect(bar?.classList).toContain('indeterminate');

    desktop.emitInstallProgress({ receivedBytes: 12_300_000, totalBytes: 23_627_865 });
    await render();
    expect(text(host.querySelector('.received'))).toBe('12.3 MB of 23.6 MB');
    expect(bar?.getAttribute('aria-valuenow')).toBe('52');
    expect(bar?.classList).not.toContain('indeterminate');

    downloading?.click();
    button('Look again')?.click();
    await render();
    expect(desktop.callsTo('installYtDlp')).toHaveLength(1);
    expect(desktop.callsTo('findYtDlp')).toHaveLength(0);

    install.resolve({ found: { ...ytDlpInfo, source: 'managed' }, installable: true, jsRuntime });
    await render();
    expect(host.querySelector('.banner')).toBeNull();
  });

  it('says why yt-dlp could not be downloaded', async () => {
    desktop.ytDlp = { found: null, installable: true, jsRuntime };
    desktop.respond('installYtDlp', () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'ytdlp:install': Error: The yt-dlp download is damaged: try again.",
        ),
      ),
    );
    await mount();
    button('Download yt-dlp')?.click();
    await render();
    expect(text(host.querySelector('.error-text'))).toBe(
      'The yt-dlp download is damaged: try again.',
    );
    expect(button('Download yt-dlp')?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('looks for yt-dlp again, once at a time', async () => {
    desktop.ytDlp = { found: null, installable: true, jsRuntime };
    await mount();
    const search = Promise.withResolvers<YtDlpStatus>();
    desktop.respond('findYtDlp', () => search.promise);
    button('Look again')?.click();
    await render();
    const looking = button('Looking…');
    expect(looking?.getAttribute('aria-disabled')).toBe('true');
    looking?.click();
    await render();
    expect(desktop.callsTo('findYtDlp')).toHaveLength(1);

    search.resolve({ found: ytDlpInfo, installable: true, jsRuntime });
    await render();
    expect(host.querySelector('.banner')).toBeNull();
  });
});
