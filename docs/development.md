# Working on morphe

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
