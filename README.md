<p align="center"><img src="docs/logo.svg" width="112" alt="morphe"></p>

# morphe

**A morphic coding harness.** morphe ships with only a heart: one loop, one shell, a short prompt. In each project,
the model grows the rest — the skills, tools, checks and prompt that project needs, and nothing it doesn't.

```bash
npm install -g github:rogarmu8/morphe
cd your/project
mo                      # mo is morphe, shorter
> /skill:morph          # the model shapes morphe to this project
```

## Why morphic

Most coding harnesses come finished: the same tools, prompt and workflow in every repository, tuned for none of
them. morphe starts small and becomes the harness each project needs.

- **A heart, not a body.** The core is one loop, one `bash` tool, a prompt that only describes the runtime, and a
  transcript the model can edit to manage its own context. About 1,550 lines of TypeScript, no build step.
- **The model shapes it.** `/skill:morph` has the model study the project (how it builds, tests, verifies and
  deploys) and grow the cheapest harness that covers it: a map in `AGENTS.md`, a skill, a check gate in the loop, a
  tool. It reads morphe's own source to do it.
- **Every file is an extension point.** A file in the project's `.morphe/` named like one of morphe's replaces it,
  or extends it: `import { ask } from "morphe/loop.ts"`. No plugin API to learn.
- **Measured, then reshaped.** A morph aims at fewer model calls and tokens per task, tests the new harness with a
  headless run, and records what it built and why in `.morphe/morph.md`. When the project grows, morph again.
- **Shared like code.** Commit `AGENTS.md`, `.agents/` and `.morphe/`, and the whole team gets the same harness,
  reviewed like any other change.
- **Any model.** Anthropic, OpenAI or your ChatGPT plan, DeepSeek, OpenRouter, or anything that speaks Chat
  Completions, such as Ollama or vLLM.

## What a morph buys

Five different tasks on [commander.js](https://github.com/tj/commander.js), one morph before all of them, the same
model for every harness (deepseek-flash), each run in its own sandbox. Every change passed the project's CI.

| | Model calls | Input tokens | Cost | Time |
|---|---|---|---|---|
| [pi](https://github.com/earendil-works/pi) | 170 | 7.4M | $0.26 | 16 min |
| morphe, as it ships | 239 | 10.6M | $0.30 | 23 min |
| **morphe, morphed** | **128** | **5.1M** | **$0.22** | **12 min** |

The morph itself took 22 calls and $0.04, once. What it built, and the caveats: [docs/benchmarks.md](docs/benchmarks.md).

## What a morph builds

The model picks the cheapest thing that covers each need. On commander.js:

```
AGENTS.md                          a map: which file owns each concept, the hard rules
.agents/skills/commander-api/      where each kind of public change goes, read only for feature work
.morphe/loop.ts                    a gate: when a turn changed files, run the checks and send back only the failures
.morphe/morph.md                   what was built, why, at which commit, and what was left out
```

Since `.morphe/` is code that runs as you, morphe asks you to trust the project's files again after every change
there: that's your review of what the model built.

## Get started

You need Node 22.18 or later. On Windows, install [Git for Windows](https://git-scm.com/downloads/win) first:
commands run in its Git Bash.

```bash
npm install -g github:rogarmu8/morphe
morphe login                        # Anthropic, OpenAI or ChatGPT, OpenRouter or DeepSeek; browser or API key
cd your/project
morphe                              # a session; Ctrl-C interrupts a turn, Ctrl-D exits
morphe -c                           # continue the last session here
morphe -p "fix the failing test"    # headless: one task, the reply on stdout
```

In a session, `/` lists morphe's commands: `/login`, `/model`, `/skill:<name>`, `/exit`.

> **No sandbox.** Commands run as you, with your files, network and credentials. morphe cuts its own keys out of
> every command's output, but use a container or VM for code you don't trust.

## Docs

- [Using morphe](docs/usage.md): install, run, log in, models, settings
- [How it works](docs/how-it-works.md): the loop, the editable transcript, the meter, sessions, what you can count on
- [Overrides](docs/overrides.md): replace or extend any file, for every project or for one, and trust
- [Skills, AGENTS.md and morph](docs/skills.md): know-how the model reads when it needs it
- [Benchmarks](docs/benchmarks.md): what a morph saves, and how that was measured
- [Working on morphe](docs/development.md): the files, adding a provider or a tool, the tests

Inspired by [FreeHand](https://github.com/microsoft/FreeHand) and [pi](https://github.com/earendil-works/pi). MIT.
