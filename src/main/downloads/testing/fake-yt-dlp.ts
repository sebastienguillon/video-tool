/**
 * A stand-in for yt-dlp in tests, run with Node (`process.execPath`, then this file): it follows the
 * steps given as JSON in `FAKE_YT_DLP_STEPS`, printing what yt-dlp would print and writing the files
 * it would write, then exits with the code of an `exit` step (0 without one), or waits to be killed
 * after a `hang` step.
 */
import { closeSync, openSync, rmSync, writeSync } from 'node:fs';

export type FakeStep =
  /** A line on stdout; with `split`, written in two at that byte, a moment apart. */
  | { readonly out: string; readonly split?: number }
  /** A line on stderr. */
  | { readonly err: string }
  /** An `info` event whose title is that environment variable (`null` when it is not set). */
  | { readonly echoEnv: string }
  /** A `file` event whose path is the arguments this script was given, joined by `|`. */
  | { readonly echoArgs: true }
  /** Creates a file with a few bytes in it, kept open with `open` (as a download in progress is). */
  | { readonly create: string; readonly open?: boolean }
  /** Deletes a file, as yt-dlp deletes the original of a conversion. */
  | { readonly deleteFile: string }
  | { readonly wait: number }
  | { readonly hang: true }
  | { readonly exit: number };

/** The environment variable that holds the steps. */
export const FAKE_STEPS_VARIABLE = 'FAKE_YT_DLP_STEPS';

const PREFIX = '[video-tool] ';
const STDOUT = 1;
const STDERR = 2;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Writes whole, synchronously: nothing is lost when the process exits or is killed. */
function write(fd: number, bytes: Uint8Array): void {
  for (let offset = 0; offset < bytes.length;) {
    offset += writeSync(fd, bytes, offset);
  }
}

const encoder = new TextEncoder();
const steps = JSON.parse(process.env[FAKE_STEPS_VARIABLE] ?? '[]') as FakeStep[];
for (const step of steps) {
  if ('out' in step) {
    const bytes = encoder.encode(`${step.out}\n`);
    const split = step.split ?? bytes.length;
    write(STDOUT, bytes.subarray(0, split));
    if (split < bytes.length) {
      await sleep(50);
      write(STDOUT, bytes.subarray(split));
    }
  } else if ('err' in step) {
    write(STDERR, encoder.encode(`${step.err}\n`));
  } else if ('echoEnv' in step) {
    const title = process.env[step.echoEnv] ?? null;
    write(STDOUT, encoder.encode(`${PREFIX}info ${JSON.stringify({ title })}\n`));
  } else if ('echoArgs' in step) {
    const args = process.argv.slice(2).join('|');
    write(STDOUT, encoder.encode(`${PREFIX}file ${JSON.stringify(args)}\n`));
  } else if ('create' in step) {
    const fd = openSync(step.create, 'w');
    write(fd, encoder.encode('partial'));
    if (step.open !== true) {
      closeSync(fd);
    }
  } else if ('deleteFile' in step) {
    rmSync(step.deleteFile, { force: true });
  } else if ('wait' in step) {
    await sleep(step.wait);
  } else if ('hang' in step) {
    setInterval(() => undefined, 60_000);
    break;
  } else {
    process.exitCode = step.exit;
    break;
  }
}
