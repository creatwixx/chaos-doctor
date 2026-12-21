# chaos-doctor

[![CI](https://github.com/creatwixx/chaos-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/creatwixx/chaos-doctor/actions/workflows/ci.yml)

**Something broke. It finds out why.**

A CLI agent that diagnoses problems on a Linux/systemd device. You describe a symptom in plain language. The agent runs diagnostic tools, then reports the likely cause, the evidence and a proposed fix. The agent loop is written by hand, with no agent framework.

## Demo

A real run against the recorded `crash-loop` scenario (report shortened):

```text
$ npx chaos-doctor --replay crash-loop "the assistant stopped replying on Telegram"
[1] service_status {}
[1] disk_usage {}
[1] memory_usage {}
[2] service_status {"unit":"assistant-bot.service"}
[2] read_journal {"unit":"assistant-bot.service"}
[3] network_check {"host":"api.telegram.org"}

**Likely cause**
The bot can't start because its config file `/etc/assistant-bot/config.json` contains broken JSON.
systemd keeps restarting it and it keeps crashing, so nothing is left running to answer messages.

**Evidence**
- `systemctl status assistant-bot.service`: `Active: activating (auto-restart) (Result: exit-code)`
- The journal shows the same error on every attempt, 11 restarts so far:
  `node[160]: Invalid config /etc/assistant-bot/config.json: Expected double-quoted property name
  in JSON at position 56 (line 1 column 57)`
- I ruled out other causes: disk, memory and network/DNS are fine.

**Proposed fix**
1. Open `/etc/assistant-bot/config.json` and look at character 57 of line 1.
2. Check the file with `jq . /etc/assistant-bot/config.json`. It should parse without errors.
3. Restart the bot: `systemctl restart assistant-bot.service`.

I didn't restart the service because the config is still broken and it would crash again straight
away. Once you've fixed the file, tell me and I'll restart it and check the result.

anthropic/claude-opus-5-5 · 4 steps · 15679 input + 1113 output tokens
```

## Quickstart

You need Node.js 22 or newer and an Anthropic or OpenAI API key. Replay mode runs on any OS.

```bash
git clone https://github.com/creatwixx/chaos-doctor && cd chaos-doctor
npm install
ANTHROPIC_API_KEY=your-key npx chaos-doctor --replay crash-loop "the assistant stopped replying on Telegram"
```

`npm install` also builds the CLI. Instead of passing the key inline you can copy `.env.example` to `.env` and put it there. With `OPENAI_API_KEY` set as well, OpenAI is the fallback if Anthropic fails.

| Scenario | What is broken | Symptom to try |
|---|---|---|
| `crash-loop` | The service restarts in a loop because its config is invalid JSON | `the assistant stopped replying on Telegram` |
| `disk-full` | The volume the bot writes to is 100% full | `the assistant stopped saving our conversation history` |
| `dns-down` | DNS is broken while the network itself works | `the assistant stopped replying on Telegram` |

Two scenarios share one symptom on purpose: the agent has to investigate, not guess. A run uses roughly 10,000 to 16,000 input and 1,000 output tokens.

## How it works

```mermaid
flowchart LR
  S([symptom]) --> CLI[cli.ts]
  CLI --> A[agent.ts<br/>loop, step limit, approval]
  A <--> P[providers.ts<br/>Anthropic, then OpenAI]
  A --> T[tools.ts<br/>schema, validation, argv]
  T --> B{backends.ts}
  B --> L[live: execFile]
  B --> R[replay: fixtures/*.json]
```

| File | What it does |
|---|---|
| `src/cli.ts` | Arguments, `.env`, backend choice, the approval prompt, output |
| `src/agent.ts` | The loop: model, tool calls, tool results, model. Step limit, token count, fallback |
| `src/providers.ts` | One `Chat` interface with an Anthropic and an OpenAI implementation |
| `src/tools.ts` | The six tools: JSON Schema, input validation, argument arrays, output truncation |
| `src/backends.ts` | One `exec` interface: `live` runs commands, `replay` answers from a fixture |
| `src/record.ts` | Records a fixture by running every command the tools can run |

| Tool | Commands | Writes? |
|---|---|---|
| `service_status` | `systemctl status`, or `systemctl list-units` and `list-unit-files` (enabled) | no |
| `read_journal` | `journalctl` (last 50 lines of one unit) | no |
| `disk_usage` | `df -h` | no |
| `memory_usage` | `free -m` | no |
| `network_check` | `getent hosts`, `ping -c 1`, `cat /etc/resolv.conf` | no |
| `restart_service` | `systemctl restart` | yes, after approval |

## Safety

- **No shell.** Every command is `execFile` with an argument array. There is no string to inject into.
- **Validated input.** Unit names and hosts must match a strict pattern and can never start with a dash, so they cannot be read as flags. Invalid input goes back to the model as an error and nothing runs.
- **Approval in code, not in the prompt.** `restart_service` runs only after you type `y` in the terminal, and you see the exact command first. Without an interactive terminal it is declined.
- **Bounded.** Commands time out after 10 seconds, output is cut to 8,000 characters, and after 11 rounds of tool calls further calls are refused, so the model must write its report.
- **Tool output is untrusted.** A log line cannot trigger a restart on its own: the only tool that changes the device needs a human.

## Live mode and the lab

Without `--replay` the tools run real commands on the local machine, which must be Linux with systemd. To try that on any OS with Docker, use the lab: a throwaway container with systemd and a fake `assistant-bot` service. Build the lab, break something, then copy the CLI in and run it there (the key comes from your `.env`):

```bash
docker build -t chaos-lab lab
docker run -d --name chaos-lab --hostname device-01 --privileged --cgroupns=host \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /var/lib/assistant-bot:size=64m chaos-lab
lab/break.sh crash-loop        # or disk-full, dns-down

docker exec chaos-lab mkdir -p /opt/chaos-doctor
docker cp dist chaos-lab:/opt/chaos-doctor/dist
docker cp package.json chaos-lab:/opt/chaos-doctor/
docker cp package-lock.json chaos-lab:/opt/chaos-doctor/
docker exec -w /opt/chaos-doctor chaos-lab npm ci --omit=dev --ignore-scripts
docker exec -it --env-file .env -w /opt/chaos-doctor chaos-lab \
  node dist/cli.js "the assistant stopped replying on Telegram"

docker rm -f chaos-lab         # when you are done
```

The three fixtures were recorded from this container with `src/record.ts`, so they contain no personal hostnames, users or paths. A test checks them for home-directory paths on every run.

## Tests and evals

```bash
npm test         # no API key, no cost
npm run eval     # 3 scenarios against a real model, needs a key
```

- The agent loop is tested with a scripted fake provider: tool results, invalid input, approval granted and declined, the step limit, and fallback.
- Tools are tested against the recorded fixtures, and the live backend against real commands (on Linux, in CI).
- The evals replay each scenario through the real agent and check that the report names the right root cause.

## Design decisions

- **Each provider keeps its own history.** Both APIs need the model's thinking or reasoning items sent back unchanged, so history is not translated between formats.
- **Fallback restarts the diagnosis** with the next provider. It never happens after an approved restart, so a write is never repeated.
- **One seam for the backend.** Tools build argument arrays and the backend runs them or looks them up. Live and replay share all tool code, and a fixture is a map from command to result.
- **The JSON Schema is a hint, validation is the boundary.** The schema helps the model; `tools.ts` checks every value again before anything runs.
- **Official SDKs, nothing else at runtime.** Arguments, `.env` loading and prompts use the Node standard library.

## Known limitations

- **The OpenAI provider has not been run against the real API.** Its response mapping is tested, but only Anthropic was used for the real runs and evals.
- **Logs leave the device.** Tool output is sent to the model provider as-is. There is no redaction of secrets that may appear in a journal.
- **`network_check` resolves any hostname the model asks for.** A hostile log line could try to use that to leak data through DNS lookups.
- **Replay is stateless and narrow.** A replayed restart always succeeds and changes nothing afterwards. A fixture knows only `assistant-bot.service` and the hosts that were recorded; anything else answers "no recording".
- **A slow restart is reported as a timeout.** `systemctl restart` is cut off after 10 seconds like every command, but systemd finishes the job anyway, so the report can say "timed out" for a restart that worked.
- **Malformed tool arguments from OpenAI end that provider's run.** Wrong values go back to the model as an error; arguments that are not valid JSON do not.
- **Token usage of a failed provider is not counted** when the fallback takes over.
- **Live mode needs permission to restart services**, in practice root.
- `read_journal` always returns the last 50 lines, and only `.service` units are supported.

## Next steps

- Expose the same read-only tools as an MCP server.
- Run the live backend against a remote device over SSH.
- Redact secrets in tool output and restrict `network_check` to an allowlist.
- Prompt caching, to cut the cost of the repeated history.

## How AI tools were used

This project was built with Claude Code. I wrote the brief and the constraints: a hand-written loop, minimal code, no shell strings, approval for the one write tool. I chose between the options it proposed, such as the official SDKs and leaving the MCP server for later. Claude wrote the plan, the code, the tests and this README, and every commit carries a `Co-Authored-By` trailer.

## License

MIT
