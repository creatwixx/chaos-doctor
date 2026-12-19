#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { diagnose } from './agent.js';
import { liveBackend, loadFixture, replayBackend } from './backends.js';
import { providersFromEnv } from './providers.js';
import type { Command } from './tools.js';

const USAGE = `Usage: chaos-doctor [--replay <scenario>] "<symptom>"

  --replay <scenario>   diagnose a recorded device instead of this machine:
                        crash-loop, disk-full or dns-down

Without --replay the tools run real commands on this machine (Linux with systemd).
Set ANTHROPIC_API_KEY or OPENAI_API_KEY in the environment or in a .env file.`;

/** The approval step for restart_service. Anything but an explicit "y" is a no. */
async function approve(commands: Command[]): Promise<boolean> {
  const text = commands.map((command) => command.join(' ')).join('; ');
  if (!process.stdin.isTTY) {
    console.error(`Not running "${text}": approval needs an interactive terminal.`);
    return false;
  }
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await terminal.question(`\nThe agent wants to run: ${text}\nAllow? [y/N] `);
  terminal.close();
  return answer.trim().toLowerCase() === 'y';
}

async function main(): Promise<number> {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: the keys come from the environment.
  }
  const { values, positionals } = parseArgs({
    options: { replay: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: true,
  });
  const symptom = positionals.join(' ').trim();
  if (values.help || !symptom) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }

  if (!values.replay && process.platform !== 'linux') {
    // Fail before spending tokens: without systemd every tool would only report "command not found".
    throw new Error('live mode needs Linux with systemd; on this system use --replay <scenario>');
  }
  const backend = values.replay ? replayBackend(loadFixture(values.replay)) : liveBackend();
  // Progress goes to stderr, so stdout holds only the report.
  const log = (line: string) => console.error(line);
  const diagnosis = await diagnose(providersFromEnv(process.env), { backend, symptom, approve, log });

  console.log(`\n${diagnosis.report}\n`);
  const { input, output } = diagnosis.usage;
  log(`${diagnosis.provider} · ${diagnosis.steps} steps · ${input} input + ${output} output tokens`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: Error) => {
    console.error(`chaos-doctor: ${error.message}`);
    process.exitCode = 1;
  },
);
