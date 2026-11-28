import type { DownloadState } from '@shared/model';
import { describeRunning, downloadPercent, fileName, formatSpeed } from './format';

type Running = Extract<DownloadState, { kind: 'running' }>;

const running = (overrides: Partial<Running> = {}): Running => ({
  kind: 'running',
  phase: 'downloading',
  progress: 0.426,
  speed: 3_140_000,
  etaSec: 80.4,
  entry: null,
  ...overrides,
});

describe('formatSpeed', () => {
  it('uses the units of file sizes, per second', () => {
    expect(formatSpeed(512, 'en')).toBe('512 B/s');
    expect(formatSpeed(3_140_000, 'en')).toBe('3.1 MB/s');
    expect(formatSpeed(3_140_000, 'fr')).toBe('3,1 MB/s');
  });
});

describe('downloadPercent', () => {
  it('gives whole percents while downloading, when the size is known', () => {
    expect(downloadPercent(running())).toBe(42);
    expect(downloadPercent(running({ progress: 1 }))).toBe(100);
    expect(downloadPercent(running({ progress: null }))).toBeNull();
    expect(downloadPercent(running({ phase: 'processing' }))).toBeNull();
  });
});

describe('describeRunning', () => {
  it('says how far, how fast and how long', () => {
    expect(describeRunning(running(), 'en')).toBe('42% · 3.1 MB/s · 1:20 left');
    expect(describeRunning(running({ etaSec: 3_725 }), 'en')).toBe('42% · 3.1 MB/s · 1:02:05 left');
  });

  it('leaves out what yt-dlp does not know', () => {
    expect(describeRunning(running({ speed: null }), 'en')).toBe('42% · 1:20 left');
    expect(describeRunning(running({ progress: null, etaSec: null }), 'en')).toBe('3.1 MB/s');
    expect(describeRunning(running({ progress: null, speed: null, etaSec: null }), 'en')).toBe(
      'Downloading…',
    );
  });

  it('names the steps around the download', () => {
    expect(describeRunning(running({ phase: 'starting' }), 'en')).toBe('Starting…');
    expect(describeRunning(running({ phase: 'processing' }), 'en')).toBe('Processing…');
  });

  it('counts the videos of a playlist', () => {
    expect(describeRunning(running({ entry: { index: 3, count: 12 } }), 'en')).toBe(
      'Video 3 of 12 · 42% · 3.1 MB/s · 1:20 left',
    );
    expect(
      describeRunning(running({ phase: 'processing', entry: { index: 12, count: 12 } }), 'en'),
    ).toBe('Video 12 of 12 · Processing…');
  });
});

describe('fileName', () => {
  it('takes the name out of a path of any system', () => {
    expect(fileName('C:\\Users\\Sébastien\\Videos\\Me at the zoo.mp4')).toBe('Me at the zoo.mp4');
    expect(fileName('/Users/sébastien/Movies/été.mkv')).toBe('été.mkv');
    expect(fileName('clip.webm')).toBe('clip.webm');
  });
});
