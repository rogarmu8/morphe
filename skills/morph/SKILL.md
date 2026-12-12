---
name: morph
description: Reshape morphe itself into the best harness for this project (skills, tools, prompt, loop) so you can code, test, verify, validate and deploy here. Use when the user asks to morph, when you start working in a repo that has no .morphe/morph.md (offer it first), or to morph again once the project has changed since the last morph.
---

# Morph

morphe starts with nothing but a simple loop, one bash tool and a 300-word system prompt. Every other part of it is a file you
can extend or replace, for this project only. Morphing means studying the project and growing exactly the harness it
needs, so that you (and every later session here) can do a developer's whole job in this project: code, test, verify,
validate, deploy, debug, as quickly and reliably as possible.

The goal is the **best harness for this project, and the smallest one that does it.** It's measured per task:
done right, in as few model calls and as few tokens as possible. Every model call sends the whole context again, so
each round trip saved is worth far more than a few tokens saved. Everything you add costs something too: a line in the
system prompt or a tool spec is sent on every call of every session, and every file is something to keep working. Add
a thing only when it saves more than it costs. Remove what no longer pays.

This skill is the only place the knowledge of morphing lives. morphe's prompt only lists it, so it costs nothing until it's
needed.

## 0. Morph, or morph again

Read `.morphe/morph.md` in the project's root. If it's there, this is a re-morph: it says when the last morph happened, at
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
  `CONTRIBUTING.md`, `.agents/skills/`, an existing `.morphe/`. Reuse them rather than repeat them.
- **Past sessions here**: `~/.morphe/sessions/*/meta.json` whose `cwd` is in this project; their records are
  `~/.morphe/records/<id>.jsonl` (one JSON event per line). The commands agents ran again and again, and what failed, show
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
| Secrets the model must not see, a hard rule, an API to call | a tool in `.morphe/tools.ts` | its spec on every call |
| Always check before finishing (tests, types, lint pass) | `.morphe/loop.ts` | runs every turn: keep it fast |
| A different context policy (repo map, earlier trimming) | `.morphe/context.ts`, `.morphe/loop.ts` | |
| A better description of this runtime | `.morphe/prompt.ts` | on every call |
| Other defaults (timeouts, output size) | `.morphe/config.ts` | |
| A gateway or local model | `.morphe/providers/<name>.ts` | |

Prefer facts that are checked (a loop that runs the tests) over instructions that are hoped for (a line saying "run
the tests"). Don't write down what the model would find out in one command anyway.

### Make every task cheap

Most of a task's calls go to finding things and to checking, so that's where the harness saves the most:

- **A map, so finding code takes one call.** In `AGENTS.md`: which file or folder owns each concept, and the names of
  the key functions to grep for (not line numbers: they go stale). For each kind of change the project often gets
  (a new option, endpoint, command, migration), list every place it has to touch: code, tests, types, docs, examples,
  translations. That list is what turns twenty reads into one, and what keeps a change from missing a place.
- **How to work in few calls**, as a short numbered workflow at the top of `AGENTS.md`, with the project's real file
  names and commands in it, so it can be followed without thinking. This one took a feature from about 55 calls to
  about 25:

  ```markdown
  ## How to work here: few calls

  Every tool call sends the whole conversation again, so the number of calls is the cost. A change here takes about
  eight:

  1. **Read, in one or two calls.** Use the map below to decide every file the change needs, then read them all at
     once and whole (`cat <the files>`; for a file too big to read whole, `grep -n` the functions with `-A40`).
     Several reads can also go as parallel tool calls in one reply. Don't explore further: the map and the checklist
     are complete. Everything you need is in these files: no network, no git history, nothing outside this repository.
  2. **Edit, in one call.** One script that makes every edit in every file: code, types, tests, docs, examples.
  3. **Test, in one call.** `<the targeted test command>`. Fix and repeat only if it fails.
  4. **Stop.** When you reply, the harness runs `<the checks>` itself and sends back any failure. Don't run them
     yourself: they would run twice.
  ```

  Without the "no network, no git history" line, models go looking upstream for the answer (fetching the project's
  source from GitHub, searching its issues), which costs calls and finds nothing the repository doesn't have.
- **Say it, don't block it, when the point is fewer calls.** A `tools.ts` guard that refuses commands (reaching outside
  the repository, say) made tasks cost more, not less: every refusal is a call, a model set on looking will try
  another way, and a pattern that recognizes paths also catches innocent commands. Block for safety; for efficiency,
  write the workflow.
- **The checks done for the model.** A `loop.ts` gate that runs the project's checks when the model finishes, and
  sends back only the failures, means the model needn't spend calls on them: say so in `AGENTS.md` ("the harness runs
  `<checks>` when you finish; run only the targeted test while working"), or it will run them itself and they'll run
  twice. Run the formatter's fix before the check, so formatting never costs a call.
- **Short outputs.** A check that prints thousands of lines of passing tests fills the context: run it quietly and keep
  only the failures, or its tail.

## 3. How morphe works

morphe's own files are in `../../src` from this skill's folder. **Read the file you're about to override before you write
the override**: its comments describe its contract. If the user has their own version in `~/.morphe/` (or the project
already has one in `.morphe/`), read that too: it's what your override builds on. The docs (`../../docs/`, overrides.md above all) cover it
all.

- **Layers.** A file in the project's `.morphe/` with the same name as one of morphe's replaces it; the user's `~/.morphe/` sits
  between the two. Replaceable: `tools.ts`, `prompt.ts`, `loop.ts`, `context.ts`, `skills.ts`, `config.ts`, `cli.ts`,
  `providers/*.ts`. Not `connector.ts`, `sessions.ts`, `main.ts`, `overrides.ts`, `trust.ts`.
- **Extend, don't copy.** In an override, `import ... from "morphe/<file>"` gets the version beneath it (the user's if
  they have one, else morphe's). Change one piece and re-export the rest, so morphe's upgrades keep reaching the project:

  ```ts
  // .morphe/tools.ts: a tool on top of the existing ones
  import { tools as base, type Tool } from "morphe/tools.ts";
  const db: Tool = {
    spec: { name: "db", description: "Run read-only SQL against the dev database.",
      parameters: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] } },
    run: async ({ sql }, { cwd, signal }) => { /* reads its credentials from the environment */ return "rows"; },
  };
  export const tools: Record<string, Tool> = { ...base, db };
  ```

  ```ts
  // .morphe/loop.ts: the checks must pass before a turn ends (only when the turn changed files)
  import { execSync } from "node:child_process";
  import { ask as base } from "morphe/loop.ts";
  export * from "morphe/loop.ts";
  const sh = (cmd: string, cwd: string) => execSync(cmd, { cwd, encoding: "utf8", stdio: "pipe" });
  export const ask: typeof base = async (agent, input, signal) => {
    const cwd = agent.ctx.meta.cwd;
    let outcome = await base(agent, input, signal);
    for (let i = 0; i < 3 && outcome.status === "done" && sh("git status --porcelain", cwd).trim(); i++) {
      agent.ui.notice("running the checks");
      try { sh("npm run fix --silent; npm test --silent", cwd); agent.ui.notice("the checks pass"); break; }
      catch (e: any) {
        agent.ui.notice("the checks fail: sending the failures back");
        outcome = await base(agent, `[morphe] the checks fail:\n${String(e.stdout).slice(-4000)}`, signal);
      }
    }
    return outcome;
  };
  ```

  Always tell the user what the harness does on its own: a gate that runs silently looks like nothing happened.

  ```ts
  // .morphe/prompt.ts: the prompt, plus what this project needs on every call
  import { systemPrompt as base, type PromptInput } from "morphe/prompt.ts";
  export const systemPrompt = (input: PromptInput) => base(input) + "\n\n...";
  ```

- **Relative imports** in an override (`./config.ts`) get the topmost version of morphe's files; files the `.morphe/` folder
  doesn't have come from morphe. Packages come from the project's `node_modules`, else morphe's.
- **When changes take effect.** Everything (the prompt, skills, `AGENTS.md`, all code) is loaded when morphe starts. What
  you build now works from the next session on; in this session, read a new skill yourself.
- **Trust.** Any change in `.morphe/` makes morphe ask the user again, at its next start, before using the project's files. That
  is the user's review of what you did. A headless run can't ask: it stops, unless `MORPHE_TRUST=1`.

## 4. Rules

- **Change the project's files only**: `AGENTS.md`, `.agents/skills/`, `.morphe/`. Never `~/.morphe/` or `~/.agents/` unless
  the user asks: those change every project.
- **No secrets in files.** Tools read them from the environment or the user's own config at run time, and keep them out
  of their output.
- **Fast and quiet.** A check in the loop runs on every turn: make it the fastest one that catches real mistakes, and
  return only the useful part of its output.
- **Portable.** The project's `.morphe/` is shared with everyone who works on it: no paths from your machine, nothing that
  works on only one OS unless the project itself does.
- **Small.** Prefer one good skill over five thin ones, and deleting a stale line over adding a new one.
- **Keep the harness out of the project's own tooling.** If the project's linter, formatter or type check picks up
  `.morphe/` (`eslint .`, `prettier --check .`, a `**/*.ts` glob), add `.morphe/` to that tool's ignore list (one plain line)
  rather than wiring the overrides into the project's config. Never write type declarations for morphe's modules: they go
  stale when morphe changes. Files the project's tools do check (`AGENTS.md`, `.agents/`) must pass them, e.g. its
  formatter.

## 5. Verify the new harness

A broken override breaks morphe for everyone in the project, so check before you finish:

1. Run the new harness headless, from the project's root, with morphe's own entry point:
   `MORPHE_TRUST=1 node <this skill's folder>/../../bin/morphe.js -p "<a small task that uses what you built>"`.
   It loads every override, so an import or type error shows up here. It's a real session: keep the task small.
2. Check that it pays. The last line on stderr is the meter: model calls (`turn`) and tokens (`in`). Ask a question
   that needs the map (how is X implemented, and which files would adding Y touch?) twice: once in a fresh
   `git worktree add <dir> HEAD` (it has none of your new files, so it's morphe as it was), and once in the project with
   them. Compare the two meters, then remove the worktree. If what you built doesn't cut the calls, change it.
3. Run the project's own checks (lint, format, types, tests): the files you added must not break them.
4. Skills: check each `SKILL.md` starts with frontmatter that has a `description`, and that the paths in it exist.

## 6. Record the morph

Write `.morphe/morph.md`, for the next morph (and for the user):

```markdown
# Morph
Last morph: <date>, at <commit>

## What was built, and why
- <file>: <what it does>, because <the need it answers>

## Considered and left out
- <idea>: <why not>
```

## 7. Hand over

Tell the user, briefly: what you built and why, what you left out, that morphe will ask them to trust the project's files
on its next start (so they can review `.morphe/` first), that it takes effect from the next session, and that committing
`AGENTS.md`, `.agents/` and `.morphe/` gives everyone on the project the same harness.
