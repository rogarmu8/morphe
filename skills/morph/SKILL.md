---
name: morph
description: Reshape morphe itself into the best harness for this project (skills, tools, prompt, loop) so you can code, test, verify, validate and deploy here. Use when the user asks to morph, when you start working in a repo that has no .morphe/morph.md (offer it first), or to morph again once the project has changed since the last morph.
---

# Morph

morphe starts with nothing but a simple loop, one bash tool and a 300-word system prompt. Every other part of it is a file
you can extend or replace, for this project only. Morphing means studying the project and growing exactly the harness it
needs, so that every later session here can do a developer's whole job (code, test, verify, debug, deploy) quickly and
reliably.

The goal is the **best harness for this project, and the smallest one that does it**, measured per task: done right, in as
few model calls and tokens as possible. Every call resends the whole context, so a round trip saved is worth far more than a
few tokens. Everything you add costs too: a prompt line or a tool spec is paid on every call of every session, and every
file is something to keep working.

## Principles

Apply these to every decision below.

- **Write for the agent that comes next.** It sees only the files it opens, copies the nearest example, and takes the
  shortest path that looks right. Shape the project so that path is the right one.
- **Structure over instructions.** Prefer, in order: make the mistake impossible (a tool, a script, a gate in the loop); a
  check whose failure names the fix; a line of instructions. Nothing fails when an agent skips a sentence, so write one
  only for a judgment call.
- **Build the lever.** A sequence agents repeat by hand on most tasks becomes a script or a check the harness runs. Save
  the model for judgment.
- **Subtract before you add.** Remove stale, duplicated or unused guidance first, the project's own included. Build for
  how work here actually happens, not for imagined cases. A small morph, or none, is a good result.
- **Evidence, not anecdote.** Add for a need you've seen: in the project's history, its past sessions, or a trial run.
  Don't add for one you imagine.
- **Don't plant examples.** Whatever you write gets copied. Build from this project's own files, names and commands, never
  from generic templates.
- **Prove it works, and explain the number.** Run the new harness, compare it against morphe without it, and know what the
  difference comes from before you claim it.

## 0. Morph, or morph again

Read `.morphe/morph.md` in the project's root. If it's there, this is a re-morph: it says when and at which commit the last
morph happened, and what was built and why. Look at what changed since (`git log --stat <commit>..HEAD`, new folders, new
dependencies, changed CI), check that what was built still works and is still used, then go on from step 1 with what
changed. A re-morph removes and fixes as much as it adds.

## 1. Study the project

Find out how a developer actually works here. Read rather than guess, and run things to confirm them.

- **What it is**: languages, frameworks, layout, entry points, generated or vendored code that must not be edited by hand.
- **Build, run, test**: the real commands (package scripts, task runners, CI). Run them, time them, and find the fastest
  way to check one change.
- **Verify**: type checks, linters, formatters, hooks, and how to see that a change works in the running thing.
- **Ship**: how code is released, and what must never happen without the user (production, publishing, shared data).
- **Conventions**: style, commits, branches, review, how tests are written.
- **What already exists for agents**: `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`, `.github/copilot-instructions.md`,
  `CONTRIBUTING.md`, `.agents/skills/`, an existing `.morphe/`. Build on them rather than repeat them.
- **Past sessions here**: `~/.morphe/sessions/*/meta.json` whose `cwd` is in this project; their records are
  `~/.morphe/records/<id>.jsonl` (one JSON event per line). The commands agents ran again and again, and what failed, show
  where the harness falls short:
  `jq -r 'select(.type=="message") | .message.content[]? | select(.type=="tool_call") | .input.command' <record>`

## 2. Decide what to grow

For each need, pick the cheapest mechanism that fully covers it:

| Need | Mechanism | Cost |
|---|---|---|
| A fact or rule needed in most tasks | a line in `AGENTS.md` | in the prompt on every call |
| Know-how for one kind of work | a skill in `.agents/skills/<name>/SKILL.md` | one line in the prompt; read only when needed |
| A sequence of commands, done often | a script in that skill's folder | nothing until run |
| Secrets the model must not see, a hard rule, an API to call | a tool in `.morphe/tools.ts` | its spec on every call |
| A check before every turn ends | `.morphe/loop.ts` | runs every turn |
| A different context policy | `.morphe/context.ts`, `.morphe/loop.ts` | |
| A better description of this runtime | `.morphe/prompt.ts` | on every call |
| Other defaults (timeouts, output size) | `.morphe/config.ts` | |
| A gateway or local model | `.morphe/providers/<name>.ts` | |

Most of a task's calls go to finding things and to checking them, so that's where the harness saves the most:

- **Finding.** A map: which file or folder owns each concept, the names to search for, and, for each kind of change the
  project often gets, every place it touches. This turns exploring into one read, and keeps a change from missing a place.
- **Working.** The project's shortest path through a change, in its own commands: what to read, which targeted check to run,
  when to stop. Say what not to do when agents do it anyway (searching outside the repository, rerunning what the harness
  runs).
- **Checking.** Checks that take seconds run in the loop, so the model never spends a call on them; say so in `AGENTS.md`,
  or they run twice. Slow ones (full builds, end-to-end suites) stay out and are named for when they're needed. Fix
  formatting before checking it, and send back only the failures.
- **Guarding.** Block only what can't be undone or reaches what others use (production, shared data, publishing,
  force-pushes), and say what to do instead. Each refusal costs a call, and a model set on a goal tries another way, so
  steer everything else with the workflow.

## 3. How morphe works

morphe's own files are in `../../src` from this skill's folder. **Read the file you're about to override before you write
the override**: its comments describe its contract. If the user has a version in `~/.morphe/`, or the project already has
one in `.morphe/`, read that too: it's what your override builds on.

- **Layers.** A file in the project's `.morphe/` with the same name as one of morphe's replaces it; the user's `~/.morphe/`
  sits between the two. Replaceable: `tools.ts`, `prompt.ts`, `loop.ts`, `context.ts`, `skills.ts`, `config.ts`, `cli.ts`,
  `providers/*.ts`. Not `connector.ts`, `sessions.ts`, `main.ts`, `overrides.ts`, `trust.ts`. `overrides.ts` explains how the
  layers resolve.
- **Extend, don't copy.** In an override, `import ... from "morphe/<file>"` gets the version beneath it. Import the export
  you change, re-export the rest (`export * from "morphe/<file>"`), and change one piece, so morphe's upgrades keep reaching
  the project.
- **Relative imports** in an override (`./config.ts`) get the topmost version of morphe's files; files `.morphe/` doesn't
  have come from morphe. Packages come from the project's `node_modules`, else morphe's.
- **When changes take effect.** Everything is loaded when morphe starts: what you build works from the next session on. In
  this session, read a new skill yourself.
- **Trust.** Any change in `.morphe/` makes morphe ask the user again, at its next start, before using the project's files.
  That is the user's review of what you built. A headless run can't ask: it stops, unless `MORPHE_TRUST=1`.
- **Visibility.** Anything the harness does on its own (a check, a refusal) is announced through `agent.ui`: a gate that
  runs silently looks like nothing happened.

## 4. Rules

- **Change the project's files only**: `AGENTS.md`, `.agents/skills/`, `.morphe/`. Never `~/.morphe/` or `~/.agents/` unless
  the user asks: those change every project.
- **No secrets in files.** Tools read them from the environment or the user's own config at run time, and keep them out of
  their output.
- **Portable.** `.morphe/` is shared with everyone on the project: no paths from your machine, nothing that works on only
  one OS unless the project itself does.
- **Small.** One good skill over five thin ones; deleting a stale line over adding a new one.
- **Keep the harness out of the project's tooling.** If the project's linter, formatter or type check picks up `.morphe/`,
  add it to that tool's ignore list rather than wiring the overrides into its config. Never write type declarations for
  morphe's modules: they go stale. Files the project's tools do check (`AGENTS.md`, `.agents/`) must pass them.

## 5. Verify the new harness

A broken override breaks morphe for everyone in the project, so check before you finish:

1. **It loads.** Run it headless from the project's root with morphe's own entry point:
   `MORPHE_TRUST=1 node <this skill's folder>/../../bin/morphe.js -p "<a small task that uses what you built>"`. An import
   or type error shows up here. It's a real session: keep the task small.
2. **It pays.** The last line on stderr is the meter: model calls (`turn`) and tokens (`in`). Run the same realistic task
   twice: in a fresh `git worktree add <dir> HEAD` (morphe as it was), and in the project with your files. Compare the
   meters, say what caused the difference, then remove the worktree. If it doesn't cut the calls, change it.
3. **It passes the project's checks.** What you added must not break lint, format, types or tests.
4. **Skills are valid.** Each `SKILL.md` starts with frontmatter that has a `description`, and every path in it exists.

## 6. Record the morph

Write `.morphe/morph.md`, for the next morph and for the user: the date and commit; each file built, what it does and the
need it answers; and the ideas considered and left out, with why.

## 7. Hand over

Tell the user, briefly: what you built and why, what you left out, what you measured, that morphe will ask them to trust
the project's files on its next start (so they can review `.morphe/` first), that it takes effect from the next session,
and that committing `AGENTS.md`, `.agents/` and `.morphe/` gives everyone on the project the same harness.
