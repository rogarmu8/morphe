import { settings } from "./models.ts";

// Settings. Each is an environment variable with a default. The model and its thinking level can also be picked with
// `ch model` (saved in ~/.ch/settings.json). To change another default for good, replace this file in ~/.ch/ (or in a
// project's .ch/), as with any of ch's files (see overrides.ts):
//   export * from "ch/config.ts";  export const DEFAULT_TIMEOUT_S = 1800;
export let MODEL = process.env.CH_MODEL ?? settings().model ?? "anthropic/claude-opus-5-5";
export let EFFORT = process.env.CH_EFFORT ?? settings().effort; // low | medium | high | xhigh | max; unset = the connector's default
// Reads the model and thinking level again, after /model or /login changed them in a session (cli.ts).
export function reloadModel() {
  MODEL = process.env.CH_MODEL ?? settings().model ?? "anthropic/claude-opus-5-5";
  EFFORT = process.env.CH_EFFORT ?? settings().effort;
}
export const WINDOW = Number(process.env.CH_WINDOW) || undefined; // the context window in tokens; unset = the connector's
export const COMPACT_AT = Number(process.env.CH_COMPACT_AT) || 0.95; // the share of the window that triggers the summary
export const BASH = process.env.CH_BASH; // the bash that runs commands; unset = bash, or Git Bash on Windows (tools.ts)
export const DEFAULT_TIMEOUT_S = 600; // when a command doesn't set timeout_s
export const MAX_OUTPUT = 30_000; // bytes of a command's output the model sees (the head and the tail)
export const HIDDEN_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "DEEPSEEK_API_KEY", // kept from
  "OPENROUTER_API_KEY", "CH_API_KEY"]; // commands
