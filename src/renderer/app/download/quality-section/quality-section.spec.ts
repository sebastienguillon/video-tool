import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { QualitySection } from './quality-section';

describe('QualitySection', () => {
  let desktop: FakeDesktop;
  let settings: SettingsStore;
  let fixture: ComponentFixture<QualitySection>;
  let host: HTMLElement;

  beforeEach(async () => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(QualitySection);
    host = fixture.nativeElement as HTMLElement;
    await render();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const quality = (): HTMLSelectElement =>
    host.querySelector('#download-quality') as HTMLSelectElement;
  const format = (): HTMLSelectElement =>
    host.querySelector('#download-format') as HTMLSelectElement;
  const labels = (select: HTMLSelectElement): string[] => [...select.options].map(text);
  const choose = async (select: HTMLSelectElement, value: string): Promise<void> => {
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await render();
  };

  it('offers the qualities, the best available first', () => {
    expect(quality().getAttribute('aria-labelledby')).toBe('download-quality-heading');
    expect(text(host.querySelector('#download-quality-heading'))).toBe('Quality');
    expect(labels(quality())).toEqual([
      'Best available',
      'Up to 2160p (4K)',
      'Up to 1440p',
      'Up to 1080p',
      'Up to 720p',
      'Up to 480p',
      'Audio only',
    ]);
    expect(quality().value).toBe('best');
  });

  it('changes the quality', async () => {
    await choose(quality(), '720');
    expect(settings.download().quality).toBe('720');
    expect(quality().value).toBe('720');
  });

  it('offers the formats of a video, then those of the audio alone', async () => {
    expect(text(host.querySelector('label[for="download-format"]'))).toBe('Format');
    expect(labels(format())).toEqual(['Original', 'MP4', 'MKV']);
    expect(text(host.querySelector('#download-format-description'))).toBe(
      'MP4 takes H.264 and AAC, which play almost everywhere, even when a sharper video exists in another codec. MKV keeps the best there is, as it is.',
    );
    await choose(format(), 'mkv');
    expect(settings.download().container).toBe('mkv');

    await choose(quality(), 'audio');
    expect(labels(format())).toEqual(['Original', 'MP3', 'M4A', 'Opus']);
    expect(format().value).toBe('auto');
    await choose(format(), 'opus');
    expect(settings.download().audioFormat).toBe('opus');
    expect(settings.download().container).toBe('mkv');
  });

  it('shows the options as stored', async () => {
    settings.updateDownload({ quality: '1440', container: 'mp4' });
    await render();
    expect(quality().value).toBe('1440');
    expect(format().value).toBe('mp4');
  });
});
