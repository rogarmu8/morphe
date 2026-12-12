<p align="center"><img src="docs/logo.svg" width="112" alt="morphe"></p>

# morphe

**A morphic coding harness.** morphe starts with a simple loop, one tool (`bash`) and a 300-word system prompt, and
every piece can be overridden at runtime. In each project, the model can rewrite its own harness
(the loop, the tools, the prompt) to fit what that project needs.

```bash
npm install -g github:rogarmu8/morphe
cd your/project
mo                      # mo is morphe, shorter
> /skill:morph          # the model shapes morphe to this project
```

## Why morphic

The bitter lesson keeps repeating: general methods that lean on the model beat hand-built cleverness. Coding harnesses
went the other way. They try to be good at every task in every repository, so they ship many tools, long prompts and
fixed workflows, and most of that is complexity a given project never needs: tokens spent, behaviour to work around.

morphe cuts all of it. It starts with a simple loop, one `bash` tool and a 300-word system prompt that only describes
the runtime, and lets the model decide what else this project needs. `/skill:morph` has it study how the project builds, tests and deploys,
then grow the cheapest harness that covers it: a map in `AGENTS.md`, a skill, a check in the loop, a tool. Nothing
more. When the project changes, morph again.

- **Small.** About 1,550 lines of TypeScript, no build step. The model reads morphe's own source to reshape it.
- **Shared like code.** Commit `AGENTS.md`, `.agents/` and `.morphe/`, and the whole team gets the same harness,
  reviewed like any other change.
- **Any model.** Anthropic, OpenAI or your ChatGPT plan, DeepSeek, OpenRouter, or anything that speaks Chat
  Completions, such as Ollama or vLLM.

## Every file is an extension point

A file in `.morphe/` named like one of morphe's **overrides** it: copy it and change anything. Or **extend** it: import
the version beneath and change one piece (`import { tools } from "morphe/tools.ts"`). No plugin API to learn. Put it in
a project's `.morphe/` for that project, or in `~/.morphe/` for all of them.

| File | What it is |
|---|---|
| `tools.ts` | the tools the model can call; just `bash` to start |
| `prompt.ts` | the system prompt, with the skills and `AGENTS.md` files |
| `loop.ts` | the agent loop: call the model, run its tools, repeat |
| `context.ts` | the transcript, which the model can edit to manage its own context |
| `skills.ts` | how skills are found and loaded |
| `config.ts` | the settings and their defaults |
| `cli.ts` | the interface: the REPL and headless runs |
| `providers/*.ts` | model providers; a new file adds one |

Since `.morphe/` is code that runs as you, morphe asks you to trust a project's files again after every change there.
More in [docs/overrides.md](docs/overrides.md).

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
