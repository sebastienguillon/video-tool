import { Component, computed, inject, input } from '@angular/core';
import { FFMPEG_DOWNLOAD_PAGE } from '@shared/ffmpeg-version';
import type { FfmpegInfo } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { shortVersion } from '../../core/environment-store';
import type { ComparedTool } from '../../core/ffmpeg-store';
import { FfmpegStore } from '../../core/ffmpeg-store';
import { Icon } from '../../ui/icon/icon';

/** winget's FFmpeg, unless its path names another package. */
const WINGET_PACKAGE = 'Gyan.FFmpeg';

/**
 * The command that updates an ffmpeg, guessed from where it is; `null` when its path tells
 * nothing. winget unzips each package in `WinGet\Packages\<Id>_<source>`, which names it. Windows
 * paths are matched whatever their case.
 */
export function updateCommand(path: string, platform: string): string | null {
  const lower = path.toLowerCase();
  if (lower.includes('winget')) {
    const id = /[\\/]winget[\\/]packages[\\/]([^\\/_]+)_/i.exec(path)?.[1] ?? WINGET_PACKAGE;
    return `winget upgrade ${id}`;
  }
  if (lower.includes('scoop')) {
    return 'scoop update ffmpeg';
  }
  if (lower.includes('chocolatey')) {
    return 'choco upgrade ffmpeg';
  }
  if (
    path.includes('/opt/homebrew/') ||
    path.includes('/Cellar/') ||
    path.includes('/.linuxbrew/') ||
    (platform === 'darwin' && path.startsWith('/usr/local/bin/'))
  ) {
    return 'brew upgrade ffmpeg';
  }
  if (path.includes('/snap/')) {
    return 'sudo snap refresh ffmpeg';
  }
  return null;
}

/**
 * Below ffmpeg and ffprobe in Settings: a check, on request, for a newer FFmpeg release on
 * ffmpeg.org, and what to do about one. Video Tool finds ffmpeg when it starts, so an update
 * takes a restart.
 */
@Component({
  selector: 'app-ffmpeg-update',
  imports: [Icon],
  templateUrl: './ffmpeg-update.html',
  styleUrl: './ffmpeg-update.css',
})
export class FfmpegUpdate {
  private readonly ffmpeg = inject(FfmpegStore);
  private readonly platform = inject(DESKTOP).platform;

  /** The ffmpeg and ffprobe in use, found outside Video Tool. */
  readonly tools = input.required<FfmpegInfo>();

  protected readonly check = this.ffmpeg.updateCheck;
  protected readonly downloadPage = FFMPEG_DOWNLOAD_PAGE;
  /**
   * The check found a newer release, for an ffmpeg that works: one too old to process anything
   * already says how to update it, above.
   */
  protected readonly outdated = computed(() => {
    const check = this.check();
    return check.step === 'done' && check.comparison === 'outdated' && this.tools().supported;
  });
  protected readonly command = computed(() => updateCommand(this.tools().path, this.platform));

  protected checkForUpdates(): void {
    void this.ffmpeg.checkForUpdates();
  }

  /** `ffmpeg and ffprobe are 7.1`; `ffmpeg is 7.1 and ffprobe is 7.0` when they differ. */
  protected versions(tools: readonly ComparedTool[]): string {
    const versions = new Set(tools.map((tool) => shortVersion(tool.version)));
    const [version] = versions;
    return versions.size === 1 && version !== undefined
      ? `${names(tools)} ${tools.length === 1 ? 'is' : 'are'} ${version}`
      : tools.map((tool) => `${tool.name} is ${shortVersion(tool.version)}`).join(' and ');
  }

  /** `this build (N-118385-g0225fe857d)`, or `these builds (…, …)` when they differ. */
  protected builds(tools: readonly ComparedTool[]): string {
    const versions = [...new Set(tools.map((tool) => tool.version))];
    return `${versions.length === 1 ? 'this build' : 'these builds'} (${versions.join(', ')})`;
  }
}

/** `ffmpeg`, `ffmpeg and ffprobe`. */
function names(tools: readonly ComparedTool[]): string {
  return tools.map((tool) => tool.name).join(' and ');
}
