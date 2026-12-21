import type { Backend } from './backends.js';

/** One program and its arguments. Never a shell string. */
export type Command = [string, ...string[]];

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for the input, sent as-is to both providers. A hint for the model, not a guarantee. */
  parameters: Record<string, unknown>;
  /** True for tools that change the device: the agent must get the user's approval first. */
  needsApproval?: boolean;
  /** The trust boundary: validates the model's input and returns the commands to run. Throws on bad input. */
  commands(input: Record<string, unknown>): Command[];
}

// Both patterns start with a letter or digit, so a value can never be read as a command-line flag.
const UNIT = /^[A-Za-z0-9][A-Za-z0-9@_.:-]{0,120}\.service$/;
const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;

function unit(input: Record<string, unknown>): string {
  if (typeof input.unit !== 'string' || !UNIT.test(input.unit)) {
    throw new Error('invalid "unit": expected a systemd service name such as "nginx.service"');
  }
  return input.unit;
}

function host(input: Record<string, unknown>): string {
  if (typeof input.host !== 'string' || !HOST.test(input.host)) {
    throw new Error('invalid "host": expected a hostname or IPv4 address such as "example.com" or "1.1.1.1"');
  }
  return input.host;
}

function schema(properties: Record<string, unknown>, required: string[]) {
  return { type: 'object', properties, required, additionalProperties: false };
}

const UNIT_PARAM = { unit: { type: 'string', description: 'systemd unit name ending in .service' } };

export const tools: Tool[] = [
  {
    name: 'service_status',
    description:
      'Show the systemd status of one service. Without "unit", list the loaded services and the services enabled to start at boot: use that to find the unit name behind a symptom. An enabled service that is missing from the loaded list is stopped.',
    parameters: schema(UNIT_PARAM, []),
    commands: (input) =>
      input.unit === undefined
        ? [
            ['systemctl', 'list-units', '--type=service', '--no-pager', '--plain'],
            // A cleanly stopped service is unloaded and missing from list-units; the enabled list still names it.
            ['systemctl', 'list-unit-files', '--type=service', '--state=enabled', '--no-pager'],
          ]
        : [['systemctl', 'status', '--no-pager', '--full', unit(input)]],
  },
  {
    name: 'read_journal',
    description: 'Read the last 50 journal lines of one service.',
    parameters: schema(UNIT_PARAM, ['unit']),
    commands: (input) => [['journalctl', `--unit=${unit(input)}`, '--lines=50', '--no-pager', '--output=short-iso']],
  },
  {
    name: 'disk_usage',
    description: 'Show used and free space for every mounted filesystem.',
    parameters: schema({}, []),
    commands: () => [['df', '-h']],
  },
  {
    name: 'memory_usage',
    description: 'Show used and free memory and swap, in MiB.',
    parameters: schema({}, []),
    commands: () => [['free', '-m']],
  },
  {
    name: 'network_check',
    description:
      'Resolve a host through the system resolver, ping it once, and show the DNS configuration. Pass an IP address such as 1.1.1.1 to test connectivity without DNS.',
    parameters: schema({ host: { type: 'string', description: 'hostname or IPv4 address' } }, ['host']),
    commands: (input) => [
      ['getent', 'hosts', host(input)],
      ['ping', '-c', '1', '-W', '2', host(input)],
      ['cat', '/etc/resolv.conf'],
    ],
  },
  {
    name: 'restart_service',
    description:
      'Restart one service. The user is asked to approve it in the terminal first. Only useful once the underlying cause is fixed.',
    parameters: schema(UNIT_PARAM, ['unit']),
    needsApproval: true,
    commands: (input) => [['systemctl', 'restart', unit(input)]],
  },
];

const MAX_OUTPUT = 8000;

/** Runs the commands in order and returns one text block for the model, cut to a fixed size. */
export async function runCommands(commands: Command[], backend: Backend): Promise<string> {
  const blocks: string[] = [];
  for (const [file, ...args] of commands) {
    const result = await backend.exec(file, args);
    const exit = result.code === 0 ? '' : `\n[exit code ${result.code}]`;
    blocks.push(`$ ${[file, ...args].join(' ')}\n${result.stdout}${result.stderr}${exit}`);
  }
  const output = blocks.join('\n\n');
  if (output.length <= MAX_OUTPUT) return output;
  // Keep both ends: the start of a listing and the most recent log lines both matter.
  const half = MAX_OUTPUT / 2;
  return `${output.slice(0, half)}\n[... ${output.length - MAX_OUTPUT} characters truncated ...]\n${output.slice(-half)}`;
}
