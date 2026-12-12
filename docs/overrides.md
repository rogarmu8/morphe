# Overrides

morphe's files are its extension points: **a file with the same
name as one of morphe's replaces it.** There are two places for them:

```
~/                              yours, for every project
├── .agents/
│   ├── AGENTS.md               your instructions for the model
│   └── skills/                 your skills
└── .morphe/                    your version of the harness
    ├── tools.ts                replaces morphe's tools.ts
    └── providers/gateway.ts    adds a provider: MORPHE_MODEL=gateway/<model>

your-project/                   the project's, for whoever runs morphe in it
├── AGENTS.md                   project instructions for the model
├── .agents/skills/             project skills
└── .morphe/                    the project's version of the harness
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
