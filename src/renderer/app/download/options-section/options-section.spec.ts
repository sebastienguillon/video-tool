import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { OptionsSection } from './options-section';

describe('OptionsSection', () => {
  let settings: SettingsStore;
  let fixture: ComponentFixture<OptionsSection>;
  let host: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP, useValue: new FakeDesktop() }],
    });
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(OptionsSection);
    host = fixture.nativeElement as HTMLElement;
    await render();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const checkbox = (id: string): HTMLInputElement => host.querySelector(id) as HTMLInputElement;
  const subtitles = (): HTMLSelectElement | null =>
    host.querySelector<HTMLSelectElement>('#download-subtitles');
  const languages = (): HTMLInputElement | null =>
    host.querySelector<HTMLInputElement>('#download-languages');

  it('downloads the whole playlist, without subtitles nor metadata, by default', () => {
    expect(checkbox('#download-no-playlist').checked).toBe(false);
    expect(text(host.querySelector('label[for="download-no-playlist"]'))).toBe(
      'Only the video, not its playlist',
    );
    expect([...(subtitles()?.options ?? [])].map(text)).toEqual([
      'None',
      'In the video',
      'As separate files',
    ]);
    expect(subtitles()?.value).toBe('none');
    expect(languages()).toBeNull();
    expect(checkbox('#download-metadata').checked).toBe(false);
    expect(text(host.querySelector('#download-metadata-description'))).toBe(
      'Title, date, description and chapters, in the file.',
    );
  });

  it('changes the checkboxes', async () => {
    checkbox('#download-no-playlist').click();
    checkbox('#download-metadata').click();
    await render();
    expect(settings.download().noPlaylist).toBe(true);
    expect(settings.download().embedMetadata).toBe(true);
  });

  it('asks for the languages of the subtitles', async () => {
    const select = subtitles() as HTMLSelectElement;
    select.value = 'files';
    select.dispatchEvent(new Event('change'));
    await render();
    expect(settings.download().subtitles).toBe('files');
    const field = languages() as HTMLInputElement;
    expect(field.value).toBe('en.*');
    expect(text(host.querySelector('#download-languages-hint'))).toBe(
      'Comma-separated, like en.*,fr',
    );

    field.value = 'en.*,fr';
    field.dispatchEvent(new Event('input'));
    await render();
    expect(settings.download().subtitleLanguages).toBe('en.*,fr');
    expect(field.getAttribute('aria-invalid')).toBe('false');

    field.value = ' ';
    field.dispatchEvent(new Event('input'));
    await render();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(text(host.querySelector('#download-languages-hint'))).toBe(
      'Enter the languages of the subtitles.',
    );
  });

  it('offers no subtitles for the audio alone', async () => {
    settings.updateDownload({ subtitles: 'embed', quality: 'audio' });
    await render();
    expect(subtitles()).toBeNull();
    expect(languages()).toBeNull();
    expect(checkbox('#download-metadata')).not.toBeNull();
  });
});
