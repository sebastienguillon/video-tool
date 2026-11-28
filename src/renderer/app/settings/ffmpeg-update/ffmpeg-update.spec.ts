import { updateCommand } from './ffmpeg-update';

describe('updateCommand', () => {
  it.each([
    [
      'C:\\Users\\Sébastien\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.0.1-full_build\\bin\\ffmpeg.exe',
      'winget upgrade Gyan.FFmpeg',
    ],
    [
      'c:\\users\\seb\\appdata\\local\\microsoft\\winget\\packages\\BtbN.FFmpeg.GPL_Microsoft.Winget.Source_8wekyb3d8bbwe\\bin\\ffmpeg.exe',
      'winget upgrade BtbN.FFmpeg.GPL',
    ],
    // Its links name no package: Gyan's is the one winget installs as FFmpeg.
    [
      'C:\\Users\\Sébastien\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe',
      'winget upgrade Gyan.FFmpeg',
    ],
  ])('updates %s with winget', (path, command) => {
    expect(updateCommand(path, 'win32')).toBe(command);
  });

  it.each([
    ['C:\\Users\\seb\\scoop\\shims\\ffmpeg.exe', 'win32', 'scoop update ffmpeg'],
    ['C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe', 'win32', 'choco upgrade ffmpeg'],
    ['/opt/homebrew/bin/ffmpeg', 'darwin', 'brew upgrade ffmpeg'],
    ['/usr/local/Cellar/ffmpeg/8.0.1/bin/ffmpeg', 'darwin', 'brew upgrade ffmpeg'],
    ['/usr/local/bin/ffmpeg', 'darwin', 'brew upgrade ffmpeg'],
    ['/home/linuxbrew/.linuxbrew/bin/ffmpeg', 'linux', 'brew upgrade ffmpeg'],
    ['/snap/bin/ffmpeg', 'linux', 'sudo snap refresh ffmpeg'],
  ])('updates %s (%s) with %s', (path, platform, command) => {
    expect(updateCommand(path, platform)).toBe(command);
  });

  it.each([
    // Homebrew’s folder on an Intel Mac; on Linux, whatever was installed there by hand.
    ['/usr/local/bin/ffmpeg', 'linux'],
    // A distribution’s: it keeps the version it shipped with.
    ['/usr/bin/ffmpeg', 'linux'],
    ['C:\\ffmpeg\\bin\\ffmpeg.exe', 'win32'],
  ])('gives no command for %s (%s)', (path, platform) => {
    expect(updateCommand(path, platform)).toBeNull();
  });
});
