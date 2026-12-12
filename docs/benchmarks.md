# Benchmarks

Does a morph pay for itself? These runs compare morphe after one morph with morphe as it ships and with
[pi](https://github.com/earendil-works/pi), a minimal harness, on the same model.

## Method

- **Project:** [commander.js](https://github.com/tj/commander.js) at `1000d99` (15.1.0), a library with a full CI
  (`npm run test-all`: tests, types, lint, format).
- **Model:** `deepseek/deepseek-flash`, thinking `high`, for every harness.
- **Isolation:** every run starts from a fresh copy of the repository, inside a bwrap sandbox that sees only that copy,
  morphe's source, the system, and an empty home holding only the API key. No run can see another's work or an
  earlier session.
- **The morph** ran once, before any task, and never saw the tasks.
- **Checked twice:** each finished change had to pass the project's CI, and a separate script exercised the feature
  the way the task described it. The question's answer was graded for the steps and settings it had to name.
- **Cost** at DeepSeek's prices: $0.30 per million input tokens, $0.006 cached, $1.20 per million output.

## Five different tasks, one morph

| Task | pi | morphe | morphe, morphed |
|---|---|---|---|
| `.addExample()`: an Examples section in the help | 47 calls · 2.35M · $0.062 | 60 · 3.41M · $0.080 | **32 · 1.61M · $0.061** |
| "Did you mean …?" for a value outside the choices | 30 · 0.96M · $0.037 | 46 · 1.34M · $0.038 | **28 · 0.98M · $0.037** |
| Variadic options from an environment variable | 42 · 1.87M · $0.055 | 68 · 3.07M · $0.066 | **17 · 0.40M · $0.028** |
| `Option.alias()`: extra long flags | **36 · 1.66M · $0.063** | 43 · 2.24M · $0.070 | 40 · 1.89M · $0.069 |
| A question: how does an unknown `--foo` become an error? | 15 · 0.53M · $0.042 | 22 · 0.54M · $0.043 | **11 · 0.17M · $0.020** |
| **Total** | 170 · 7.37M · $0.259 · 16 min | 239 · 10.6M · $0.297 · 23 min | **128 · 5.05M · $0.215 · 12 min** |

Each cell: model calls, input tokens, cost. The morph itself took 22 calls, 0.84M tokens, $0.044 and about 7 minutes.

Against pi, the morphed harness used 25% fewer calls and 31% fewer input tokens, cost 17% less and finished 23% sooner.
With the morph's own cost counted, it breaks even with pi on cost after these five tasks, and pulls ahead from there.

## What the morph built

```
AGENTS.md                          a map: which file owns each concept, the parsing pipeline, the hard rules
.agents/skills/commander-api/      where each kind of public change goes; read for feature work only
.morphe/loop.ts                    a gate: when a turn changed files, run the fixer, tests, types, lint and format,
                                   and send only the failures back
.morphe/morph.md                   what was built, why, at which commit, and what was left out
```

It left out a custom tool, a prompt override and a release skill, and said why in `morph.md`: each would have cost
something on every call without saving more.

## Lessons the morph skill now carries

- **A map beats exploration.** Most of the calls a plain harness spends go to finding which files a change touches.
- **Say it, don't block it.** A guard that refused commands reaching outside the repository made runs longer: the
  model kept trying other ways. Blocking is for safety; for efficiency, write the workflow down.
- **Do the checks for the model.** A gate that runs the checks and returns only the failures replaces several calls
  per task.
- **Keep the harness out of the project's tooling,** with one-line ignore entries, so the project's own checks don't
  start failing on the harness's files.

## Caveats

- One project and one model. A small, well-tested library is where a map helps most clearly; an application with
  services, a database and deploys is untested.
- One run per cell. Repeated runs of the same setup varied by about ±25%; the pattern held on four of the five tasks.
- The gate checks what the project's checks check. On one task, both morphe runs finished without adding tests.
- On a stronger model (Claude Opus through Claude Code), the same kind of feature took about 11 calls. How much a morph
  adds on top of a strong model hasn't been measured.
