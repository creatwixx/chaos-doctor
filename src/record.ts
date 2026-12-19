// Records a fixture: runs every command the tools can run on this machine and saves the results.
// Usage: node dist/record.js <fixture.json> <unit> <host>...
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { liveBackend, type Fixture } from './backends.js';
import { tools } from './tools.js';

const [file, unit, ...hosts] = process.argv.slice(2);
if (!file || !unit || hosts.length === 0) {
  console.error('usage: node dist/record.js <fixture.json> <unit> <host>...');
  process.exit(2);
}

// Re-recording keeps the hand-written description, symptom and expected words.
const previous: Partial<Fixture> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const fixture: Fixture = {
  description: previous.description ?? '',
  symptom: previous.symptom ?? '',
  expect: previous.expect ?? '',
  commands: {},
};

const backend = liveBackend();
const inputs = [{}, { unit }, ...hosts.map((host) => ({ host }))];
for (const tool of tools) {
  for (const input of inputs) {
    let commands;
    try {
      commands = tool.commands(input);
    } catch {
      continue; // this tool does not accept this input
    }
    for (const [program, ...args] of commands) {
      const key = [program, ...args].join(' ');
      if (key in fixture.commands) continue;
      // shortcut: a replayed restart always succeeds and changes nothing afterwards, upgrade to a stateful replay if a scenario must verify the fix
      fixture.commands[key] = tool.needsApproval ? { stdout: '', stderr: '', code: 0 } : await backend.exec(program, args);
    }
  }
}

writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`recorded ${Object.keys(fixture.commands).length} commands to ${file}`);
