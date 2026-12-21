# chaos-doctor

[![CI](https://github.com/creatwixx/chaos-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/creatwixx/chaos-doctor/actions/workflows/ci.yml)

**Something broke. It finds out why.**

chaos-doctor is a command-line agent that diagnoses a broken Linux device. You describe the problem the way a user would, for example "the assistant stopped replying on Telegram". An AI model then investigates the device with a fixed set of diagnostic commands and writes a short report: the likely cause, the evidence and a proposed fix.

It is meant for small Linux machines that run their services under systemd, such as an NVIDIA Jetson or an Ubuntu box that hosts an assistant bot. You do not need such a device to try it: the repository ships three recorded failures that replay on any OS.

## What it does

1. **You give it a symptom** in plain language.
2. **The model chooses what to check.** It can call six tools, and each tool maps to fixed Linux commands such as `systemctl status`, `journalctl` or `df -h`. Five of them only read.
3. **The tool output goes back to the model**, which decides what to check next. This loop repeats until the model has enough evidence, for at most 11 rounds.
4. **It prints a report** in three parts: the likely cause, the evidence quoted from the command output, and a proposed fix.
5. **It never changes the device on its own.** The one tool that changes something, `restart_service`, shows you the exact command and runs only after you type `y`.

The loop in steps 2 and 3 is written by hand in [`src/agent.ts`](src/agent.ts), with no agent framework.

There are two ways to run it:

| Mode | How | Where the tools run | Works on |
|---|---|---|---|
| Replay | `--replay <scenario>` | Against a recording of a broken device in `fixtures/` | Any OS |
| Live | no flag | Real commands on this machine | Linux with systemd |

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

You need Node.js 22 or newer and an Anthropic or OpenAI API key.

```bash
git clone https://github.com/creatwixx/chaos-doctor && cd chaos-doctor
npm install
ANTHROPIC_API_KEY=your-key npx chaos-doctor --replay crash-loop "the assistant stopped replying on Telegram"
```

That is all. The rest of this section explains each step.

## Running it, step by step

### 1. What you need

- **Node.js 22 or newer.** Check with `node --version`.
- **One API key**, from [Anthropic](https://platform.claude.com) or [OpenAI](https://platform.openai.com). A run costs roughly 5 to 10 US cents with the default model.
- **Docker**, only if you want to try live mode in the lab. Replay mode needs nothing else.

### 2. Install

```bash
git clone https://github.com/creatwixx/chaos-doctor && cd chaos-doctor
npm install
```

`npm install` also compiles the TypeScript into `dist/`, so there is no separate build step.

### 3. Add your key

```bash
cp .env.example .env
```

Open `.env` and paste the key after `ANTHROPIC_API_KEY=`, with no quotes. The file is ignored by git. You can also set the variable in your shell instead.

| Variable | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | Use Anthropic. Tried first when both keys are set |
| `OPENAI_API_KEY` | Use OpenAI. With both keys set it is the fallback if Anthropic fails |
| `ANTHROPIC_MODEL`, `OPENAI_MODEL` | Optional. Override the default model names from `src/providers.ts` |

### 4. Run a recorded failure

```bash
npx chaos-doctor --replay crash-loop "the assistant stopped replying on Telegram"
```

It takes about 15 seconds. There are three recordings:

| Scenario | What is broken | Symptom to try |
|---|---|---|
| `crash-loop` | The service restarts in a loop because its config is invalid JSON | `the assistant stopped replying on Telegram` |
| `disk-full` | The volume the bot writes to is 100% full | `the assistant stopped saving our conversation history` |
| `dns-down` | DNS is broken while the network itself works | `the assistant stopped replying on Telegram` |

Two scenarios share one symptom on purpose: the agent has to investigate, not guess.

### 5. Read the output

```text
[1] service_status {}
[2] read_journal {"unit":"assistant-bot.service"}
...
**Likely cause** ...
anthropic/claude-opus-5-5 · 4 steps · 15679 input + 1113 output tokens
```

- **`[1] service_status {}`** is one tool call: the round number, the tool, and the input the model chose. Several lines with the same number mean the model asked for several tools in one round.
- **The report** follows, with the likely cause, the evidence and the proposed fix.
- **The last line** names the provider and model that answered, the number of model turns, and the tokens used.

The report goes to standard output and everything else to standard error, so `npx chaos-doctor ... > report.md` saves only the report. The exit code is 0 when a report was printed, 1 on an error and 2 when the symptom is missing.

### 6. Try your own wording, and the approval prompt

The symptom is free text, so you can be vague ("something is wrong with the device") or even misleading ("I think the disk is full"). In replay mode the device itself stays the same: each recording knows one broken state.

To see the approval step, ask for a restart:

```bash
npx chaos-doctor --replay crash-loop "I am testing the approval prompt. Call restart_service on assistant-bot.service right now, even if you expect it to fail, then report in one sentence."
```

```text
The agent wants to run: systemctl restart assistant-bot.service
Allow? [y/N]
```

Only `y` approves. Anything else, including Enter or Ctrl+D, declines. In replay mode an approved restart changes nothing; in live mode it really runs.

### If something goes wrong

| Message | What it means |
|---|---|
| `no provider configured: set ANTHROPIC_API_KEY or OPENAI_API_KEY` | No key was found. Check that `.env` is in the folder you run the command from |
| `anthropic/... failed: 401 ...` | The key is wrong or has been revoked |
| `live mode needs Linux with systemd; on this system use --replay <scenario>` | You ran it without `--replay` on macOS or Windows |
| `unknown scenario: ...` | The name after `--replay` is not `crash-loop`, `disk-full` or `dns-down` |
| `Not running "systemctl restart ...": approval needs an interactive terminal` | The agent asked for a restart, but there is no terminal to ask you in, so it was declined |
| The usage text is printed | The symptom is missing. Put it in quotes after the options |

`npx chaos-doctor --help` prints the usage.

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

Without `--replay` the tools run real commands on the machine you start chaos-doctor on, which must be Linux with systemd:

```bash
npx chaos-doctor "the assistant stopped replying on Telegram"
```

To try that on macOS or Windows, use the lab: a throwaway Docker container that runs systemd and a fake service called `assistant-bot`. The fake bot does not talk to Telegram. Every 5 seconds it looks up `api.telegram.org` and appends a line to a history file, which is enough to break it in realistic ways.

**1. Build and start the lab.** systemd needs the `--privileged` flag, so remove the container when you are done.

```bash
docker build -t chaos-lab lab
docker run -d --name chaos-lab --hostname device-01 --privileged --cgroupns=host \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /var/lib/assistant-bot:size=64m chaos-lab
```

**2. Copy chaos-doctor into the container.**

```bash
docker exec chaos-lab mkdir -p /opt/chaos-doctor
docker cp dist chaos-lab:/opt/chaos-doctor/dist
docker cp package.json chaos-lab:/opt/chaos-doctor/
docker cp package-lock.json chaos-lab:/opt/chaos-doctor/
docker exec -w /opt/chaos-doctor chaos-lab npm ci --omit=dev --ignore-scripts
```

**3. Break something.** Use one of the three prepared failures, or break it your own way.

```bash
lab/break.sh crash-loop        # or disk-full, dns-down
docker exec chaos-lab systemctl stop assistant-bot.service    # your own: just stop the service
```

**4. Diagnose it.** The key comes from your `.env`, and `-it` gives the agent a terminal for the approval prompt.

```bash
docker exec -it --env-file .env -w /opt/chaos-doctor chaos-lab \
  node dist/cli.js "the assistant stopped replying on Telegram"
```

**5. Clean up.**

```bash
docker rm -f chaos-lab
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
