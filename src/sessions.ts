// Where sessions live. Every session of every project is in one place, so any of them can be found and continued:
//
//   ~/.morphe/sessions/<id>/transcript.json   the model's context (context.ts manages it)
//   ~/.morphe/sessions/<id>/meta.json         the project folder, the title and the meter
//   ~/.morphe/sessions/<id>/out/              the full output of every command
//   ~/.morphe/sessions/<id>/lock              the pid of the morphe that has the session open
//   ~/.morphe/records/<id>.jsonl              the permanent record: every message, edit and summary, one event per line,
//                                         append-only, kept apart so the context stays the model's to manage
//
// A session id starts with its start time, so sorting ids sorts sessions by age. `morphe -s` lists them all to pick one
// (at the end of this file). main.ts loads this file before the overrides are in place, so it imports nothing that can
// be replaced.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

export const SESSIONS = path.join(os.homedir(), ".morphe", "sessions");
export const RECORDS = path.join(os.homedir(), ".morphe", "records");

export type Meta = {
  cwd: string; title: string;
  turn: number; input: number; cached: number; output: number; secs: number; context: number;
};

export type Session = { id: string; dir: string; transcript: string; meta: string; out: string; record: string; fresh: boolean };

// open: a session id, "latest" (the newest session in `cwd`), or undefined for a new session.
// The session stays locked until morphe exits: two morphe's on one session would overwrite each other's transcript.
export function openSession(cwd: string, open?: string): Session {
  const id = open === "latest" ? list().find((s) => s.meta.cwd === cwd)?.id : open;
  if (id && !fs.existsSync(paths(id).transcript)) throw new Error(`no session ${id}`);
  const s = { ...paths(id ?? newId()), fresh: !id };
  // Transcripts and outputs hold whatever the model read (a .env, say): only you can open the folders they're in.
  for (const dir of [SESSIONS, RECORDS]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  fs.mkdirSync(s.out, { recursive: true });
  lock(s);
  return s;
}

// The project folder a session belongs to.
export function folderOf(id: string): string {
  const cwd = readJson(paths(id).meta)?.cwd;
  if (typeof cwd !== "string") throw new Error(`no session ${id}`);
  if (!fs.existsSync(cwd)) throw new Error(`the session's folder is gone: ${cwd}`);
  return cwd;
}

// Every session something was said in, most recently used first. Only meta.json is read, so this stays fast.
export function list(): { id: string; meta: Meta; updated: Date }[] {
  let ids: string[] = [];
  try { ids = fs.readdirSync(SESSIONS); } catch {}
  return ids.flatMap((id) => {
    const file = path.join(SESSIONS, id, "meta.json"), meta: Meta | undefined = readJson(file);
    return meta?.title ? [{ id, meta, updated: fs.statSync(file).mtime }] : [];
  }).sort((a, b) => b.updated.getTime() - a.updated.getTime());
}

// Appends one event to a session's permanent record. Nothing ever rewrites it.
export function record(s: Session, event: Record<string, unknown>) {
  fs.appendFileSync(s.record, JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
}

// Writes a file whole or not at all: a crash mid-write leaves the previous version, never half of one.
export function writeAtomic(file: string, text: string) {
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

export function readJson(file: string): any {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; }
}

function paths(id: string) {
  if (!/^[\w-]+$/.test(id)) throw new Error(`no session ${id}`);
  const dir = path.join(SESSIONS, id);
  return { id, dir, transcript: path.join(dir, "transcript.json"), meta: path.join(dir, "meta.json"),
    out: path.join(dir, "out"), record: path.join(RECORDS, `${id}.jsonl`) };
}

const newId = () => `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 6)}`;

// The lock file holds the pid of the morphe that has the session open; a lock whose morphe is gone is taken over. When morphe
// exits, it lets go of the lock, and removes the session if nothing was said in it.
function lock(s: Session) {
  const file = path.join(s.dir, "lock");
  for (let tries = 0; ; tries++) {
    try { fs.writeFileSync(file, String(process.pid), { flag: "wx" }); break; }
    catch (e: any) { if (e.code !== "EEXIST" || tries > 1) throw e; }
    const pid = Number(readJson(file));
    if (pid && pid !== process.pid && alive(pid))
      throw new Error(`session ${s.id} is open in another morphe (pid ${pid}); if it isn't, delete ${file}`);
    fs.rmSync(file, { force: true });
  }
  process.on("exit", () => {
    if (fs.existsSync(s.transcript)) fs.rmSync(file, { force: true });
    else fs.rmSync(s.dir, { recursive: true, force: true });
  });
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e.code === "EPERM"; }
}

// ---- morphe -s --------------------------------------------------------------------------------------------------------
// Every session, newest last and numbered from it (1 is the one used last); you type the number of the one to open.
export async function pickSession(): Promise<string | null> {
  if (!process.stdin.isTTY) throw new Error(`morphe -s needs a terminal (the sessions are in ${SESSIONS})`);
  const all = list();
  if (!all.length) { console.log("[morphe] no sessions yet"); return null; }
  for (let i = all.length - 1; i >= 0; i--) {
    const { meta, updated } = all[i];
    console.log(`${String(i + 1).padStart(4)}  ${stamp(updated)}  ${short(meta.cwd).padEnd(24)}  ${meta.title.slice(0, 80)}`);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", () => process.exit(130));
  const answer = (await rl.question("[morphe] which one? (Enter cancels) ").catch(() => "")).trim();
  rl.close();
  if (!answer) return null;
  const chosen = all[Number(answer) - 1];
  if (!chosen) throw new Error(`there's no session ${answer} in the list`);
  return chosen.id;
}

const stamp = (d: Date) => d.toLocaleString("sv-SE").slice(0, 16); // local time, as 2026-12-10 14:05
const short = (p: string) => (p.startsWith(os.homedir()) ? "~" + p.slice(os.homedir().length) : p);
