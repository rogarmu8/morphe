// `morphe model`: pick the model and its thinking level from numbered lists, of the models of every provider you're logged
// in to. The choice goes in ~/.morphe/settings.json; MORPHE_MODEL and MORPHE_EFFORT still win over it. `morphe login` ends here too.
//   morphe model                          pick from the lists
//   morphe model deepseek/deepseek-flash high   set them directly ("default" for the provider's thinking level)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chatgptSignedIn, chatgptToken, OPENAI, PROVIDERS, prompt, type Prompt, stored } from "./auth.ts";

export const SETTINGS = path.join(os.homedir(), ".morphe", "settings.json");
export const LEVELS = ["low", "medium", "high", "xhigh", "max"];
const DEFAULT_MODEL = "anthropic/claude-opus-5-5";

type Settings = { model?: string; effort?: string };
export function settings(): Settings {
  try { return JSON.parse(fs.readFileSync(SETTINGS, "utf8")); } catch { return {}; }
}
export function saveSettings(change: (s: Settings) => void) {
  const s = settings(), tmp = `${SETTINGS}.tmp`;
  change(s);
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n");
  fs.renameSync(tmp, SETTINGS);
}

// io: as for login (auth.ts).
export async function model(name?: string, level?: string, given?: Prompt) {
  if (name) {
    if (!/^[\w-]+\/\S+$/.test(name)) throw new Error("the model goes as <provider>/<model>, e.g. deepseek/deepseek-flash");
    if (level && level !== "default" && !LEVELS.includes(level)) throw new Error(`the thinking level is one of: default, ${LEVELS.join(", ")}`);
    saveSettings((s) => { s.model = name; s.effort = level && level !== "default" ? level : undefined; });
    (given?.say ?? console.log)(`morphe now uses ${describe(name, settings().effort)}.${overridden()}`);
    return;
  }
  const io = given ?? prompt();
  try { await pick(io); } finally { if (!given) io.close(); }
}

// The numbered lists. `only`: one provider's models (after logging in to it). Enter keeps the current model.
export async function pick(io: Prompt, only?: string) {
  const s = settings(), current = s.model ?? DEFAULT_MODEL;
  io.say(`morphe uses ${describe(current, s.effort)}.${overridden()} Looking up the models you can use...`);
  const out: string[] = [];
  const found = await Promise.all(Object.entries(LISTS).filter(([p]) => !only || p === only).map(async ([p, list]) => {
    try { return await list(); } catch (e: any) { if (e !== OUT) io.say(`  ${p}: ${e.message}`); else out.push(p); return []; }
  }));
  if (out.length && !only) io.say(`  Not logged in to: ${out.join(", ")} (morphe login, or /login in morphe)`);
  const all = found.flat();
  if (!all.length) { io.say("No models to pick from: log in with morphe login (or /login in morphe)."); return; }

  let shown = all, chosen: Choice | undefined;
  while (!chosen) {
    shown.slice(0, 40).forEach((c, i) => io.say(`${String(i + 1).padStart(4)}. ${c.model}${c.model === current ? "  (now)" : ""}`));
    if (shown.length > 40) io.say(`      and ${shown.length - 40} more: type part of a name to narrow the list`);
    const a = await io.ask(`Model (a number, part of a name, or Enter to keep ${current}): `);
    if (!a) return;
    const n = Number(a);
    if (Number.isInteger(n) && n >= 1 && n <= Math.min(shown.length, 40)) chosen = shown[n - 1];
    else {
      const narrowed = all.filter((c) => c.model.toLowerCase().includes(a.toLowerCase()));
      if (narrowed.length) shown = narrowed;
      else io.say(`Nothing matches "${a}".`);
    }
  }

  let effort: string | undefined;
  const levels = chosen.levels ?? LEVELS;
  if (levels.length) {
    const byDefault = chosen.model.startsWith("anthropic/") ? "high" : "the provider's";
    io.say(`Thinking level:\n     0. default (${byDefault})`);
    levels.forEach((l, i) => io.say(`${String(i + 1).padStart(6)}. ${l}`));
    const a = await io.ask("Thinking (a number, or Enter for the default): ");
    effort = a && a !== "0" ? levels[Number(a) - 1] : undefined;
    if (a && a !== "0" && !effort) throw new Error("pick a number from the list");
  }
  saveSettings((s) => { s.model = chosen.model; s.effort = effort; });
  io.say(`morphe now uses ${describe(chosen.model, effort)}.${overridden()}`);
}

const describe = (m: string, effort?: string) => `${m}${effort ? `, thinking ${effort}` : ""}`;
const overridden = () => [process.env.MORPHE_MODEL && " MORPHE_MODEL is set here, and wins.", process.env.MORPHE_EFFORT &&
  " MORPHE_EFFORT is set here, and wins."].filter(Boolean).join("");

// ---- what each provider offers ---------------------------------------------------------------------------------
// levels: the thinking levels the model takes ([] for none); left out when the provider doesn't say, and then
// every level is offered.
type Choice = { model: string; levels?: string[] };
const OUT = new Error("not logged in"), notLoggedIn = () => OUT;
const key = (provider: string, env: string) => process.env[env] ?? stored(provider);

const LISTS: Record<string, () => Promise<Choice[]>> = {
  async anthropic() {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const env = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
    const client = new Anthropic({ apiKey: env ? undefined : stored("anthropic"), maxRetries: 0, timeout: 15_000 });
    const out: Choice[] = [];
    try {
      for await (const m of client.models.list()) {
        const e: any = (m as any).capabilities?.effort;
        out.push({ model: `anthropic/${m.id}`, levels: !e ? undefined : !e.supported ? [] : LEVELS.filter((l) => e[l]?.supported) });
      }
    } catch (e: any) {
      throw e.status ? new Error(`couldn't list the models (${e.status})`) : notLoggedIn();
    }
    return out;
  },
  async openai() {
    const apiKey = key("openai", "OPENAI_API_KEY");
    if (!apiKey) throw notLoggedIn();
    // Only the models that chat: not images, audio, embeddings...
    return (await openaiModels("https://api.openai.com/v1", apiKey))
      .filter((id) => /^(gpt-|o\d|codex|chatgpt-)/.test(id) && !/audio|realtime|tts|transcribe|image|search|embedding|moderation|instruct/.test(id))
      .map((id) => ({ model: `openai/${id}` }));
  },
  async chatgpt() {
    if (!chatgptSignedIn()) throw OUT;
    const res = await fetch(`${OPENAI.api}/models`, { headers: { authorization: `Bearer ${await chatgptToken()}` } });
    if (!res.ok) throw new Error(`couldn't list the models (${res.status})`);
    const body: any = await res.json();
    return (body.models ?? []).filter((m: any) => m.slug && (!m.visibility || m.visibility === "list"))
      .map((m: any) => ({ model: `chatgpt/${m.slug}` }));
  },
  async deepseek() {
    const apiKey = key("deepseek", "DEEPSEEK_API_KEY");
    if (!apiKey) throw notLoggedIn();
    return (await openaiModels(PROVIDERS.deepseek.baseURL!, apiKey)).map((id) => ({ model: `deepseek/${id}` }));
  },
  async openrouter() {
    if (!key("openrouter", "OPENROUTER_API_KEY")) throw notLoggedIn();
    const res = await fetch(`${PROVIDERS.openrouter.baseURL}/models`);
    if (!res.ok) throw new Error(`couldn't list the models (${res.status})`);
    const body: any = await res.json();
    // Only the ones that take tools: morphe's work is all tool calls.
    return (body.data ?? []).filter((m: any) => m.supported_parameters?.includes("tools")).map((m: any) => ({
      model: `openrouter/${m.id}`, levels: m.supported_parameters.includes("reasoning") ? undefined : [],
    }));
  },
};

async function openaiModels(baseURL: string, apiKey: string): Promise<string[]> {
  const { default: OpenAI } = await import("openai");
  const ids: string[] = [];
  try {
    for await (const m of new OpenAI({ apiKey, baseURL, maxRetries: 0, timeout: 15_000 }).models.list()) ids.push(m.id);
  } catch (e: any) {
    throw new Error(`couldn't list the models (${e.status ?? e.message})`);
  }
  return ids.sort();
}
