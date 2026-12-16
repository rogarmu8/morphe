# morphe

morphe is a small TypeScript coding harness: one loop, one tool (`bash`), a short system prompt, and every piece
replaceable at runtime. Node (≥ 22.18) runs the `.ts` directly — no build step. The source is ~2,000 lines: read files
whole rather than grepping for one symbol.

## How to work here: few calls

1. **Read, in one or two calls.** Use the map below to decide every file the change touches, then `cat` them all at
   once. Everything you need is in this repository: no network, no git history, nothing upstream.
2. **Edit, in one call.** One script that makes every edit in every file: code, tests, and `main.ts`'s `USAGE` or the
   README when the change is user-visible.
3. **Test, in one call.** The targeted file: `node --no-warnings --test test/<file>.test.ts`; the whole suite is
   `npm test` (~8 s). Fix and repeat only on failure.
4. **Stop.** When you reply, the harness runs `npm run check` (tsc, ~1 s) itself and sends back any failure. Don't run
   it yourself: it would run twice.

## Map

The replaceable files are `cli.ts`, `config.ts`, `context.ts`, `loop.ts`, `prompt.ts`, `skills.ts`, `tools.ts`,
`providers/*.ts`. Everything else is fixed, and holds the shared contracts:

- `src/connector.ts` — the message format and the `Connector` interface. `Part` is `text | image | thinking |
  tool_call | tool_result`; `Message` is `{ role, content: Part[] }`. `invalid()` validates a transcript; `connect()`
  loads `providers/<name>.ts` from a `name/model` spec; `Rejected` marks a request the API refused. A message-format
  change touches every provider plus the loop and context.
- `src/loop.ts` — the agent loop (`ask`): call the model, run its tools, repeat; the summary last resort; secret
  redaction. The `UI`/`Agent` types.
- `src/context.ts` — the transcript (one JSON file the model edits) and the meter.
- `src/tools.ts` — the `bash` tool (process groups, timeouts, output head/tail, secret hiding).
- `src/cli.ts` — the REPL and headless UI; the `/` commands; `Options`.
- `src/main.ts` — the entry point: argument parsing (the `USAGE` text lists the env vars), session, trust, override
  install. `src/overrides.ts` — the layered resolve hook; `REPLACEABLE` names the replaceable files. `src/trust.ts` —
  the project root, the trust prompt, `codeHash`. `src/sessions.ts` — session files, the record, the lock.
- `src/config.ts` — the settings and defaults (`MODEL`, `EFFORT`, `WINDOW`, `COMPACT_AT`, `BASH`, `DEFAULT_TIMEOUT_S`,
  `MAX_OUTPUT`, `HIDDEN_ENV`) and `reloadModel()`.
- `src/prompt.ts` — the system prompt. `src/skills.ts` — skill discovery and `/skill:` expansion.
- `src/models.ts` — `morphe model`: the numbered picker over each logged-in provider's models (`LISTS`), or set them
  directly. `src/auth.ts` — logins (API keys; browser sign-ins for Anthropic via `ant`, ChatGPT and OpenRouter by
  OAuth), `PROVIDERS`, the secrets store, the ChatGPT token refresh.
- `src/providers/*.ts` — one connector each: `anthropic` (with server-side fallback models), `openai` (also the base for
  OpenAI-compatible servers), `chatgpt` (your ChatGPT plan, the Responses API), `deepseek`, `openrouter`.
- `skills/morph/SKILL.md` — the bundled morph skill. `test/*.test.ts` — the tests; `test/helpers.ts` and
  `test/fake-provider.ts` are the test harness (scripted model, throwaway HOME). `bin/morphe.js` — the CLI shim.

## Checklist: every place a change touches

- **A new provider** (`src/providers/<name>.ts`, default export `(model) => Connector`; loaded by name from
  `MORPHE_MODEL=name/model`): also `src/auth.ts` `PROVIDERS` if it has a login, `src/models.ts` `LISTS` so the picker
  offers its models, a test in `test/providers.test.ts`, and a word in the README's model list.
- **A setting**: `src/config.ts` (export + default) and the env list at the end of `USAGE` in `src/main.ts`.
- **A CLI command**: `src/cli.ts` `commands` (+ `help`), and `src/main.ts` `USAGE` for a top-level flag.
- **The message format or the connector contract**: `src/connector.ts` first, then every `src/providers/*.ts`,
  `src/loop.ts`, `src/context.ts`, and the tests that cover it.
- **A bundled skill**: `skills/<name>/SKILL.md` with frontmatter `description`; found automatically.
- **A tool**: `src/tools.ts` (the `tools` record), or a project's own `.morphe/tools.ts`.

## Conventions

- TypeScript: `strict`, `erasableSyntaxOnly` (no enums, namespaces, parameter properties), `verbatimModuleSyntax`
  (type-only imports are `import type`), imports end in `.ts`. `npm run check` is the type check; there is no formatter
  or linter.
- Tests: `node:test`, no API keys — the model is scripted (`test/fake-provider.ts`, model id is the script:
  `fake/echo`, `fake/tools`, `fake/prompt`, `fake/bash:<cmd>`) and morphe runs as a process with a throwaway `HOME`
  (see `test/helpers.ts`). Windows is in CI: keep tests that need POSIX signals or groups behind `posixOnly`.
- Keep the replaceable files' exports stable: projects' overrides import and re-export them, so renaming an export or
  changing a type breaks someone's `.morphe/`.
- No secrets in files; keys come from the environment or `~/.morphe/auth.json`. Never edit `~/.morphe/` or `~/.agents/`
  (they're every project's, not this one's).
- Commit messages: short imperative, the first line a `<thing>: <what and why>` summary.
