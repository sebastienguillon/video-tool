/**
 * The yt-dlp command of the download tool, shared by the renderer (which shows it) and the main
 * process (which runs it, adding options of its own to follow the progress).
 */
import type { DownloadOptions } from './model';

/** Longer links are not links someone typed or pasted. */
const MAX_URL_LENGTH = 4096;

/** `/` or `\`: what joins the folder and the file name in `-o`. */
export type PathSeparator = '/' | '\\';

export function pathSeparator(platform: string): PathSeparator {
  return platform === 'win32' ? '\\' : '/';
}

/**
 * A link yt-dlp can be given: an `http:` or `https:` URL with a host, without white space. One typed
 * without its scheme but starting like a host (`youtu.be/abc`, `www.example.com/v`) gets `https://`.
 * The link is kept as typed, trimmed; `null` when it is not one.
 */
export function normalizeUrl(text: string): string | null {
  let link = text.trim();
  if (link === '' || link.length > MAX_URL_LENGTH || /\s/.test(link)) {
    return null;
  }
  // `example.com:8080/v` starts like a scheme (`example.com:`): followed by digits, it is a port.
  if (
    !/^[a-z][a-z\d+.-]*:(?!\d)/i.test(link) &&
    /^[\w-]+(\.[\w-]+)+(?::\d+)?(?:[/?#]|$)/.test(link)
  ) {
    link = `https://${link}`;
  }
  const url = URL.parse(link);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.host === '') {
    return null;
  }
  return link;
}

/**
 * Why downloads cannot run with these options, in words for the user; `null` when they can. The
 * link and the folder are checked apart.
 */
export function downloadOptionsIssue(options: DownloadOptions): string | null {
  const template = options.template.trim();
  if (template === '') {
    return 'Enter a file name.';
  }
  // The folder comes from Save to: a full path here would be joined to it.
  if (/^(?:[/\\]|[a-z]:)/i.test(template)) {
    return 'The file name cannot be a full path: choose the folder in Save to.';
  }
  // Subfolders (`%(uploader)s/%(title)s.%(ext)s`) are fine, but not leaving the folder. Against a
  // mistake only: the `..` written as such. A field that yt-dlp fills with dots (`%(x|..)s`) still
  // leads out of it, as the user's own template, saved where the user could save it anyway.
  if (template.split(/[/\\]/).some((part) => part.trim() === '..')) {
    return 'The file name cannot lead out of the folder chosen in Save to (“..”).';
  }
  if (
    options.quality !== 'audio' &&
    options.subtitles !== 'none' &&
    options.subtitleLanguages.trim() === ''
  ) {
    return 'Enter the languages of the subtitles.';
  }
  return null;
}

/**
 * What `-o` is given: the folder, then the file name template. yt-dlp reads all of it as a template,
 * so a `%` in the folder is doubled to stay a `%`. It also replaces environment variables in it
 * first (`$Public`, `${TEMP}`), with no way to escape them: a `$` of the folder is written as a field
 * that yt-dlp fills with a `$` once that is done.
 */
export function outputTemplate(folder: string, template: string, separator: PathSeparator): string {
  const escaped = folder.replaceAll('%', '%%').replaceAll('$', '%(dollar|$)s');
  const joined = escaped.endsWith('/') || escaped.endsWith('\\') ? '' : separator;
  return `${escaped}${joined}${template.trim()}`;
}

/**
 * The arguments of the yt-dlp command for `options`, as someone would type them: without the program
 * and the link, nor the options the app adds to follow the progress. The defaults give
 * `--impersonate chrome -o <folder>/%(title)s.%(ext)s`.
 */
export function downloadArgs(
  options: DownloadOptions,
  folder: string,
  separator: PathSeparator,
): string[] {
  const args: string[] = [];
  if (options.impersonate) {
    args.push('--impersonate', options.impersonateTarget);
  }
  const audioOnly = options.quality === 'audio';
  if (audioOnly) {
    args.push('-x');
    if (options.audioFormat !== 'auto') {
      args.push('--audio-format', options.audioFormat);
    }
  } else {
    // Sorting, rather than filtering, the formats: the best under the height when there is one,
    // the smallest above it otherwise, so that a video never fails for having no such format.
    const sort: string[] = [];
    const mp4 = options.container === 'mp4';
    const height = options.quality === 'best' ? null : options.quality;
    // For MP4, H.264 and AAC, as yt-dlp's own `-t mp4` preset picks them: they play almost
    // everywhere, where the AV1 that sites also serve in MP4 often does not. A sharper video in
    // another codec is passed over for them, but never the height chosen: within it, H.264 when
    // there is some, else the best there is.
    if (mp4 && height === null) {
      // The resolution before the audio codec: else a small format with AAC in it would win.
      sort.push('vcodec:h264', 'res', 'acodec:aac');
    } else if (mp4 && height !== null) {
      const h264 = `[vcodec~='^(avc|h264)'][height<=?${height}]`;
      args.push('-f', `bv*${h264}+ba/b${h264}/bv*+ba/b`);
      sort.push(`res:${height}`, 'vcodec:h264', 'acodec:aac');
    } else if (height !== null) {
      sort.push(`res:${height}`);
    }
    if (sort.length > 0) {
      args.push('-S', sort.join(','));
    }
    if (options.container !== 'auto') {
      // Merged formats go into it, and a single-file format is remuxed into it.
      args.push('--merge-output-format', options.container, '--remux-video', options.container);
    }
  }
  if (options.noPlaylist) {
    args.push('--no-playlist');
  }
  if (!audioOnly && options.subtitles !== 'none') {
    args.push(
      options.subtitles === 'embed' ? '--embed-subs' : '--write-subs',
      '--sub-langs',
      options.subtitleLanguages.trim(),
    );
  }
  if (options.embedMetadata) {
    args.push('--embed-metadata');
  }
  if (options.cookiesFrom !== null) {
    args.push('--cookies-from-browser', options.cookiesFrom);
  }
  args.push('-o', outputTemplate(folder, options.template, separator));
  return args;
}

/**
 * An argument as it is typed in the platform's shell, for showing and copying a command: as it is
 * when it holds nothing the shell reads otherwise, else quoted (double quotes on Windows, single
 * quotes elsewhere).
 */
export function quoteArg(arg: string, platform: string): string {
  if (platform === 'win32') {
    return arg !== '' && /^[\w\-+.,/:=@\\?]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '\\"')}"`;
  }
  return arg !== '' && /^[\w\-+.,/:=@%]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
}

/** Arguments joined into one line of the platform's shell (see `quoteArg`). */
export function commandLine(args: readonly string[], platform: string): string {
  return args.map((arg) => quoteArg(arg, platform)).join(' ');
}
