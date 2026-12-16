// .morphe/loop.ts: the project's checks must pass before a turn that changed files ends.
// `npm run check` is tsc (~1 s), the fastest check that catches the real mistake here. The tests are the model's
// targeted check while working; running them every turn would be too slow.
import { execSync } from "node:child_process";
import { ask as base } from "morphe/loop.ts";
export * from "morphe/loop.ts";

const sh = (cmd: string, cwd: string) => execSync(cmd, { cwd, encoding: "utf8", stdio: "pipe" });

export const ask: typeof base = async (agent, input, signal) => {
  const cwd = agent.ctx.meta.cwd;
  // What git sees before the turn (the files, and the changes in them): the check runs only if the turn changed it, not
  // because the tree was already dirty.
  const tree = () => { try { return sh("git status --porcelain", cwd) + sh("git diff", cwd); } catch { return ""; } };
  const before = tree();
  let outcome = await base(agent, input, signal);
  for (let i = 0; i < 3 && outcome.status === "done" && tree() !== before; i++) {
    agent.ui.notice("running the type check");
    try {
      sh("npm run check --silent", cwd);
      agent.ui.notice("the type check passes");
      break;
    } catch (e: any) {
      const failures = `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() || String(e.message);
      agent.ui.notice("the type check fails: sending the failures back");
      outcome = await base(agent, `[morphe] the type check (npm run check) fails:\n${failures.slice(-4000)}`, signal);
    }
  }
  return outcome;
};
