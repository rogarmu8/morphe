// Logins. `ch login` asks which provider, then how: in the browser, or with an API key. Keys go in ~/.ch/auth.json,
// readable only by you, and a provider uses its saved key when its environment variable isn't set. In the browser:
// - Anthropic: ch runs Anthropic's own sign-in, `ant auth login`. It saves a sign-in that the Anthropic SDK reads by
//   itself, so ch keeps nothing.
// - OpenRouter: OpenRouter's sign-in for apps, which gives ch a key of your own.
// - The others have no sign-in for apps like ch: the browser opens the page where you create a key, to paste here.
import { spawnSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { Writable } from "node:stream";

export const AUTH = path.join(os.homedir(), ".ch", "auth.json");

// model: the one suggested as the default; baseURL: the API, for the OpenAI-compatible ones.
export const PROVIDERS: Record<string, { name: string; keys: string; model?: string; baseURL?: string }> = {
  anthropic: { name: "Anthropic (Claude)", keys: "https://platform.claude.com/settings/keys", model: "claude-opus-5-5" },
  openai: { name: "OpenAI", keys: "https://platform.openai.com/api-keys" },
  openrouter: { name: "OpenRouter", keys: "https://openrouter.ai/settings/keys", baseURL: "https://openrouter.ai/api/v1" },
  deepseek: { name: "DeepSeek", keys: "https://platform.deepseek.com/api_keys", model: "deepseek-flash",
    baseURL: "https://api.deepseek.com" },
};

type Store = { model?: string; keys: Record<string, string> };
function read(): Store {
  try { return { keys: {}, ...JSON.parse(fs.readFileSync(AUTH, "utf8")) }; } catch { return { keys: {} }; }
}
function save(change: (s: Store) => void) {
  const s = read(), tmp = `${AUTH}.tmp`;
  change(s);
  fs.mkdirSync(path.dirname(AUTH), { recursive: true });
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, AUTH);
}

export const stored = (provider: string): string | undefined => read().keys[provider];
export const defaultModel = (): string | undefined => read().model;

export async function login(name?: string) {
  const io = prompt();
  try {
    const ids = Object.keys(PROVIDERS), saved = read().keys;
    let id = name;
    if (!id) {
      ids.forEach((p, i) => io.say(`  ${i + 1}. ${PROVIDERS[p].name}${saved[p] ? "  (key saved)" : ""}`));
      id = ids[Number(await io.ask("Log in to: ")) - 1];
    }
    const p = PROVIDERS[id ?? ""];
    if (!id || !p) throw new Error(`pick one of: ${ids.join(", ")}`);
    const browser = id === "anthropic" ? "Anthropic's sign-in, with `ant auth login`"
      : id === "openrouter" ? "OpenRouter's sign-in" : "opens the page to create a key, then you paste it here";
    io.say(`  1. In the browser (${browser})\n  2. With an API key`);
    const how = await io.ask("How: ");
    if (how !== "1" && how !== "2") throw new Error("pick 1 or 2");

    if (how === "1" && id === "anthropic") {
      io.close(); // `ant` reads the terminal itself
      const r = spawnSync("ant", ["auth", "login"], { stdio: "inherit" });
      if (r.error) throw new Error("Anthropic's sign-in needs its CLI, `ant`, which isn't installed. Install it " +
        "(macOS: brew install anthropics/tap/ant; with Go: go install github.com/anthropics/anthropic-cli/v2/cmd/ant@latest; " +
        "or a release from https://github.com/anthropics/anthropic-cli/releases), then run ch login again.");
      if (r.status !== 0) throw new Error("`ant auth login` didn't finish");
      if (stored("anthropic")) save((s) => void delete s.keys.anthropic); // a saved key would win over the sign-in
      console.log("Signed in. ch uses this sign-in for Claude unless ANTHROPIC_API_KEY is set.");
      return;
    }
    let key: string;
    if (how === "1" && id === "openrouter") key = await openrouter(io);
    else {
      if (how === "1") open(p.keys, io);
      key = await io.ask(`Paste your ${p.name} API key (it won't show): `, true);
      if (!key) throw new Error("no key given");
      await check(id, key, io);
    }
    save((s) => { s.keys[id] = key; });
    io.say(`Saved to ${AUTH}`);

    const current = defaultModel() ?? process.env.CH_MODEL ?? "anthropic/claude-opus-5-5";
    if (current.startsWith(`${id}/`)) return;
    const suggest = p.model ? `${id}/${p.model}` : "";
    const answer = await io.ask(`ch uses ${current} by default. Use ${p.name} instead? Its model id` +
      (suggest ? ` (Enter for ${suggest}, n to keep ${current}): ` : `, as ${id}/<model> (Enter to keep ${current}): `));
    const model = answer === "n" || answer === "N" ? "" : answer || suggest;
    if (!model) return;
    const full = model.startsWith(`${id}/`) ? model : `${id}/${model}`;
    save((s) => { s.model = full; });
    io.say(`ch now uses ${full}${process.env.CH_MODEL ? " (CH_MODEL, which is set here, still wins)" : ""}.`);
  } finally {
    io.close();
  }
}

export async function logout(name?: string) {
  const io = prompt();
  try {
    const ids = Object.keys(read().keys);
    let id = name;
    if (!id) {
      if (!ids.length) { io.say("No keys saved. (For Claude's browser sign-in: ant auth logout.)"); return; }
      ids.forEach((p, i) => io.say(`  ${i + 1}. ${PROVIDERS[p]?.name ?? p}`));
      id = ids[Number(await io.ask("Log out of: ")) - 1];
    }
    if (!id || !ids.includes(id)) throw new Error(`no key saved for ${id ?? "that"}${id === "anthropic" ? " (for the browser sign-in: ant auth logout)" : ""}`);
    save((s) => { delete s.keys[id]; if (s.model?.startsWith(`${id}/`)) delete s.model; });
    io.say(`Removed the ${PROVIDERS[id]?.name ?? id} key.`);
  } finally {
    io.close();
  }
}

// Checks a key with a request that needs one, so a mistyped key fails here rather than in the first session.
async function check(id: string, key: string, io: Prompt) {
  try {
    if (id === "anthropic") {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 15_000 }).models.list();
    } else {
      const { default: OpenAI } = await import("openai");
      await new OpenAI({ apiKey: key, baseURL: PROVIDERS[id].baseURL, maxRetries: 0, timeout: 15_000 }).models.list();
    }
  } catch (e: any) {
    if (e.status === 401 || e.status === 403) throw new Error(`${PROVIDERS[id].name} rejected that key (${e.status})`);
    io.say(`(couldn't check the key: ${e.message}. Saving it anyway.)`);
  }
}

// OpenRouter's OAuth PKCE flow: the browser signs in and comes back to a server on this machine with a code, which
// becomes a key. If the browser is on another machine, paste the address it ends on instead.
async function openrouter(io: Prompt): Promise<string> {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const codeIn = (s: string) => { try { return new URL(s).searchParams.get("code") ?? ""; } catch { return s.trim(); } };
  let gotCode!: (code: string) => void;
  const fromBrowser = new Promise<string>((ok) => (gotCode = ok));
  const server = http.createServer((req, res) => {
    const code = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("code");
    res.writeHead(200, { "content-type": "text/plain" }).end(code ? "Done: go back to ch." : "No code here.");
    if (code) gotCode(code);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const callback = `http://127.0.0.1:${(server.address() as any).port}/callback`;
  open(`https://openrouter.ai/auth?${new URLSearchParams({ callback_url: callback, code_challenge: challenge,
    code_challenge_method: "S256" })}`, io);
  const pasted = io.ask("Waiting for the browser (or paste the address it ended on): ")
    .then((s) => codeIn(s) || fromBrowser, () => fromBrowser);
  let timer!: NodeJS.Timeout;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no sign-in after 5 minutes")), 300_000)));
  try {
    const code = await Promise.race([fromBrowser, pasted, late]);
    io.say("");
    const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || typeof body.key !== "string") {
      throw new Error(`OpenRouter didn't give a key (${res.status}${body.error?.message ? `: ${body.error.message}` : ""})`);
    }
    return body.key;
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

function open(url: string, io: Prompt) {
  io.say(`Opening ${url}`);
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url.replace(/&/g, "^&")]] : ["xdg-open", [url]];
  spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

// Questions on the terminal, or on piped lines. A hidden answer isn't echoed.
type Prompt = ReturnType<typeof prompt>;
function prompt() {
  let muted = false;
  const output = new Writable({ write(chunk, _enc, done) { if (!muted) process.stdout.write(chunk); done(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY });
  rl.on("SIGINT", () => { process.stdout.write("\n"); process.exit(130); });
  const lines = rl[Symbol.asyncIterator](); // keeps lines that arrive before they're asked for
  let closed = false;
  return {
    say: (text: string) => console.log(text),
    async ask(question: string, hidden = false): Promise<string> {
      rl.setPrompt(question); // so a redrawn line keeps the question
      rl.prompt();
      muted = hidden;
      const next = await lines.next();
      if (hidden) { muted = false; if (process.stdin.isTTY) process.stdout.write("\n"); }
      if (next.done) throw new Error("no answer");
      return String(next.value).trim();
    },
    close() { if (!closed) { closed = true; rl.close(); } },
  };
}
