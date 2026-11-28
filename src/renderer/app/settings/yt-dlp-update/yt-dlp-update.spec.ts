import { updateCommand } from './yt-dlp-update';

describe('updateCommand', () => {
  it.each([
    ['C:\\Users\\Sébastien\\AppData\\Local\\Microsoft\\WinGet\\Links\\yt-dlp.exe', 'win32'],
    ['c:\\users\\seb\\appdata\\local\\microsoft\\winget\\packages\\yt-dlp\\yt-dlp.exe', 'win32'],
  ])('updates %s with winget', (path, platform) => {
    expect(updateCommand(path, platform)).toBe('winget upgrade yt-dlp.yt-dlp');
  });

  it.each([
    ['C:\\Users\\seb\\scoop\\shims\\yt-dlp.exe', 'win32', 'scoop update yt-dlp'],
    ['C:\\ProgramData\\chocolatey\\bin\\yt-dlp.exe', 'win32', 'choco upgrade yt-dlp'],
    ['/opt/homebrew/bin/yt-dlp', 'darwin', 'brew upgrade yt-dlp'],
    ['/usr/local/Cellar/yt-dlp/2026.11.23/bin/yt-dlp', 'darwin', 'brew upgrade yt-dlp'],
    ['/usr/local/bin/yt-dlp', 'darwin', 'brew upgrade yt-dlp'],
    ['/home/linuxbrew/.linuxbrew/bin/yt-dlp', 'linux', 'brew upgrade yt-dlp'],
    ['/home/seb/.local/share/pipx/venvs/yt-dlp/bin/yt-dlp', 'linux', 'pipx upgrade yt-dlp'],
    ['/snap/bin/yt-dlp', 'linux', 'sudo snap refresh yt-dlp'],
  ])('updates %s (%s) with %s', (path, platform, command) => {
    expect(updateCommand(path, platform)).toBe(command);
  });

  it.each([
    // Homebrew’s folder on an Intel Mac; on Linux, whatever was installed there by hand.
    ['/usr/local/bin/yt-dlp', 'linux'],
    ['/usr/bin/yt-dlp', 'linux'],
    ['/home/seb/.local/bin/yt-dlp', 'linux'],
    ['D:\\Tools\\yt-dlp.exe', 'win32'],
  ])('gives no command for %s (%s)', (path, platform) => {
    expect(updateCommand(path, platform)).toBeNull();
  });
});
