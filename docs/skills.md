# Skills, AGENTS.md and morph

## Skills

A skill is a folder with a `SKILL.md` ([Agent Skills](https://agentskills.io/specification) format, as in pi):

```markdown
---
name: pdf-tools
description: Extract text and tables from PDFs. Use when reading or converting PDF files.
---

Run scripts/extract.sh <file>. Read references/formats.md before converting.
```

morphe comes with one skill, [morph](skills.md#morph), in its `skills/` folder. Put your own in `~/.agents/skills/` (yours) or the project's `.agents/skills/` (in its root, or in any folder from there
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

morphe starts with a simple loop, one bash tool and a 300-word system prompt. `morph` ([skills/morph/SKILL.md](../skills/morph/SKILL.md))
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
