# morphe — a morphic coding harness

A tiny, model-agnostic coding agent harness in TypeScript, inspired by [FreeHand](https://github.com/microsoft/FreeHand)
and [pi](https://github.com/earendil-works/pi). About 1,550 lines of code (1,950 with comments), no build step.

**Give the model a shell, its own context, and a meter, and let it decide everything else.**

**Then make it yours, for all your projects or for one:** a file in `~/.morphe/` or in a project's `.morphe/` with the same
name as one of morphe's files (`tools.ts`, `prompt.ts`, `loop.ts`, `context.ts`...) replaces it. You can extend morphe's
version or rewrite it. There's no plugin API to learn: the extension points are the files themselves. See
[Overrides](#overrides).

**Or let the model make it the project's:** `morph`, the one skill morphe comes with, has the model study the project and
grow the harness it needs there (skills, tools, the prompt, the loop), as small as it can be, so it can code, test,
verify and deploy in that project. Morph again when the project has changed. See [Morph](#morph).

That is what makes morphe a *morphic* harness: it ships only the core, the loop, and the model grows the rest into
the harness each project needs, as small and as cheap per task as it can make it, and reshapes it as the project changes.

| Decision | Typical harness | morphe |
|---|---|---|
| How to approach the task | rules and workflows in a long system prompt | a short prompt that only describes the runtime |
| What tools to use | dozens of preset tools | one `bash` tool |
| How long a command runs | fixed timeouts | the model sets `timeout_s`, or runs jobs detached |
| What stays in context | auto-compaction at a threshold | the model edits its own `transcript.json` |
| Specialized know-how | baked into the prompt | skills: listed by name, read by the model when it wants |
| Your own behavior | plugin APIs, hooks, config | `~/.morphe/` (yours) and `.morphe/` (a project's) replace morphe's files |

## Install

You need Node 22.18 or later (`node -v`). Then:

```bash
npm install -g github:rogarmu8/morphe
```

That's it: `morphe` is on your PATH, and `mo` is the same command, shorter. Run the same command again to update, and `npm uninstall -g morphe` to remove it. There's
no build step: morphe runs its `.ts` files as they are. (Node won't run TypeScript inside `node_modules`, so `bin/morphe.js`
strips the types of morphe's own files itself when it's installed there, with the same function Node uses.)

morphe runs on Linux, macOS and Windows. On Windows, commands run in Git Bash, so install
[Git for Windows](https://git-scm.com/downloads/win) first; morphe finds its `bash.exe` (`MORPHE_BASH` points at another
one). Under WSL, morphe is on Linux.

To work on morphe itself, use a clone instead: `git clone https://github.com/rogarmu8/morphe.git && cd morphe && npm install &&
npm link`. `morphe` then runs the clone, so your edits take effect at once.

Then log in to a model provider:

```bash
morphe login
```

It asks which provider (Anthropic, OpenAI, OpenRouter or DeepSeek), then how: in the browser, or with an API key. Then
it lists that provider's models to pick one, and its thinking level. Everything is a numbered list. See
[Log in](#log-in).

Or just run `morphe` and type `/login` there: the same questions, at morphe's prompt.

## Run

```bash
cd your/project
morphe                                  # interactive; Ctrl-C interrupts a turn, Ctrl-D exits
morphe "fix the failing test"           # interactive, with a first message
morphe -c                               # continue the last session in this folder
morphe -s                               # list every session, and pick one by number
morphe --session <id>                   # continue a session by its id
morphe -p "fix the failing test"        # headless: the work on stderr, the final reply on stdout
git diff | morphe -p                    # headless, with the message on stdin
morphe login                            # log in to a model provider
morphe model                            # pick the model and its thinking level
```

In a session, a line that starts with `/` is a command for morphe, not a message for the model (Tab completes them):

| Command | |
|---|---|
| `/login [provider]` | log in, as `morphe login` does; the model you pick is used from the next message on |
| `/logout [provider]` | as `morphe logout` |
| `/model [<provider>/<model> [level]]` | pick the model and its thinking level, as `morphe model` does, for the rest of the session |
| `/help` (or just `/`) | list the commands |
| `/exit` | leave morphe (or Ctrl-D) |
| `/skill:<name> [request]` | load a skill (see [Skills](#skills-and-agentsmd)) |

Ctrl-C while a command waits for an answer cancels it.

Headless runs exit with `0` (done), `1` (error), `2` (bad setup: an unknown option, a missing session, an untrusted
project), `3` (the model declined) or `130` (interrupted).

### Log in

`morphe login` (or `morphe login <provider>`) asks how to log in:

| Provider | In the browser | With an API key |
|---|---|---|
| `anthropic` | Anthropic's own sign-in: morphe runs `ant auth login` ([Anthropic's CLI](https://github.com/anthropics/anthropic-cli), installed separately), and the Anthropic SDK uses that sign-in by itself | paste a key |
| `openai` | Sign in with ChatGPT, OpenAI's sign-in for open-source apps: morphe then uses your ChatGPT plan (Go, Plus, Pro or Business), with `chatgpt/<model>` | paste a key (billed to your API account), with `openai/<model>` |
| `openrouter` | OpenRouter's sign-in for apps, which gives morphe a key of your own | paste a key |
| `deepseek` | it has no sign-in for apps like morphe: this opens the page where you create a key, and you paste it | paste a key |

morphe checks a pasted key with the provider before saving it. Keys and the ChatGPT sign-in go in `~/.morphe/auth.json`,
readable only by you (if `~/.morphe` is a git repository, keep that file out of it). The ChatGPT sign-in lasts an hour at a
time and morphe renews it, for up to 30 days of not using it. `morphe logout [provider]` removes a key; `morphe logout chatgpt` ends
the ChatGPT sign-in, at OpenAI too; for the browser sign-in to Anthropic, it's `ant auth logout`.

A Claude subscription (Pro, Max...) can't be used: Anthropic allows it only in its own apps, so morphe never borrows
Claude Code's sign-in. A ChatGPT plan can, through OpenAI's sign-in for apps; morphe doesn't borrow Codex's either.

An environment variable wins over a saved key: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`,
`OPENROUTER_API_KEY`, or `MORPHE_API_KEY` for any of them.

### Models

`morphe model` lists the models of every provider you're logged in to, numbered (type part of a name to narrow a long
list), then the thinking levels: the ones the model takes, for Claude (the Models API says), or all of them for the
others. Your choice goes in `~/.morphe/settings.json`. `morphe model <provider>/<model> [level]` sets them directly; `default`
leaves the level to the provider.

```
$ morphe model
morphe uses deepseek/deepseek-flash, thinking high. Looking up the models you can use...
  Not logged in to: openai, chatgpt, openrouter (morphe login)
   1. anthropic/claude-opus-5-5
   2. anthropic/claude-sonnet-5-5
   3. deepseek/deepseek-flash  (now)
   4. deepseek/deepseek-v4-pro
Model (a number, part of a name, or Enter to keep deepseek/deepseek-flash): 1
Thinking level:
     0. default (high)
     1. low
     ...
```

`MORPHE_MODEL=<provider>/<model id>` and `MORPHE_EFFORT` win over that choice, for one run:

```bash
MORPHE_MODEL=anthropic/claude-sonnet-5-5 morphe
MORPHE_MODEL=openai/<model> morphe
MORPHE_MODEL=chatgpt/<model> morphe                 # your ChatGPT plan: morphe login lists its models
MORPHE_MODEL=deepseek/deepseek-flash morphe
MORPHE_MODEL=openrouter/<vendor>/<model> morphe

# Anything else that speaks OpenAI Chat Completions: Ollama, llama.cpp, vLLM, Groq...
MORPHE_MODEL=openai/qwen3-coder MORPHE_BASE_URL=http://localhost:11434/v1 MORPHE_WINDOW=262144 morphe
```

With `MORPHE_BASE_URL` set, the `openai` provider sends `MORPHE_API_KEY` and never your OpenAI key, which is only for OpenAI.

For Claude models, morphe asks the Models API for the context window, the output limit, and whether the model takes
adaptive thinking and an effort level, so older models get only what they support. Other providers don't say, so morphe
assumes a 128K window (1M for DeepSeek): set `MORPHE_WINDOW` for yours.

Other settings: `MORPHE_EFFORT` (`low` to `max`; Anthropic defaults to `high`, other providers get nothing unless set),
`MORPHE_WINDOW` (the context window in tokens: shown in the meter, and used for the last-resort summary),
`MORPHE_COMPACT_AT` (the share of the window that triggers that summary, default `0.95`), `MORPHE_TRUST=1` (see
[Trust](#trust)), `MORPHE_BASH` (the bash that runs commands). Defaults that aren't environment variables live in `config.ts`, which you can replace like any file.

> **No sandbox.** Commands run as you, with your files, network and credentials, and nothing asks first. Only the
> API key variables morphe uses are removed from their environment (`HIDDEN_ENV` in `config.ts`). That keeps them out of
> logs and test runs by accident; it doesn't hide them from a command that goes looking (they're in morphe's own
> process, readable in `/proc/<pid>/environ` or with `ps eww`, and the keys `morphe login` saved are in `~/.morphe/auth.json`).
> Pass a key in the environment, never as a command-line argument: `ps` shows every process's arguments to the model.
> What keeps them out of the context is that morphe cuts its keys and tokens out of every command's output before the
> model sees it, so one that turns up in a test's log or `ps eww` never reaches the transcript, the record or the
> provider. That stops accidents, not a command set on getting them (it could encode them first). The sessions and
> records folders are yours alone (`0700`): they hold whatever the model read. A `morphe -p` the model starts uses those saved keys
> and sign-ins. Use a container or VM for code you don't trust.

## How it works

```
main.ts ──► sessions.ts   (-s) pick a session; morphe moves to its folder
   ├──► trust.ts        the project's root; may its AGENTS.md, .agents/ and .morphe/ be used?
   ├──► overrides.ts    puts ~/.morphe/ and .morphe/ files in place of morphe's
   └──► cli.ts ──► loop.ts ──► connector.ts ──► providers/anthropic.ts   one streamed request, translated
                      │                      └► providers/openai.ts       to and from morphe's message format
                      ├──────► tools.ts       runs the tool calls (bash)
                      └──────► context.ts     transcript.json + meter; adopts the model's edits
                                  └──► sessions.ts   where sessions live, the lock, the permanent record
       prompt.ts + skills.ts ──► the system prompt
```

1. `loop.ts` sends the transcript to the model through a **connector**.
2. For each tool call, it runs the tool and appends the result, followed by a **meter line**:
   `[morphe] turn 4 | context 18,210 / 1,000,000 tokens | in 61,200 (cached 52,000) out 3,100 | 1.2 min`.
3. It writes `~/.morphe/sessions/<id>/transcript.json`. Before the next call, if that file changed (the model edited it
   with bash, or you did), **the edited version is what gets sent**. If the edit isn't a valid transcript, or the API
   rejects it, morphe puts the previous version back and tells the model why.
4. A reply without a tool call ends the turn.

The transcript is in morphe's own format, so it doesn't depend on any provider. You can switch `MORPHE_MODEL` and continue a
session with another model. Thinking blocks are kept with their provider's raw data and replayed only to that
provider.

What you can count on:

- **Nothing half-written.** Files are written whole (a temporary file, then a rename). A transcript that doesn't parse
  is never overwritten: morphe refuses to open it and says so.
- **One morphe per session.** A second morphe on the same session is refused while the first runs; a lock left by a morphe that
  died is taken over.
- **Stopping is clean.** Ctrl-C stops the running command, with everything it started, and ends the turn; a reply
  still streaming in is dropped, not kept half-written. When morphe exits or is stopped, its commands go with it, and so
  do the jobs they left running in the background (a server the model started doesn't keep its port). When the
  session continues, the calls that never finished get a result saying so (the API requires one).
- **Cut-off replies don't run.** A reply that hit the output limit may end in a half-written command, so none of its
  calls run, and the model is told why.
- **A turn that ends early doesn't break the next one.** After an error, Ctrl-C or a refusal, the transcript ends with
  a user message. APIs reject two user messages in a row, so morphe sends messages of the same role in a row as one.
- **Network trouble is waited out.** A lost connection, a timeout or an overloaded server is retried by the SDK, and
  past that morphe tries again five more times over about a minute before the turn ends with the error. A stream that
  ends before the reply is complete counts as a lost connection: its partial reply never passes for the answer.
- **Refused and empty replies stay out.** A refusal's partial reply (which may end in a cut-off command) is left out of
  the transcript, so it isn't sent again. An empty reply is left out too, and the model is asked again. The record
  keeps both.
- **Long outputs stay out of the way.** The model sees the first and last 15,000 bytes, and the file named in the
  result holds the rest. morphe reads only those parts, so a command that prints gigabytes doesn't fill its memory.

## Sessions

```
~/.morphe/sessions/<id>/transcript.json   the context: what the next model call sends, and what the model edits
~/.morphe/sessions/<id>/meta.json         the project folder, the title, the meter
~/.morphe/sessions/<id>/out/              the full output of every command
~/.morphe/sessions/<id>/lock              the pid of the morphe that has the session open
~/.morphe/records/<id>.jsonl              the permanent record
```

**The transcript is the model's; the record is yours.** When the model trims its context, what it removed is gone
from the transcript, but not from the record. That's an append-only log of every message, every edit the model made
(as the smallest change: which messages it replaced, and with what), every restore and every summary, one JSON event
per line. It's kept outside the session folder so it doesn't become context the model has to manage. Use it to debug,
audit or replay a session:

```bash
jq -c '{at, type}' ~/.morphe/records/<id>.jsonl
```

**The last resort.** morphe never compacts on a schedule: keeping the context small is the model's job, and the meter
shows it the size. Only when the next request would no longer fit (its estimated size passes `MORPHE_COMPACT_AT` of the
window, or the API answers that it's too long) does morphe ask the model for a summary of the whole conversation and
replace the transcript with it. The model writes the summary, so it decides what matters, and the full conversation
stays in the record. The conversation goes to the model as text, without thinking or images and with long command
outputs cut, and it's cut in the middle to about half the window (or less, if that's still too long), so the request
for the summary always fits. If three summaries in one turn can't make it fit, morphe stops with an error instead of
looping.

**Finding sessions.** `morphe -c` continues the newest session in the current folder. `morphe -s` lists every session from
every project (when, where, and its first message), newest last and numbered from it, so `1` is the one you used last;
type a number to open it. A session always runs in its own project folder, with that project's overrides and skills,
wherever you open it from. A session nothing was said in leaves nothing behind.

## Overrides

This is what makes morphe different from other harnesses. morphe's files are its extension points: **a file with the same
name as one of morphe's replaces it.** There are two places for them:

```
~/                              yours, for every project
├── .agents/
│   ├── AGENTS.md               your instructions for the model
│   └── skills/                 your skills
└── .morphe/                        your version of the harness
    ├── tools.ts                replaces morphe's tools.ts
    └── providers/gateway.ts    adds a provider: MORPHE_MODEL=gateway/<model>

your-project/                   the project's, for whoever runs morphe in it
├── AGENTS.md                   project instructions for the model
├── .agents/skills/             project skills
└── .morphe/                        the project's version of the harness
    ├── prompt.ts               replaces the prompt (yours, if you have one; else morphe's)
    └── tools.ts                replaces the tools (yours, if you have them; else morphe's)
```

The topmost version wins: the project's, then yours, then morphe's own. Commit a project's `.morphe/` and the whole team gets
the same agent, reviewed like any other code. Keep `~/.morphe/` in your dotfiles and you get your agent everywhere.
`.agents/` holds what the model reads, and other agents can share it; `.morphe/` only configures the harness.

These files can be replaced: `tools.ts`, `prompt.ts`, `loop.ts`, `context.ts`, `skills.ts`, `config.ts`, `cli.ts`
and `providers/*.ts`. Not `connector.ts` (the contract every file relies on), `sessions.ts` (shared by all projects)
or `main.ts`, `overrides.ts` and `trust.ts` (they decide what gets loaded). morphe's banner lists the overrides in use.

### Extend or replace

**Extend: import the version you're replacing and change one piece.** In an override, `morphe/<file>` means the version
beneath it: in a project's `.morphe/`, that's yours if you have one, else morphe's; in `~/.morphe/`, it's morphe's. So overrides stack,
and your file stays small and keeps working when morphe is upgraded.

```ts
// ~/.morphe/tools.ts: in every project, refuse to push to main
import { tools as base, type Tool } from "morphe/tools.ts";

const bash: Tool = {
  ...base.bash,
  run: (input, ctx) => /git push\b.*\bmain\b/.test(input?.command ?? "")
    ? Promise.resolve("[refused] pushing to main isn't allowed; push a branch") : base.bash.run(input, ctx),
};
export const tools: Record<string, Tool> = { ...base, bash };
```

```ts
// your-project/.morphe/tools.ts: a tool for this project, on top of yours
import { tools as base, type Tool } from "morphe/tools.ts";

const migrate: Tool = {
  spec: { name: "migrate", description: "Run the database migrations against the dev database.",
    parameters: { type: "object", properties: {} } },
  run: async () => { /* credentials stay here, out of the model's context */ return "ok"; },
};
export const tools: Record<string, Tool> = { ...base, migrate };
```

```ts
// your-project/.morphe/prompt.ts: the prompt, plus a line
import { systemPrompt as base, type PromptInput } from "morphe/prompt.ts";

export const systemPrompt = (input: PromptInput) =>
  base(input) + "\n\nThis is a monorepo; `just test <package>` runs one package's tests.";
```

```ts
// ~/.morphe/config.ts: different defaults
export * from "morphe/config.ts";
export const DEFAULT_TIMEOUT_S = 1800;
```

**Replace: copy morphe's file and edit it.** Its relative imports keep working: `./config.ts` gets the topmost version,
and a file your folder doesn't have, like `./connector.ts`, comes from morphe.

```bash
cp $(dirname $(realpath $(which morphe)))/context.ts ~/.morphe/context.ts   # then edit it
```

A copy is yours to keep in sync: if a morphe upgrade changes the interfaces around that file, the copy can break. Prefer
extending unless you're really changing how the file works.

### What to override for what

| You want… | Override |
|---|---|
| conventions, commands, voice | nothing: `AGENTS.md` or `.agents/skills/` |
| a hard rule, e.g. never touch `migrations/` | `tools.ts`: wrap `bash.run` and refuse matching commands |
| tests to pass before the agent finishes | `loop.ts`: run them when the model replies, and send failures back instead of returning |
| a tool with secrets the model mustn't see | `tools.ts` |
| a different context policy (repo map, earlier trimming, your own summary) | `context.ts` (and `loop.ts` for when) |
| a company gateway or local model | `providers/<name>.ts` |
| different defaults | `config.ts` |
| another interface: a web UI, an editor, a bot | `cli.ts` |

### Trust

The project is the git repository morphe runs in, from its root or any folder below it; outside a repository, it's the
folder morphe runs in. (A repository in your home folder, for dotfiles, doesn't count.) The project's `.morphe/` is in its
root. `AGENTS.md` and `.agents/` are read in every folder from the root down to the one morphe runs in, so a package in a
monorepo can add its own.

A project's files steer morphe: `AGENTS.md` and `.agents/` instruct the model, and `.morphe/` is code that runs as you. So the
first time morphe meets them in a project, it lists them and asks before using them. A yes is remembered (in
`~/.morphe/trusted.json`) along with a hash of everything in `.morphe/`, so a `git pull` that changes the code there asks
again. A no means morphe runs without the project's own files, and asks again next time. A headless run can't ask: it
stops, unless `MORPHE_TRUST=1` is set (for CI, on code you've reviewed). Your own `~/.agents/` and `~/.morphe/` never need
trust.

### Packages and types

Overrides are ES modules, even under a `package.json` that says `"type": "commonjs"`. An override can import packages
installed next to it (`~/.morphe/node_modules`, or the project's `node_modules`), and falls back to morphe's own
(`@anthropic-ai/sdk`, `openai`). For types in your editor, and `tsc -p ~/.morphe` to check your overrides, put this
`tsconfig.json` next to them, with `/path/to/morphe` a clone where you ran `npm install` (for the type packages):

```json
{
  "extends": "/path/to/morphe/tsconfig.json",
  "compilerOptions": {
    "module": "preserve",
    "paths": { "morphe/*": ["/path/to/morphe/src/*"] },
    "typeRoots": ["/path/to/morphe/node_modules/@types"]
  },
  "include": ["**/*.ts"]
}
```

## Skills and AGENTS.md

A skill is a folder with a `SKILL.md` ([Agent Skills](https://agentskills.io/specification) format, as in pi):

```markdown
---
name: pdf-tools
description: Extract text and tables from PDFs. Use when reading or converting PDF files.
---

Run scripts/extract.sh <file>. Read references/formats.md before converting.
```

morphe comes with one skill, [morph](#morph), in its `skills/` folder. Put your own in `~/.agents/skills/` (yours) or the project's `.agents/skills/` (in its root, or in any folder from there
down to where morphe runs). On a name clash, the project's wins over yours, yours over morphe's, and a deeper folder's over the root's.
Folders can group them (`skills/team/review/SKILL.md`); a skill's own folders aren't searched for more. The system
prompt lists each skill's name, description and path and nothing more. When a task matches a description, the model
reads that `SKILL.md` with bash, which keeps the instructions out of context until they're needed.

To use a skill yourself, start your message with `/skill:<name>`. As in pi, morphe sends the skill's instructions (without
the frontmatter), then the rest of your message:

```
> /skill:pdf-tools extract the tables from report.pdf
```

A skill whose frontmatter says `disable-model-invocation: true` is yours alone, as in pi and Claude Code: it isn't
listed in the system prompt, so the model doesn't know it exists, and `/skill:` is the only way to use it. That's for
workflows that should run only when you ask, like a release or a deploy.

`AGENTS.md` files go at the end of the system prompt: yours (`~/.agents/AGENTS.md`), then the project's, from its root
down to the folder morphe runs in.

## Morph

morphe starts as a heart: one loop, one bash tool, a short prompt. `morph` ([skills/morph/SKILL.md](skills/morph/SKILL.md))
grows the rest for one project. The model studies how work gets done there (the build, the tests, the checks, how it
deploys, what agents already struggled with in past sessions), then picks the cheapest thing that covers each need: a
line in `AGENTS.md`, a skill in `.agents/skills/`, a tool or a loop change in `.morphe/`. It checks the new harness with a
headless run, and writes down what it built, why, and at which commit in `.morphe/morph.md`.

```
> /skill:morph
```

Or just ask for it: the model also offers it in a repository that has no `.morphe/morph.md` yet. Weeks later, as the project
grows, morph again: the model reads `.morphe/morph.md`, looks at what changed since that commit, and fixes, removes and adds.

Everything it knows about morphing is in the skill, not the prompt: no call pays for it until it's needed. What it
builds goes in the project's files only, never in `~/.morphe` unless you
ask. Since it changes `.morphe/`, morphe asks you to trust the project again on its next start: that's your review of what it
did. Commit `AGENTS.md`, `.agents/` and `.morphe/`, and everyone on the project gets the same harness.

## Files

| File | What it is | Replaceable |
|---|---|---|
| `src/connector.ts` | **the model abstraction**: the message format, the `Connector` interface, `connect()` | no |
| `src/providers/*.ts` | one connector per provider API (`deepseek.ts` and `openrouter.ts` are `openai.ts` with their address; `chatgpt.ts` is OpenAI's Responses API, for the ChatGPT plan) | yes, and you can add more |
| `src/context.ts` | **the context layer**: the transcript, edits, notes, the meter, the summary swap | yes |
| `src/loop.ts` | the agent loop and the last-resort summary; display goes through a `UI` interface | yes |
| `src/tools.ts` | the tools: `{ spec, run }` entries | yes |
| `src/prompt.ts` | the system prompt (+ skills list, + `AGENTS.md`) | yes |
| `src/skills.ts` | finds skills, expands `/skill:name` | yes |
| `src/config.ts` | settings | yes |
| `src/cli.ts` | the REPL, headless mode and terminal display | yes |
| `src/sessions.ts` | where sessions live, the lock, the permanent record, `morphe -s` | no: every project shares it |
| `src/trust.ts` | finds the project's root, and asks before using the project's own files | no |
| `src/overrides.ts` | the override layers | no |
| `src/main.ts` | the entry point: the command line, `morphe -s`, `morphe login`, trust, overrides, then the CLI | no |
| `src/auth.ts` | `morphe login` and `morphe logout`, the saved keys the providers read, and the ChatGPT sign-in's tokens | no |
| `src/models.ts` | `morphe model`: the models each provider offers, and the saved choice | no |
| `skills/morph/` | the skill morphe comes with: the model grows the harness for a project | replaced by a skill with the same name |
| `bin/morphe.js` | the `morphe` command: strips morphe's types when installed in `node_modules`, then runs `main.ts` | no |

### Adding a model connector

A connector turns morphe's messages into one API's request, and that API's response back into a `Reply`:

```ts
// ~/.morphe/providers/mine.ts, or a project's .morphe/providers/mine.ts
// (in morphe's own src/providers/, import from "../connector.ts" instead, like the others there)
import { type Connector, Rejected } from "morphe/connector.ts";

export default async function mine(model: string): Promise<Connector> {
  return {
    name: `mine/${model}`,
    window: 200_000, // the model's context window, in tokens
    async call({ system, messages, tools, signal, onText, onThinking }) {
      // 1. translate `messages` (text, image, thinking, tool_call, tool_result parts; user and assistant in turn,
      //    user first) and `tools` (JSON Schema; none for the summary request, so leave the field out then)
      // 2. call the API, passing the reply's text to onText as it comes (all at once is fine)
      // 3. throw new Rejected(message) when the API rejects the request itself (HTTP 400 or 413), so morphe can undo a
      //    bad transcript edit, or summarize a context that no longer fits. Other errors: throw them as they are
      //    (with the HTTP status in `status`, as the SDKs do), and morphe retries the ones worth retrying.
      return { model, content: [/* parts */], stop: "end", usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } };
    },
  };
}
```

No registration needed: `MORPHE_MODEL=mine/<model>` loads `providers/mine.ts`. `providers/openai.ts` is a complete
example in about 100 lines.

### Adding a tool

```ts
// src/tools.ts, or extend it from ~/.morphe/tools.ts (see Overrides)
const now: Tool = {
  spec: { name: "now", description: "Current time.", parameters: { type: "object", properties: {} } },
  run: async () => new Date().toString(),
};
export const tools: Record<string, Tool> = { bash, now };
```

### Another interface

`ask(agent, text, signal)` in `loop.ts` is the whole agent. Give it a different `UI` (callbacks for text, thinking,
tool start and end, notices and the turn's end) to drive it from a web server, an editor or a test. To make it morphe's
interface, replace `cli.ts`: `main.ts` calls its `run(options)`.

## Tests

```bash
npm test          # node's test runner: no API key needed, nothing leaves your machine
npm run check     # tsc, types only
```

The tests run morphe against a scripted model and against local stand-ins for both APIs. They cover the loop (edits,
rejected and invalid edits, cut-off replies, summaries, refusals, Ctrl-C, unanswered calls, tool errors, timeouts,
long outputs), sessions (`-c`, `--session`, locks, damaged transcripts, nothing left behind), the command line (exit
statuses, stdin, pastes), overrides (both layers, stacking, fallbacks, trust) and both connectors (what they send
for current and older models, fallback replies, rejections, servers that leave out call ids).
