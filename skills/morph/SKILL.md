---
name: morph
description: Reshape ch itself into the best harness for this project (skills, tools, prompt, loop) so you can code, test, verify, validate and deploy here. Use when the user asks to morph, when you start working in a repo that has no .ch/morph.md (offer it first), or to morph again once the project has changed since the last morph.
---

# Morph

ch starts as a heart and nothing else: one loop, one bash tool, a short prompt. Every other part of it is a file you
can extend or replace, for this project only. Morphing means studying the project and growing exactly the harness it
needs, so that you (and every later session here) can do a developer's whole job in this project: code, test, verify,
validate, deploy, debug, as quickly and reliably as possible.

The goal is the **best harness for this project, and the smallest one that does it.** Everything you add costs
something: a line in the system prompt or a tool spec is sent on every model call of every session, and every file is
something to keep working. Add a thing only when it saves more than it costs. Remove what no longer pays.

This skill is the only place the knowledge of morphing lives. ch's prompt only lists it, so it costs nothing until it's
needed.

## 0. Morph, or morph again

Read `.ch/morph.md` in the project's root. If it's there, this is a re-morph: it says when the last morph happened, at
which commit, and what was built and why. Look at what changed since (`git log --stat <commit>..HEAD`, new folders,
new dependencies, changed CI), check that what was built still works and is still used, then go on from step 1 with
what changed. A re-morph removes and fixes as much as it adds.

If the user didn't ask for a morph, ask before starting: it writes files into their repository.

## 1. Study the project

Find out how a developer actually works here. Read rather than guess, and run things to confirm them.

- **What it is**: languages, frameworks, the layout (monorepo? packages, apps, services), entry points, generated or
  vendored code that must not be edited by hand.
- **Build, run, test**: the real commands (package.json scripts, Makefile, justfile, Taskfile, CI workflows). Run them.
  Find the fastest way to check one change: one test file, one package, a watch mode, a type check alone.
- **Verify and validate**: type checker, linters, formatters, pre-commit hooks, schema or migration checks, how to run
  the app and see that a change works (a dev server, a CLI, screenshots: an image part in the transcript lets you look).
- **Deploy and release**: how code ships (CI/CD, scripts, environments, versioning), and what must never be done
  without the user (production, publishing, migrations on shared databases).
- **Conventions**: style, commit messages, branch and PR rules, testing patterns, code review expectations.
- **What already exists for agents**: `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`, `.github/copilot-instructions.md`,
  `CONTRIBUTING.md`, `.agents/skills/`, an existing `.ch/`. Reuse them rather than repeat them.
- **Past sessions here**: `~/.ch/sessions/*/meta.json` whose `cwd` is in this project; their records are
  `~/.ch/records/<id>.jsonl` (one JSON event per line). The commands agents ran again and again, and what failed, show
  where the harness is missing something:
  `jq -r 'select(.type=="message") | .message.content[]? | select(.type=="tool_call") | .input.command' <record>`

## 2. Decide what to grow

For each need, pick the cheapest mechanism that fully covers it:

| Need | Mechanism | Cost |
|---|---|---|
| A fact or rule needed in most tasks (how to run one test, "never edit `gen/`") | a line in `AGENTS.md` | in the prompt on every call: keep it short |
| Know-how for one kind of work (a migration, a release, the e2e suite) | a skill in `.agents/skills/<name>/SKILL.md` | one line in the prompt; read only when needed |
| A sequence of commands, done often | a script in the skill's folder | nothing until run |
| Something only the user should start (deploy, publish) | a skill with `disable-model-invocation: true` | nothing: `/skill:<name>` loads it |
| Secrets the model must not see, a hard rule, an API to call | a tool in `.ch/tools.ts` | its spec on every call |
| Always check before finishing (tests, types, lint pass) | `.ch/loop.ts` | runs every turn: keep it fast |
| A different context policy (repo map, earlier trimming) | `.ch/context.ts`, `.ch/loop.ts` | |
| A better description of this runtime | `.ch/prompt.ts` | on every call |
| Other defaults (timeouts, output size) | `.ch/config.ts` | |
| A gateway or local model | `.ch/providers/<name>.ts` | |

Prefer facts that are checked (a loop that runs the tests) over instructions that are hoped for (a line saying "run
the tests"). Don't write down what the model would find out in one command anyway.

## 3. How ch works

ch's own files are in `../../src` from this skill's folder. **Read the file you're about to override before you write
the override**: its comments describe its contract. If the user has their own version in `~/.ch/` (or the project
already has one in `.ch/`), read that too: it's what your override builds on. The README (`../../README.md`) covers it
all.

- **Layers.** A file in the project's `.ch/` with the same name as one of ch's replaces it; the user's `~/.ch/` sits
  between the two. Replaceable: `tools.ts`, `prompt.ts`, `loop.ts`, `context.ts`, `skills.ts`, `config.ts`, `cli.ts`,
  `providers/*.ts`. Not `connector.ts`, `sessions.ts`, `main.ts`, `overrides.ts`, `trust.ts`.
- **Extend, don't copy.** In an override, `import ... from "ch/<file>"` gets the version beneath it (the user's if
  they have one, else ch's). Change one piece and re-export the rest, so ch's upgrades keep reaching the project:

  ```ts
  // .ch/tools.ts: a tool on top of the existing ones
  import { tools as base, type Tool } from "ch/tools.ts";
  const db: Tool = {
    spec: { name: "db", description: "Run read-only SQL against the dev database.",
      parameters: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] } },
    run: async ({ sql }, { cwd, signal }) => { /* reads its credentials from the environment */ return "rows"; },
  };
  export const tools: Record<string, Tool> = { ...base, db };
  ```

  ```ts
  // .ch/loop.ts: the tests must pass before a turn ends
  import { execSync } from "node:child_process";
  import { ask as base } from "ch/loop.ts";
  export * from "ch/loop.ts";
  export const ask: typeof base = async (agent, input, signal) => {
    let outcome = await base(agent, input, signal);
    for (let i = 0; i < 3 && outcome.status === "done"; i++) {
      try { execSync("npm test --silent", { cwd: agent.ctx.meta.cwd, stdio: "pipe" }); break; }
      catch (e: any) { outcome = await base(agent, `[ch] the tests fail:\n${String(e.stdout).slice(-4000)}`, signal); }
    }
    return outcome;
  };
  ```

  ```ts
  // .ch/prompt.ts: the prompt, plus what this project needs on every call
  import { systemPrompt as base, type PromptInput } from "ch/prompt.ts";
  export const systemPrompt = (input: PromptInput) => base(input) + "\n\n...";
  ```

- **Relative imports** in an override (`./config.ts`) get the topmost version of ch's files; files the `.ch/` folder
  doesn't have come from ch. Packages come from the project's `node_modules`, else ch's.
- **When changes take effect.** Everything (the prompt, skills, `AGENTS.md`, all code) is loaded when ch starts. What
  you build now works from the next session on; in this session, read a new skill yourself.
- **Trust.** Any change in `.ch/` makes ch ask the user again, at its next start, before using the project's files. That
  is the user's review of what you did. A headless run can't ask: it stops, unless `CH_TRUST=1`.

## 4. Rules

- **Change the project's files only**: `AGENTS.md`, `.agents/skills/`, `.ch/`. Never `~/.ch/` or `~/.agents/` unless
  the user asks: those change every project.
- **No secrets in files.** Tools read them from the environment or the user's own config at run time, and keep them out
  of their output.
- **Fast and quiet.** A check in the loop runs on every turn: make it the fastest one that catches real mistakes, and
  return only the useful part of its output.
- **Portable.** The project's `.ch/` is shared with everyone who works on it: no paths from your machine, nothing that
  works on only one OS unless the project itself does.
- **Small.** Prefer one good skill over five thin ones, and deleting a stale line over adding a new one.

## 5. Verify the new harness

A broken override breaks ch for everyone in the project, so check before you finish:

1. Types: `npx tsc --noEmit` won't resolve `ch/...` imports by itself. Write a `tsconfig.json` in `.ch/` as the README
   ("Packages and types") shows, pointing at `../../` from this skill's folder, or skip to step 2.
2. Run the new harness headless, from the project's root, with ch's own entry point:
   `CH_TRUST=1 node <this skill's folder>/../../bin/ch.js -p "<a small task that uses what you built>"`.
   It loads every override, so an import or type error shows up here. It's a real session: keep the task small.
3. Skills: check each `SKILL.md` starts with frontmatter that has a `description`, and that the paths in it exist.

## 6. Record the morph

Write `.ch/morph.md`, for the next morph (and for the user):

```markdown
# Morph
Last morph: <date>, at <commit>

## What was built, and why
- <file>: <what it does>, because <the need it answers>

## Considered and left out
- <idea>: <why not>
```

## 7. Hand over

Tell the user, briefly: what you built and why, what you left out, that ch will ask them to trust the project's files
on its next start (so they can review `.ch/` first), that it takes effect from the next session, and that committing
`AGENTS.md`, `.agents/` and `.ch/` gives everyone on the project the same harness.
