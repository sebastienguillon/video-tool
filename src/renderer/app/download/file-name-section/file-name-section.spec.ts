import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, settle, text } from '../../testing/fake-desktop';
import { FileNameSection } from './file-name-section';

describe('FileNameSection', () => {
  let settings: SettingsStore;
  let fixture: ComponentFixture<FileNameSection>;
  let host: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP, useValue: new FakeDesktop() }],
    });
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(FileNameSection);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  });

  afterEach(() => {
    host.remove();
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const field = (): HTMLInputElement => host.querySelector('input') as HTMLInputElement;
  const reset = (): HTMLButtonElement | null =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Reset the file name"]');
  const hint = (): string => text(host.querySelector('#download-template-hint'));
  const type = async (value: string): Promise<void> => {
    field().value = value;
    field().dispatchEvent(new Event('input'));
    await render();
  };

  it('names files after their title by default', () => {
    expect(text(host.querySelector('h2'))).toBe('File name');
    expect(field().value).toBe('%(title)s.%(ext)s');
    expect(field().getAttribute('aria-labelledby')).toBe('download-file-name-heading');
    expect(reset()).toBeNull();
    expect(hint()).toBe(
      'A yt-dlp output template, like %(title)s.%(ext)s; %(id)s, %(uploader)s and %(upload_date)s work too.',
    );
  });

  it('changes the template, and goes back to the default', async () => {
    await type('%(uploader)s - %(title)s.%(ext)s');
    expect(settings.download().template).toBe('%(uploader)s - %(title)s.%(ext)s');
    reset()?.focus();
    reset()?.click();
    await render();
    expect(settings.download().template).toBe('%(title)s.%(ext)s');
    expect(field().value).toBe('%(title)s.%(ext)s');
    expect(reset()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('says what is wrong with a file name', async () => {
    await type('');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(hint()).toBe('Enter a file name.');
    await type('/home/me/%(title)s.%(ext)s');
    expect(hint()).toBe('The file name cannot be a full path: choose the folder in Save to.');
    await type('%(id)s.%(ext)s');
    expect(field().getAttribute('aria-invalid')).toBe('false');
  });

  it('leaves the subtitles to their own field', async () => {
    settings.updateDownload({ subtitles: 'embed', subtitleLanguages: '' });
    await render();
    expect(field().getAttribute('aria-invalid')).toBe('false');
  });
});
