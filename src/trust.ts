// The project and trust. A project's own files steer ch: AGENTS.md and .agents/ instruct the model, and .ch/ is code
// that runs as you. So the first time ch meets them in a project, it asks before using them, and it asks again
// whenever anything in .ch/ changes (the answers are kept in ~/.ch/trusted.json). Your own ~/.agents/ and ~/.ch/ need
// no trust. A headless run can't ask, so it stops instead, unless CH_TRUST=1 (for CI, on code you've reviewed).
//
// The project is the git repository ch is started in (in its root or any folder below), or else the folder itself.
// Its .ch/ is in its root; AGENTS.md and .agents/ are read in every folder from the root down to where ch runs.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { replacements } from "./overrides.ts";
import { writeAtomic } from "./sessions.ts";

const STORE = path.join(os.homedir(), ".ch", "trusted.json");

// The project's root: the nearest folder at or above `cwd` with a .git, below your home folder (which may be a
// dotfiles repository, not a project); else `cwd` itself.
export function projectRoot(cwd: string): string {
  const home = os.homedir();
  for (let dir = cwd; dir !== home && dir !== path.dirname(dir); dir = path.dirname(dir))
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
  return cwd;
}

// The folders from the project's root down to `cwd`, root first: where AGENTS.md and .agents/skills are read.
export function projectDirs(root: string, cwd: string): string[] {
  const dirs = [cwd];
  while (dirs[0] !== root && dirs[0] !== path.dirname(dirs[0])) dirs.unshift(path.dirname(dirs[0]));
  return dirs;
}

// Whether ch may use the project's own files: AGENTS.md and .agents/ from `root` down to `cwd`, and root/.ch/.
export async function trusted(root: string, cwd: string, headless: boolean): Promise<boolean> {
  if (root === os.homedir()) return false; // there, .agents/ and .ch/ are your own, global ones
  const found = [
    ...projectDirs(root, cwd).flatMap((d) => ["AGENTS.md", ".agents/"].map((f) => path.join(path.relative(root, d), f))),
    ".ch/",
  ].filter((f) => fs.existsSync(path.join(root, f)));
  if (!found.length) return false; // nothing to trust
  const code = codeHash(path.join(root, ".ch"));
  let store: Record<string, string> = {};
  try { store = JSON.parse(fs.readFileSync(STORE, "utf8")); } catch {}
  if (store[root] === code || process.env.CH_TRUST === "1") return true;

  const files = replacements(path.join(root, ".ch"));
  const replacing = files.length ? ` (replacing ${files.join(", ")})` : "";
  const what = root in store
    ? `the code in ${path.join(root, ".ch")} changed since you trusted it${replacing}`
    : `${root} has its own ${found.join(", ")}${replacing}: its instructions steer the model, and its code runs as you`;
  if (headless || !process.stdin.isTTY)
    throw new Error(`${what}.\n[ch] Run ch here once interactively to review it, or set CH_TRUST=1.`);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", () => process.exit(130));
  const answer = await rl.question(`[ch] ${what}.\nTrust it? [y/N] `).catch(() => ""); // Ctrl-D: no
  rl.close();
  if (!/^y/i.test(answer)) {
    console.log("[ch] going on without this project's own files");
    return false;
  }
  store[root] = code;
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  writeAtomic(STORE, JSON.stringify(store, null, 1));
  return true;
}

// A hash of everything in a .ch/ folder: the overrides, the files they import, their packages.
export function codeHash(dir: string): string {
  const hash = crypto.createHash("sha256");
  let files: string[] = [];
  try { files = fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).sort(); } catch {}
  for (const f of files) {
    try {
      const p = path.join(dir, f);
      if (fs.statSync(p).isFile()) hash.update(`${f}\0`).update(fs.readFileSync(p)).update("\0");
    } catch {}
  }
  return hash.digest("hex");
}
