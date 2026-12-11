import { defaultModel } from "./auth.ts";

// Settings. Each is an environment variable with a default; there's no config file. To change a default for good,
// replace this file in ~/.ch/ (or in a project's .ch/), as with any of ch's files (see overrides.ts):
//   export * from "ch/config.ts";  export const DEFAULT_TIMEOUT_S = 1800;
export const MODEL = process.env.CH_MODEL ?? defaultModel() ?? "anthropic/claude-opus-5-5"; // defaultModel: ch login
export const EFFORT = process.env.CH_EFFORT; // low | medium | high | xhigh | max; unset = the connector's default
export const WINDOW = Number(process.env.CH_WINDOW) || undefined; // the context window in tokens; unset = the connector's
export const COMPACT_AT = Number(process.env.CH_COMPACT_AT) || 0.95; // the share of the window that triggers the summary
export const DEFAULT_TIMEOUT_S = 600; // when a command doesn't set timeout_s
export const MAX_OUTPUT = 30_000; // bytes of a command's output the model sees (the head and the tail)
export const HIDDEN_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "DEEPSEEK_API_KEY", // kept from
  "OPENROUTER_API_KEY", "CH_API_KEY"]; // commands
