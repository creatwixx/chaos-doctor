import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { diagnose } from '../src/agent.js';
import { loadFixture, replayBackend } from '../src/backends.js';
import { providersFromEnv } from '../src/providers.js';

// Evals call a real model and cost tokens, so they are not part of `npm test`. Run with `npm run eval`.
try {
  process.loadEnvFile();
} catch {
  // No .env file: the keys come from the environment.
}
const providers = providersFromEnv(process.env);
const scenarios = readdirSync(new URL('../fixtures', import.meta.url))
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace('.json', ''));

describe.skipIf(providers.length === 0)('the agent names the right root cause', () => {
  it.each(scenarios)('%s', { timeout: 300_000 }, async (scenario) => {
    const fixture = loadFixture(scenario);
    const diagnosis = await diagnose(providers, {
      backend: replayBackend(fixture),
      symptom: fixture.symptom,
      approve: async () => false,
      log: () => {},
    });
    const { input, output } = diagnosis.usage;
    console.log(`${scenario}: ${diagnosis.provider}, ${diagnosis.steps} steps, ${input} + ${output} tokens`);
    expect(diagnosis.report).toMatch(new RegExp(fixture.expect, 'i'));
  });
});
