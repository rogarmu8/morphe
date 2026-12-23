// Logins. `morphe login` asks which provider, then how: in the browser, or with an API key. Keys go in ~/.morphe/auth.json,
// readable only by you, and a provider uses its saved key when its environment variable isn't set. In the browser:
// - Anthropic: morphe runs Anthropic's own sign-in, `ant auth login`. It saves a sign-in that the Anthropic SDK reads by
//   itself, so morphe keeps nothing.
// - OpenAI: Sign in with ChatGPT, OpenAI's sign-in for open-source apps, which bills your ChatGPT plan instead of an
//   API account. Its token works only with the chatgpt provider (providers/chatgpt.ts) and lasts an hour; morphe
//   refreshes it with the refresh token (30 days, renewed at each refresh).
// - OpenRouter: OpenRouter's sign-in for apps, which gives morphe a key of your own.
// - DeepSeek has no sign-in for apps like morphe: the browser opens the page where you create a key, to paste here.
import { spawnSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { Writable } from "node:stream";
import { pick, saveSettings, settings } from "./models.ts";

export const AUTH = path.join(os.homedir(), ".morphe", "auth.json");

// keys: where to create a key; baseURL: the API, for the OpenAI-compatible ones.
export const PROVIDERS: Record<string, { name: string; keys: string; baseURL?: string }> = {
  anthropic: { name: "Anthropic (Claude)", keys: "https://platform.claude.com/settings/keys" },
  openai: { name: "OpenAI", keys: "https://platform.openai.com/api-keys" },
  openrouter: { name: "OpenRouter", keys: "https://openrouter.ai/settings/keys", baseURL: "https://openrouter.ai/api/v1" },
  deepseek: { name: "DeepSeek", keys: "https://platform.deepseek.com/api_keys", baseURL: "https://api.deepseek.com" },
};

// OpenAI's addresses for Sign in with ChatGPT (an object, so tests can point them at a stand-in).
export const OPENAI = { auth: "https://auth.openai.com", api: "https://api.openai.com/v1" };
const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";

// chatgpt: the ChatGPT sign-in's tokens. chatgptClient and chatgptHost stay after a logout: OpenAI registers morphe once
// per machine (the host) and gives it a client id to sign in with from then on.
type Tokens = { access: string; refresh: string; expires: number; email?: string };
type Store = { keys: Record<string, string>; chatgpt?: Tokens; chatgptClient?: string; chatgptHost?: string };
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
// Everything secret `morphe login` saved: the keys and the ChatGPT sign-in's tokens (loop.ts keeps them out of the context).
export const savedSecrets = (): string[] => { const s = read(); return [...Object.values(s.keys), s.chatgpt?.access ?? "", s.chatgpt?.refresh ?? ""]; };
export const chatgptSignedIn = () => !!read().chatgpt;

// io: where the questions go; morphe's own prompt in a session (/login), else the terminal's.
export async function login(name?: string, given?: Prompt) {
  const io = given ?? prompt();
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
      : id === "openai" ? "Sign in with ChatGPT: uses your ChatGPT plan, with chatgpt/<model>"
      : id === "openrouter" ? "OpenRouter's sign-in" : "opens the page to create a key, then you paste it here";
    io.say(`  1. In the browser (${browser})\n  2. With an API key`);
    const how = await io.ask("How: ");
    if (how !== "1" && how !== "2") throw new Error("pick 1 or 2");

    if (how === "1" && id === "anthropic") {
      const r = io.handOver(() => spawnSync("ant", ["auth", "login"], { stdio: "inherit" })); // `ant` reads the terminal itself
      if (r.error) throw new Error("Anthropic's sign-in needs its CLI, `ant`, which isn't installed. Install it " +
        "(macOS: brew install anthropics/tap/ant; with Go: go install github.com/anthropics/anthropic-cli/v2/cmd/ant@latest; " +
        "or a release from https://github.com/anthropics/anthropic-cli/releases), then run morphe login again.");
      if (r.status !== 0) throw new Error("`ant auth login` didn't finish");
      if (stored("anthropic")) save((s) => void delete s.keys.anthropic); // a saved key would win over the sign-in
      io.say("Signed in. morphe uses this sign-in for Claude unless ANTHROPIC_API_KEY is set.");
      await pick(io, "anthropic");
      return;
    }
    if (how === "1" && id === "openai") {
      await chatgptSignIn(io);
      io.say(`Signed in${read().chatgpt?.email ? ` as ${read().chatgpt?.email}` : ""}.`);
      await pick(io, "chatgpt");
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
    await pick(io, id);
  } finally {
    if (!given) io.close();
  }
}

export async function logout(name?: string, given?: Prompt) {
  const io = given ?? prompt();
  try {
    const ids = [...Object.keys(read().keys), ...(read().chatgpt ? ["chatgpt"] : [])];
    const label = (p: string) => (p === "chatgpt" ? "ChatGPT sign-in" : `${PROVIDERS[p]?.name ?? p} key`);
    let id = name;
    if (!id) {
      if (!ids.length) { io.say("Nothing saved. (For Claude's browser sign-in: ant auth logout.)"); return; }
      ids.forEach((p, i) => io.say(`  ${i + 1}. ${label(p)}`));
      id = ids[Number(await io.ask("Log out of: ")) - 1];
    }
    if (!id || !ids.includes(id)) throw new Error(`nothing saved for ${id ?? "that"}${id === "anthropic" ? " (for the browser sign-in: ant auth logout)" : ""}`);
    if (id === "chatgpt") await revoke(io);
    save((s) => { if (id === "chatgpt") delete s.chatgpt; else delete s.keys[id]; });
    if (settings().model?.startsWith(`${id}/`)) saveSettings((s) => { delete s.model; delete s.effort; });
    io.say(`Removed the ${label(id)}.`);
  } finally {
    if (!given) io.close();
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

// An OAuth sign-in in the browser (with PKCE): opens the address `authorize` makes for a callback on this machine,
// and returns what the browser comes back with. If the browser is on another machine, paste the address it ends on.
async function browserSignIn(io: Prompt, authorize: (callback: string, challenge: string) => string) {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  let back!: (q: URLSearchParams) => void;
  const fromBrowser = new Promise<URLSearchParams>((ok) => (back = ok));
  const server = http.createServer((req, res) => {
    const q = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
    const ok = q.has("code") || q.has("error");
    res.writeHead(200, { "content-type": "text/plain" }).end(ok ? "Done: go back to morphe." : "Nothing here.");
    if (ok) back(q);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const callback = `http://127.0.0.1:${(server.address() as any).port}/callback`;
  open(authorize(callback, challenge), io);
  // The question is withdrawn once the browser comes back; Ctrl-C (in a session) gives up on the sign-in.
  const asking = new AbortController();
  const pasted = io.ask("Waiting for the browser (or paste the address it ended on): ", false, asking.signal).then((s) => {
    if (!s) return fromBrowser;
    try { return new URL(s).searchParams; } catch { return new URLSearchParams({ code: s }); }
  }, (e) => (e?.name === "AbortError" ? Promise.reject(e) : fromBrowser));
  let timer!: NodeJS.Timeout;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no sign-in after 5 minutes")), 300_000)));
  try {
    const q = await Promise.race([fromBrowser, pasted, late]);
    io.say("");
    if (q.get("error")) throw new Error(`the sign-in was refused (${q.get("error_description") ?? q.get("error")})`);
    return { q, callback, verifier };
  } finally {
    asking.abort();
    clearTimeout(timer);
    server.close();
  }
}

// OpenRouter's sign-in for apps: its code becomes a key of your own.
async function openrouter(io: Prompt): Promise<string> {
  const { q, verifier } = await browserSignIn(io, (callback, challenge) => `https://openrouter.ai/auth?${new URLSearchParams(
    { callback_url: callback, code_challenge: challenge, code_challenge_method: "S256" })}`);
  const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: q.get("code"), code_verifier: verifier, code_challenge_method: "S256" }),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.key !== "string") {
    throw new Error(`OpenRouter didn't give a key (${res.status}${body.error?.message ? `: ${body.error.message}` : ""})`);
  }
  return body.key;
}

// Sign in with ChatGPT, as OpenAI documents it for open-source apps
// (https://developers.openai.com/siwc/token-sharing-open-source). The first sign-in on a machine registers morphe:
// OpenAI gives back a client id, which later sign-ins and refreshes use.
async function chatgptSignIn(io: Prompt) {
  const s = read(), host = s.chatgptHost ?? `urn:uuid:${crypto.randomUUID()}`, known = s.chatgptClient;
  const state = crypto.randomBytes(16).toString("hex"), nonce = crypto.randomBytes(16).toString("hex");
  const { q, callback, verifier } = await browserSignIn(io, (redirect_uri, code_challenge) =>
    `${OPENAI.auth}/api/accounts/authorize?${new URLSearchParams({
      client_id: known ?? "dynamic_agent_client", ...(known ? {} : { agent_name_hint: "morphe" }), ext_agent_host_id: host,
      response_type: "code", redirect_uri, scope: SCOPES, resource: OPENAI.api, state, nonce, code_challenge,
      code_challenge_method: "S256",
    })}`);
  if (q.get("state") !== state) throw new Error("the sign-in came back for another attempt: try again");
  const client = q.get("client_id") ?? known;
  if (!client || (known && client !== known)) throw new Error("OpenAI didn't say which client signed in");
  const t = await tokenRequest({ grant_type: "authorization_code", client_id: client, code: q.get("code") ?? "",
    code_verifier: verifier, redirect_uri: callback, resource: OPENAI.api });
  const id = claims(t.id_token);
  if (id.nonce !== nonce || ![id.aud].flat().includes(client)) throw new Error("OpenAI's sign-in didn't check out: try again");
  save((s) => { s.chatgptHost = host; s.chatgptClient = client; });
  if (!String(t.scope ?? "").split(" ").includes("chatgpt.tokens.use.direct")) {
    throw new Error("signed in, but this ChatGPT account didn't allow its plan to be used in morphe (an admin may need to " +
      "allow it for a Business workspace). Log in with an API key instead, or try again and allow it.");
  }
  save((s) => { s.chatgpt = { ...tokens(t), email: id.email }; });
}

// The ChatGPT sign-in's access token for a request, refreshed when it's about to run out. One morphe refreshes at a time
// (each refresh replaces the refresh token, and the old one stops working), and a morphe that waited uses the result.
export async function chatgptToken(): Promise<string> {
  const fresh = (t?: Tokens) => t && t.expires - Date.now() > 120_000;
  if (fresh(read().chatgpt)) return read().chatgpt!.access;
  return locked(async () => {
    const s = read(), t = s.chatgpt;
    if (!t || !s.chatgptClient) throw new Error("not signed in to ChatGPT: run morphe login (OpenAI, in the browser)");
    if (fresh(t)) return t.access;
    let r: any;
    try {
      r = await tokenRequest({ grant_type: "refresh_token", client_id: s.chatgptClient, refresh_token: t.refresh,
        resource: OPENAI.api });
    } catch (e: any) {
      if (e.status >= 500 || !e.status) throw e; // the network or OpenAI: worth retrying, and the sign-in stays
      save((s) => void delete s.chatgpt);
      throw new Error(`the ChatGPT sign-in has ended (${e.message}): run morphe login again`);
    }
    save((s) => { s.chatgpt = { ...tokens(r), email: t.email }; });
    return r.access_token as string;
  });
}

async function tokenRequest(form: Record<string, string>): Promise<any> {
  const res = await fetch(`${OPENAI.auth}/api/accounts/oauth/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.access_token !== "string") {
    throw Object.assign(new Error(`OpenAI: ${body.error_description ?? body.error ?? res.statusText} (${res.status})`),
      { status: res.status });
  }
  return body;
}

const tokens = (t: any): Tokens =>
  ({ access: t.access_token, refresh: t.refresh_token, expires: Date.now() + (Number(t.expires_in) || 3600) * 1000 });

// The claims of an ID token. It came straight from OpenAI over HTTPS, so morphe reads it without checking its signature.
function claims(jwt: unknown): any {
  try { return JSON.parse(Buffer.from(String(jwt).split(".")[1], "base64url").toString()); } catch { return {}; }
}

// Ends the ChatGPT sign-in at OpenAI too, so the refresh token stops working.
async function revoke(io: Prompt) {
  const s = read();
  try {
    const config: any = await (await fetch(`${OPENAI.auth}/.well-known/openid-configuration`)).json();
    const res = await fetch(config.revocation_endpoint, { method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: s.chatgpt!.refresh, token_type_hint: "refresh_token", client_id: s.chatgptClient ?? "" }) });
    if (!res.ok) throw new Error(`${res.status}`);
  } catch (e: any) {
    io.say(`(couldn't end the sign-in at OpenAI: ${e.message}. To end it there, disconnect morphe in ChatGPT's settings, ` +
      "under Security and login.)");
  }
}

// Runs `f` while holding ~/.morphe/auth.json.lock. A lock older than 30 seconds is from a morphe that died.
async function locked<T>(f: () => Promise<T>): Promise<T> {
  const lock = `${AUTH}.lock`;
  fs.mkdirSync(path.dirname(AUTH), { recursive: true });
  for (let waited = 0; ; waited += 100) {
    try { fs.closeSync(fs.openSync(lock, "wx")); break; } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) fs.rmSync(lock, { force: true }); } catch {}
      if (waited > 40_000) throw new Error(`${lock} is held by another morphe`);
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }
  try { return await f(); } finally { fs.rmSync(lock, { force: true }); }
}

function open(url: string, io: Prompt) {
  io.say(`Opening ${url}`);
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url.replace(/&/g, "^&")]] : ["xdg-open", [url]];
  spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

// Questions on the terminal, or on piped lines. A hidden answer isn't echoed. An aborted `signal` withdraws the
// question (it then fails). handOver runs a program that reads the terminal itself. In a session, cli.ts makes one
// of these from its own prompt, so /login and /model ask their questions there.
export type Prompt = {
  say(text: string): void;
  ask(question: string, hidden?: boolean, signal?: AbortSignal): Promise<string>;
  handOver<T>(f: () => T): T;
  close(): void;
};
export function prompt(input: NodeJS.ReadableStream = process.stdin, out: NodeJS.WritableStream = process.stdout): Prompt {
  let muted = false, closed = false, wake = () => {};
  const buffered: string[] = []; // keeps lines that arrive before they're asked for
  const tty = Boolean((input as any).isTTY);
  const output = new Writable({ write(chunk, _enc, done) { if (!muted) out.write(chunk); done(); } });
  const rl = readline.createInterface({ input, output, terminal: tty });
  rl.on("SIGINT", () => { out.write("\n"); process.exit(130); });
  rl.on("line", (line) => { buffered.push(line); wake(); });
  rl.on("close", () => { closed = true; wake(); });
  return {
    say: (text: string) => { out.write(text + "\n"); },
    async ask(question: string, hidden = false, signal?: AbortSignal): Promise<string> {
      if (signal?.aborted) throw new Error("no answer");
      if (!closed) { rl.setPrompt(question); rl.prompt(); } // so a redrawn line keeps the question
      muted = hidden;
      const stop = () => wake();
      signal?.addEventListener("abort", stop, { once: true });
      try {
        while (!buffered.length && !closed && !signal?.aborted) await new Promise<void>((r) => (wake = r));
      } finally {
        wake = () => {};
        signal?.removeEventListener("abort", stop);
        if (hidden) { muted = false; if (tty && !signal?.aborted) out.write("\n"); }
      }
      if (signal?.aborted || !buffered.length) throw new Error("no answer");
      return buffered.shift()!.trim();
    },
    handOver,
    close() { if (!closed) { closed = true; rl.close(); } },
  };
}

// Runs f (a program run with spawnSync, which keeps Node from reading the terminal meanwhile) with the terminal in its
// usual mode, rather than the raw mode readline keeps it in.
export function handOver<T>(f: () => T): T {
  const raw = process.stdin.isTTY && process.stdin.isRaw;
  if (raw) process.stdin.setRawMode(false);
  try { return f(); } finally { if (raw) process.stdin.setRawMode(true); }
}
