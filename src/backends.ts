import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';

export interface CommandResult {
  stdout: string;
  stderr: string;
  code: number;
}

/** The only way a tool can touch the device: one program, one argument array, no shell. */
export interface Backend {
  exec(file: string, args: string[]): Promise<CommandResult>;
}

/** A recorded device: every command the tools can run, with the output it produced. */
export interface Fixture {
  description: string;
  symptom: string;
  /** Case-insensitive regular expression the diagnosis must match; used by the evals. */
  expect: string;
  commands: Record<string, CommandResult>;
}

const MAX_BUFFER = 1024 * 1024;

/** Runs real commands on this machine. */
export function liveBackend(timeoutMs = 10_000): Backend {
  return {
    exec: (file, args) =>
      new Promise((resolve) => {
        execFile(file, args, { timeout: timeoutMs, maxBuffer: MAX_BUFFER }, (error, stdout, stderr) => {
          if (!error) return resolve({ stdout, stderr, code: 0 });
          // A non-zero exit is data, not a failure: `systemctl status` exits 3 for a dead unit.
          if (typeof error.code === 'number') return resolve({ stdout, stderr, code: error.code });
          const reason = error.killed ? `timed out after ${timeoutMs} ms` : error.message;
          resolve({ stdout, stderr: stderr + reason, code: -1 });
        });
      }),
  };
}

/** Answers from a recorded fixture instead of running anything, so it works on any OS. */
export function replayBackend(fixture: Fixture): Backend {
  return {
    exec: async (file, args) => {
      const command = [file, ...args].join(' ');
      return fixture.commands[command] ?? { stdout: '', stderr: `replay: no recording for "${command}"`, code: 127 };
    },
  };
}

export function loadFixture(name: string): Fixture {
  // The name comes from the command line and becomes part of a path.
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`invalid scenario name: ${name}`);
  let text: string;
  try {
    text = readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8');
  } catch {
    throw new Error(`unknown scenario: ${name} (see the fixtures folder)`);
  }
  return JSON.parse(text) as Fixture;
}
