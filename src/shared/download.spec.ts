import { describe, expect, it } from 'vitest';
import {
  commandLine,
  downloadArgs,
  downloadOptionsIssue,
  normalizeUrl,
  outputTemplate,
  pathSeparator,
  quoteArg,
} from './download';
import type { DownloadOptions } from './model';
import { DEFAULT_DOWNLOAD_OPTIONS } from './model';

const VIDEOS = 'C:\\Users\\x\\Videos';
const TEMPLATE = '%(title)s.%(ext)s';

function options(patch: Partial<DownloadOptions>): DownloadOptions {
  return { ...DEFAULT_DOWNLOAD_OPTIONS, ...patch };
}

/** The arguments before `-o <template>`, which every command ends with. */
function optionArgs(patch: Partial<DownloadOptions>): string[] {
  const args = downloadArgs(options(patch), VIDEOS, '\\');
  expect(args.slice(-2)).toEqual(['-o', `${VIDEOS}\\${TEMPLATE}`]);
  return args.slice(0, -2);
}

describe('pathSeparator', () => {
  it('is a backslash on Windows only', () => {
    expect(pathSeparator('win32')).toBe('\\');
    expect(pathSeparator('darwin')).toBe('/');
    expect(pathSeparator('linux')).toBe('/');
  });
});

describe('downloadArgs', () => {
  it('makes the plain command with the defaults', () => {
    expect(downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, VIDEOS, '\\')).toEqual([
      '--impersonate',
      'chrome',
      '-o',
      'C:\\Users\\x\\Videos\\%(title)s.%(ext)s',
    ]);
    expect(downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, '/home/x/Videos', '/')).toEqual([
      '--impersonate',
      'chrome',
      '-o',
      '/home/x/Videos/%(title)s.%(ext)s',
    ]);
  });

  it('passes for the browser chosen, or for none', () => {
    expect(optionArgs({ impersonateTarget: 'edge' })).toEqual(['--impersonate', 'edge']);
    expect(optionArgs({ impersonateTarget: 'safari' })).toEqual(['--impersonate', 'safari']);
    expect(optionArgs({ impersonate: false, impersonateTarget: 'firefox' })).toEqual([]);
  });

  it('sorts the formats by height, up to the one chosen', () => {
    const base = { impersonate: false };
    expect(optionArgs({ ...base, quality: '2160' })).toEqual(['-S', 'res:2160']);
    expect(optionArgs({ ...base, quality: '1440' })).toEqual(['-S', 'res:1440']);
    expect(optionArgs({ ...base, quality: '1080' })).toEqual(['-S', 'res:1080']);
    expect(optionArgs({ ...base, quality: '720' })).toEqual(['-S', 'res:720']);
    expect(optionArgs({ ...base, quality: '480' })).toEqual(['-S', 'res:480']);
  });

  it('prefers H.264 and AAC for MP4, within the height chosen, and remuxes into the container', () => {
    const base = { impersonate: false };
    const mp4 = ['--merge-output-format', 'mp4', '--remux-video', 'mp4'];
    const mkv = ['--merge-output-format', 'mkv', '--remux-video', 'mkv'];
    expect(optionArgs({ ...base, container: 'mp4' })).toEqual([
      '-S',
      'vcodec:h264,res,acodec:aac',
      ...mp4,
    ]);
    expect(optionArgs({ ...base, container: 'mp4', quality: '1080' })).toEqual([
      '-f',
      "bv*[vcodec~='^(avc|h264)'][height<=?1080]+ba/b[vcodec~='^(avc|h264)'][height<=?1080]/bv*+ba/b",
      '-S',
      'res:1080,vcodec:h264,acodec:aac',
      ...mp4,
    ]);
    expect(optionArgs({ ...base, container: 'mkv' })).toEqual(mkv);
    expect(optionArgs({ ...base, container: 'mkv', quality: '720' })).toEqual([
      '-S',
      'res:720',
      ...mkv,
    ]);
  });

  it('extracts the audio alone, converted when a format is chosen', () => {
    const base = { impersonate: false, quality: 'audio' } as const;
    expect(optionArgs(base)).toEqual(['-x']);
    expect(optionArgs({ ...base, audioFormat: 'mp3' })).toEqual(['-x', '--audio-format', 'mp3']);
    expect(optionArgs({ ...base, audioFormat: 'm4a' })).toEqual(['-x', '--audio-format', 'm4a']);
    expect(optionArgs({ ...base, audioFormat: 'opus' })).toEqual(['-x', '--audio-format', 'opus']);
    // The video's container and subtitles do not apply.
    expect(
      optionArgs({ ...base, container: 'mp4', subtitles: 'embed', subtitleLanguages: 'fr' }),
    ).toEqual(['-x']);
  });

  it('leaves the audio format alone for videos', () => {
    expect(optionArgs({ impersonate: false, audioFormat: 'mp3' })).toEqual([]);
  });

  it('adds the playlist, subtitle, metadata and cookie options', () => {
    const base = { impersonate: false };
    expect(optionArgs({ ...base, noPlaylist: true })).toEqual(['--no-playlist']);
    expect(optionArgs({ ...base, subtitles: 'embed' })).toEqual([
      '--embed-subs',
      '--sub-langs',
      'en.*',
    ]);
    expect(optionArgs({ ...base, subtitles: 'files', subtitleLanguages: '  en.*,fr ' })).toEqual([
      '--write-subs',
      '--sub-langs',
      'en.*,fr',
    ]);
    expect(optionArgs({ ...base, subtitleLanguages: 'fr' })).toEqual([]);
    expect(optionArgs({ ...base, embedMetadata: true })).toEqual(['--embed-metadata']);
    expect(optionArgs({ ...base, cookiesFrom: 'firefox' })).toEqual([
      '--cookies-from-browser',
      'firefox',
    ]);
    expect(optionArgs({ ...base, cookiesFrom: 'vivaldi' })).toEqual([
      '--cookies-from-browser',
      'vivaldi',
    ]);
  });

  it('puts every option in its place', () => {
    expect(
      downloadArgs(
        options({
          impersonateTarget: 'firefox',
          quality: '1080',
          container: 'mp4',
          noPlaylist: true,
          subtitles: 'embed',
          subtitleLanguages: 'en.*,fr',
          embedMetadata: true,
          cookiesFrom: 'chrome',
          template: ' %(uploader)s/%(title)s [%(id)s].%(ext)s ',
        }),
        '/home/x/Videos',
        '/',
      ),
    ).toEqual([
      ...['--impersonate', 'firefox'],
      ...[
        '-f',
        "bv*[vcodec~='^(avc|h264)'][height<=?1080]+ba/b[vcodec~='^(avc|h264)'][height<=?1080]/bv*+ba/b",
      ],
      ...['-S', 'res:1080,vcodec:h264,acodec:aac'],
      ...['--merge-output-format', 'mp4', '--remux-video', 'mp4'],
      '--no-playlist',
      ...['--embed-subs', '--sub-langs', 'en.*,fr'],
      '--embed-metadata',
      ...['--cookies-from-browser', 'chrome'],
      ...['-o', '/home/x/Videos/%(uploader)s/%(title)s [%(id)s].%(ext)s'],
    ]);
    expect(
      downloadArgs(
        options({ quality: 'audio', audioFormat: 'opus', noPlaylist: true, embedMetadata: true }),
        VIDEOS,
        '\\',
      ),
    ).toEqual([
      ...['--impersonate', 'chrome'],
      ...['-x', '--audio-format', 'opus'],
      '--no-playlist',
      '--embed-metadata',
      ...['-o', `${VIDEOS}\\${TEMPLATE}`],
    ]);
  });
});

describe('outputTemplate', () => {
  it('doubles the % of the folder, which yt-dlp would read as a template, not those of the name', () => {
    expect(outputTemplate('C:\\100% sure', TEMPLATE, '\\')).toBe(
      'C:\\100%% sure\\%(title)s.%(ext)s',
    );
    expect(outputTemplate('/home/x/%(id)s', '%(id)s.%(ext)s', '/')).toBe(
      '/home/x/%%(id)s/%(id)s.%(ext)s',
    );
  });

  it('writes the $ of the folder as a field, as yt-dlp would replace environment variables', () => {
    expect(outputTemplate('D:\\Media\\$Public', TEMPLATE, '\\')).toBe(
      'D:\\Media\\%(dollar|$)sPublic\\%(title)s.%(ext)s',
    );
    expect(outputTemplate('/home/x/$HOME', '$id.%(ext)s', '/')).toBe(
      '/home/x/%(dollar|$)sHOME/$id.%(ext)s',
    );
  });

  it('adds no separator to a folder that ends with one', () => {
    expect(outputTemplate('C:\\', TEMPLATE, '\\')).toBe('C:\\%(title)s.%(ext)s');
    expect(outputTemplate('D:\\Videos\\', TEMPLATE, '\\')).toBe('D:\\Videos\\%(title)s.%(ext)s');
    expect(outputTemplate('/', TEMPLATE, '/')).toBe('/%(title)s.%(ext)s');
    expect(outputTemplate('/home/x/', TEMPLATE, '/')).toBe('/home/x/%(title)s.%(ext)s');
    expect(outputTemplate('C:/Videos/', TEMPLATE, '\\')).toBe('C:/Videos/%(title)s.%(ext)s');
  });

  it('trims the name', () => {
    expect(outputTemplate('/v', '  %(id)s.%(ext)s\n', '/')).toBe('/v/%(id)s.%(ext)s');
  });
});

describe('normalizeUrl', () => {
  it('keeps a link as typed, trimmed', () => {
    expect(normalizeUrl('https://www.youtube.com/watch?v=jNQXAC9IVRw')).toBe(
      'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    );
    expect(normalizeUrl('  http://example.com/v?a=1&b=2#t=3\n')).toBe(
      'http://example.com/v?a=1&b=2#t=3',
    );
    expect(normalizeUrl('HTTPS://EXAMPLE.COM/Video')).toBe('HTTPS://EXAMPLE.COM/Video');
    expect(normalizeUrl('http://[::1]:8080/v')).toBe('http://[::1]:8080/v');
  });

  it('adds https:// to a link typed without it that starts with a host', () => {
    expect(normalizeUrl('youtu.be/abc')).toBe('https://youtu.be/abc');
    expect(normalizeUrl(' www.example.com/v ')).toBe('https://www.example.com/v');
    expect(normalizeUrl('example.com')).toBe('https://example.com');
    expect(normalizeUrl('example.com?v=1')).toBe('https://example.com?v=1');
    expect(normalizeUrl('example.com:8080/v')).toBe('https://example.com:8080/v');
    expect(normalizeUrl('sub-domain.example.co.uk/a/b')).toBe(
      'https://sub-domain.example.co.uk/a/b',
    );
  });

  it('refuses what is not a web link', () => {
    for (const text of [
      '',
      '   ',
      'ftp://example.com/v.mp4',
      'javascript:alert(1)',
      'file:///C:/Videos/v.mp4',
      'mailto:someone@example.com',
      'data:text/html,hello',
      'C:\\Videos\\v.mp4',
      'C:/Videos/v.mp4',
      '\\\\server\\share\\v.mp4',
      '/home/x/v.mp4',
      '//example.com/v',
      'localhost',
      'just some words',
      'http://',
      'https://',
    ]) {
      expect(normalizeUrl(text), text).toBeNull();
    }
  });

  it('refuses white space inside the link', () => {
    expect(normalizeUrl('https://example.com/a b')).toBeNull();
    expect(normalizeUrl('https://example.com/a\tb')).toBeNull();
    expect(normalizeUrl('https://example.com/a\nhttps://example.com/b')).toBeNull();
    expect(normalizeUrl('youtu.be/a b')).toBeNull();
  });

  it('refuses a link longer than 4096 characters', () => {
    const start = 'https://example.com/';
    const longest = `${start}${'a'.repeat(4096 - start.length)}`;
    expect(normalizeUrl(longest)).toBe(longest);
    expect(normalizeUrl(`${longest}a`)).toBeNull();
    expect(normalizeUrl(`  ${longest}  `)).toBe(longest);
  });
});

describe('downloadOptionsIssue', () => {
  it('accepts the defaults, and file names in subfolders', () => {
    expect(downloadOptionsIssue(DEFAULT_DOWNLOAD_OPTIONS)).toBeNull();
    expect(
      downloadOptionsIssue(options({ template: '%(uploader)s/%(upload_date)s %(title)s.%(ext)s' })),
    ).toBeNull();
  });

  it('asks for a file name', () => {
    expect(downloadOptionsIssue(options({ template: '' }))).toBe('Enter a file name.');
    expect(downloadOptionsIssue(options({ template: '  \t' }))).toBe('Enter a file name.');
  });

  it('refuses a file name that leads out of the folder', () => {
    for (const template of ['../%(title)s.%(ext)s', 'a/../../b.%(ext)s', 'x\\ .. \\y.mp4']) {
      expect(downloadOptionsIssue(options({ template }))).toBe(
        'The file name cannot lead out of the folder chosen in Save to (“..”).',
      );
    }
    expect(
      downloadOptionsIssue(options({ template: '%(uploader)s/..%(title)s.%(ext)s' })),
    ).toBeNull();
  });

  it('refuses a full path for the file name', () => {
    for (const template of [
      '/home/x/%(title)s.%(ext)s',
      '\\Videos\\%(title)s.%(ext)s',
      'C:\\Videos\\%(title)s.%(ext)s',
      'c:%(title)s.%(ext)s',
      ' D:/%(title)s.%(ext)s',
    ]) {
      expect(downloadOptionsIssue(options({ template })), template).toBe(
        'The file name cannot be a full path: choose the folder in Save to.',
      );
    }
  });

  it('asks for the languages of the subtitles, unless only the audio is downloaded', () => {
    const missing = options({ subtitles: 'embed', subtitleLanguages: ' ' });
    expect(downloadOptionsIssue(missing)).toBe('Enter the languages of the subtitles.');
    expect(downloadOptionsIssue({ ...missing, subtitles: 'files' })).toBe(
      'Enter the languages of the subtitles.',
    );
    expect(downloadOptionsIssue({ ...missing, quality: 'audio' })).toBeNull();
    expect(downloadOptionsIssue({ ...missing, subtitles: 'none' })).toBeNull();
  });
});

describe('quoteArg and commandLine', () => {
  const url = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

  it('writes the default command as typed in Windows', () => {
    expect(commandLine(downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, VIDEOS, '\\'), 'win32')).toBe(
      '--impersonate chrome -o "C:\\Users\\x\\Videos\\%(title)s.%(ext)s"',
    );
    expect(commandLine(['yt-dlp', url], 'win32')).toBe(`yt-dlp ${url}`);
  });

  it('quotes on Windows what cmd and PowerShell read otherwise', () => {
    expect(quoteArg('res:1080,ext:mp4:m4a', 'win32')).toBe('res:1080,ext:mp4:m4a');
    expect(quoteArg('C:\\Videos\\a-b_c+d.mp4', 'win32')).toBe('C:\\Videos\\a-b_c+d.mp4');
    expect(quoteArg('', 'win32')).toBe('""');
    expect(quoteArg('en.*', 'win32')).toBe('"en.*"');
    expect(quoteArg('C:\\My Videos', 'win32')).toBe('"C:\\My Videos"');
    expect(quoteArg('100%', 'win32')).toBe('"100%"');
    expect(quoteArg('https://example.com/v?a=1&b=2', 'win32')).toBe(
      '"https://example.com/v?a=1&b=2"',
    );
    expect(quoteArg('say "hi"', 'win32')).toBe('"say \\"hi\\""');
    expect(quoteArg('Vidéo', 'win32')).toBe('"Vidéo"');
  });

  it('quotes elsewhere what a POSIX shell reads otherwise', () => {
    expect(
      commandLine(downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, '/home/x/Videos', '/'), 'linux'),
    ).toBe("--impersonate chrome -o '/home/x/Videos/%(title)s.%(ext)s'");
    expect(commandLine(['yt-dlp', url], 'darwin')).toBe(`yt-dlp '${url}'`);
    expect(quoteArg('res:1080,ext:mp4:m4a', 'linux')).toBe('res:1080,ext:mp4:m4a');
    expect(quoteArg('100%', 'linux')).toBe('100%');
    expect(quoteArg('', 'linux')).toBe("''");
    expect(quoteArg('en.*', 'linux')).toBe("'en.*'");
    expect(quoteArg('$HOME/a b', 'darwin')).toBe("'$HOME/a b'");
    expect(quoteArg('C:\\x', 'linux')).toBe("'C:\\x'");
    expect(quoteArg("it's", 'linux')).toBe("'it'\\''s'");
    expect(quoteArg('Vidéo', 'linux')).toBe("'Vidéo'");
  });
});
