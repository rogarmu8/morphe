// End to end: morphe runs as a process, with a throwaway HOME and project, and the scripted model (fake-provider.ts).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { codeHash, projectDirs, projectRoot } from "../src/trust.ts";
import { alive, morphe, home, pidOf, posixOnly, readJson, sessionFile, sessions, setHome, start, tmp, until, write } from "./helpers.ts";

const echo = { MORPHE_MODEL: "fake/echo" };
const userTexts = (h: string, id: string) =>
  readJson(sessionFile(h, id, "transcript.json")).filter((m: any) => m.role === "user").map((m: any) => m.content[0].text);

test("headless: the reply goes to stdout, the session to ~/.morphe", () => {
  const h = home(), cwd = tmp();
  const r = morphe(["-p", "hello there"], { home: h, cwd, env: echo });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "hello there\n");
  const [id] = sessions(h);
  const meta = readJson(sessionFile(h, id, "meta.json"));
  assert.equal(meta.title, "hello there");
  assert.equal(meta.cwd, cwd);
  assert.ok(fs.existsSync(path.join(h, ".morphe", "records", `${id}.jsonl`)));
  assert.ok(!fs.existsSync(sessionFile(h, id, "lock")), "the lock is released");
  assert.ok(!fs.readdirSync(sessionFile(h, id, "")).some((f) => f.endsWith(".tmp")));
});

test("bash runs commands, without morphe's API keys", () => {
  const r = morphe(["-p", "go"], { home: home(), cwd: tmp(),
    env: { MORPHE_MODEL: "fake/bash:echo out; echo key=$ANTHROPIC_API_KEY", ANTHROPIC_API_KEY: "sk-secret" } });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^out\nkey=\n\n\[exit 0\]\n$/);
});

test("the command line: bad options and missing sessions stop morphe with status 2", () => {
  const run = { home: home(), cwd: tmp(), env: echo };
  assert.equal(morphe(["--nope"], run).code, 2);
  assert.equal(morphe(["--session"], run).code, 2);
  assert.match(morphe(["--session", "nope", "-p", "x"], run).err, /no session nope/);
  assert.match(morphe(["-p"], run).err, /-p needs a message/);
  assert.match(morphe(["-p", "x"], { ...run, env: { MORPHE_MODEL: "nope/model" } }).err, /no provider "nope"/);
  assert.match(morphe(["--help"], run).out, /morphe -s/);
  assert.match(morphe(["-s"], run).err, /morphe -s needs a terminal/);
});

test("morphe model saves the model and thinking level that morphe then uses; MORPHE_MODEL and MORPHE_EFFORT still win", () => {
  const run = { home: home(), cwd: tmp() };
  assert.equal(morphe(["model", "fake/prompt", "xhigh"], run).code, 0);
  assert.deepEqual(readJson(path.join(run.home, ".morphe", "settings.json")), { model: "fake/prompt", effort: "xhigh" });
  assert.match(morphe(["-p", "hi"], run).out, /morphe -s|bash/, "the saved model answered (fake/prompt)");
  assert.equal(morphe(["-p", "hi"], { ...run, env: echo }).out, "hi\n", "MORPHE_MODEL wins");
  assert.match(morphe(["model", "fake/echo", "extreme"], run).err, /thinking level is one of/);
  assert.match(morphe(["model", "no-provider"], run).err, /<provider>\/<model>/);
  assert.equal(morphe(["model", "fake/echo", "default"], run).code, 0);
  assert.deepEqual(readJson(path.join(run.home, ".morphe", "settings.json")), { model: "fake/echo" });
});

test("-p reads the message from stdin when there's none on the command line", () => {
  const r = morphe(["-p"], { home: home(), cwd: tmp(), env: echo, input: "from stdin\n" });
  assert.equal(r.out, "from stdin\n");
});

test("-c continues the last session in this folder", () => {
  const h = home(), run = { home: h, cwd: tmp(), env: echo };
  assert.match(morphe(["-c", "-p", "first"], run).err, /no earlier session in this folder/);
  morphe(["-c", "-p", "second"], run);
  assert.equal(sessions(h).length, 1);
  assert.deepEqual(userTexts(h, sessions(h)[0]), ["first", "second"]);
});

test("a session runs in its own folder, wherever morphe is started", () => {
  const h = home(), project = tmp();
  morphe(["-p", "first"], { home: h, cwd: project, env: echo });
  const r = morphe(["--session", sessions(h)[0], "-p", "where?"], { home: h, cwd: tmp(), env: { MORPHE_MODEL: `fake/bash:"${process.execPath}" -p "process.cwd()"` } });
  assert.equal(r.out.split("\n")[0], project);
});

test("a damaged transcript is refused, not wiped", () => {
  const h = home(), cwd = tmp();
  morphe(["-p", "first"], { home: h, cwd, env: echo });
  const id = sessions(h)[0], file = sessionFile(h, id, "transcript.json");
  fs.writeFileSync(file, "[{ not json");
  const r = morphe(["--session", id, "-p", "x"], { home: h, cwd, env: echo });
  assert.equal(r.code, 2);
  assert.match(r.err, /is damaged/);
  assert.equal(fs.readFileSync(file, "utf8"), "[{ not json");
});

test("a session nothing was said in leaves nothing behind", () => {
  const h = home();
  assert.equal(morphe([], { home: h, cwd: tmp(), env: echo }).code, 0);
  assert.deepEqual(sessions(h), []);
});

test("lines that arrive together (a paste) are one message", () => {
  const h = home();
  const r = morphe([], { home: h, cwd: tmp(), env: echo, input: "line one\nline two\n" });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /line one\nline two/);
  assert.deepEqual(userTexts(h, sessions(h)[0]), ["line one\nline two"]);
});

test("in a session, / runs morphe's commands: /model switches the model for the next message", async () => {
  const h = home(), run = start([], { home: h, cwd: tmp() }); // the default model, which there's no key for
  after(() => run.child.kill());
  let out = "";
  run.child.stdout!.on("data", (d) => (out += d));
  const type = async (line: string, expect: RegExp) => { run.child.stdin!.write(line + "\n"); await until(() => expect.test(out)); };
  await until(() => /\/help lists the commands/.test(out));
  await type("/help", /\/login \[provider\]/);
  await type("/nope", /no command \/nope/);
  await type("/model fake/echo", /now using fake\/echo/);
  await type("said after the switch", /said after the switch\n/); // echoed back by fake/echo
  run.child.stdin!.end();
  assert.equal(await run.exited, 0);
  assert.deepEqual(readJson(path.join(h, ".morphe", "settings.json")), { model: "fake/echo" });
  assert.deepEqual(userTexts(h, sessions(h)[0]), ["said after the switch"], "commands aren't sent to the model");
});

test("in a session, /logout reloads credentials for the same model and /model retries an unusable one", async () => {
  const flag = path.join(tmp("flag"), "ready");
  const h = write(home(), {
    ".morphe/auth.json": JSON.stringify({ keys: { deepseek: "sk-saved-key" } }),
    ".morphe/providers/deepseek.ts": `import { stored } from "../auth.ts";
export default function(model: string) {
  const key = stored("deepseek") ?? "none";
  return { name: "deepseek/" + model, window: 100_000, async call({ onText }: any) {
    const text = "key=" + key; onText(text);
    return { model, content: [{ type: "text", text }], stop: "end", usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 } };
  } };
}\n`,
    ".morphe/providers/flaky.ts": `import fs from "node:fs";
export default function(model: string) {
  if (!fs.existsSync(${JSON.stringify(flag)})) throw new Error("not ready");
  return { name: "flaky/" + model, window: 100_000, async call({ onText }: any) {
    onText("ready");
    return { model, content: [{ type: "text", text: "ready" }], stop: "end", usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 } };
  } };
}\n`,
  });

  const s1 = start([], { home: h, cwd: tmp(), env: { MORPHE_MODEL: "deepseek/m" } });
  after(() => s1.child.kill());
  let out1 = "";
  s1.child.stdout!.on("data", (d) => (out1 += d));
  const type1 = async (line: string, expect: RegExp) => { s1.child.stdin!.write(line + "\n"); await until(() => expect.test(out1)); };
  await until(() => /\/help lists the commands/.test(out1));
  await type1("first", /key=sk-saved-key/);
  await type1("/logout deepseek", /Removed the DeepSeek key/);
  await type1("second", /key=none/);
  s1.child.stdin!.end();
  assert.equal(await s1.exited, 0);

  const s2 = start([], { home: h, cwd: tmp(), env: { MORPHE_MODEL: "flaky/m" } });
  after(() => s2.child.kill());
  let out2 = "";
  s2.child.stdout!.on("data", (d) => (out2 += d));
  const type2 = async (line: string, expect: RegExp) => { s2.child.stdin!.write(line + "\n"); await until(() => expect.test(out2)); };
  await until(() => /\/help lists the commands/.test(out2));
  await type2("first", /flaky\/m can't be used: not ready/);
  fs.writeFileSync(flag, "");
  await type2("/model flaky/m", /morphe now uses flaky\/m/);
  await type2("second", /ready\n/);
  s2.child.stdin!.end();
  assert.equal(await s2.exited, 0);
});

test("one morphe per session; ending morphe stops its command and releases the session", posixOnly, async () => {
  const h = home(), cwd = tmp();
  morphe(["-p", "first"], { home: h, cwd, env: echo });
  const id = sessions(h)[0];
  const first = start(["--session", id, "-p", "go"], { home: h, cwd, env: { MORPHE_MODEL: `fake/bash:echo ${pidOf("$$")} > pid; sleep 30` } });
  await until(() => fs.existsSync(path.join(cwd, "pid")) && fs.readFileSync(path.join(cwd, "pid"), "utf8").trim() !== "");
  const pid = Number(fs.readFileSync(path.join(cwd, "pid"), "utf8"));

  const second = morphe(["--session", id, "-p", "x"], { home: h, cwd, env: echo });
  assert.equal(second.code, 2);
  assert.match(second.err, /open in another morphe/);

  first.child.kill("SIGTERM");
  assert.equal(await first.exited, 143);
  await until(() => !alive(pid));
  assert.ok(!fs.existsSync(sessionFile(h, id, "lock")));
  assert.equal(morphe(["--session", id, "-p", "again"], { home: h, cwd, env: echo }).code, 0);
  // The command never answered: the next message starts with a result for it, as the API requires.
  const resumed = readJson(sessionFile(h, id, "transcript.json")).at(-2);
  assert.equal(resumed.content[0].type, "tool_result");
  assert.match(resumed.content[0].output, /no result/);
  assert.equal(resumed.content[1].text, "again");
});

test("a job a command left running in the background is stopped when morphe exits", async () => {
  const cwd = tmp();
  const run = morphe(["-p", "go"], { home: home(), cwd, env: { MORPHE_MODEL: `fake/bash:nohup sleep 300 > /dev/null 2>&1 & echo ${pidOf("$!")} > pid` } });
  assert.equal(run.code, 0);
  const pid = Number(fs.readFileSync(path.join(cwd, "pid"), "utf8"));
  assert.ok(pid > 0);
  await until(() => !alive(pid));
});

test("Ctrl-C in headless mode stops the command, and morphe exits with 130", posixOnly, async () => {
  const cwd = tmp();
  const run = start(["-p", "go"], { home: home(), cwd, env: { MORPHE_MODEL: `fake/bash:echo ${pidOf("$$")} > pid; sleep 30` } });
  await until(() => fs.existsSync(path.join(cwd, "pid")) && fs.readFileSync(path.join(cwd, "pid"), "utf8").trim() !== "");
  const pid = Number(fs.readFileSync(path.join(cwd, "pid"), "utf8"));
  run.child.kill("SIGINT");
  assert.equal(await run.exited, 130);
  await until(() => !alive(pid));
});

const addTool = (name: string) => `import { tools as base } from "morphe/tools.ts";
export const tools = { ...base, ${name}: { spec: { name: "${name}", description: "", parameters: { type: "object", properties: {} } },
  run: async () => "${name}" } };\n`;

test("overrides: yours (~/.morphe) build on morphe's, and the project's (.morphe) on yours, once trusted", () => {
  // Overrides are ES modules even under a package.json that says otherwise, as `npm init` writes.
  const commonjs = { "package.json": '{ "type": "commonjs" }' };
  const h = write(home(), { ...commonjs, ".morphe/tools.ts": addTool("mine") });
  const cwd = write(tmp(), { ...commonjs, ".morphe/tools.ts": addTool("project") });
  const run = { home: h, cwd, env: { MORPHE_MODEL: "fake/tools" } };

  const untrusted = morphe(["-p", "x"], run);
  assert.equal(untrusted.code, 2);
  assert.match(untrusted.err, /replacing tools\.ts.*\n.*MORPHE_TRUST=1/);
  assert.equal(morphe(["-p", "x"], { ...run, env: { ...run.env, MORPHE_TRUST: "1" } }).out, "bash,mine,project\n");
  assert.equal(morphe(["-p", "x"], { ...run, cwd: h }).out, "bash,mine\n", "in HOME, ~/.morphe is yours, not a project's");

  // Trust is remembered for that exact code; any change in .morphe/ asks again.
  write(h, { ".morphe/trusted.json": JSON.stringify({ [cwd]: codeHash(path.join(cwd, ".morphe")) }) });
  assert.equal(morphe(["-p", "x"], run).out, "bash,mine,project\n");
  write(cwd, { ".morphe/lib/helper.ts": "export const x = 1;\n" });
  assert.match(morphe(["-p", "x"], run).err, /changed since you trusted it/);
});

test("an override that no longer loads is left out, with a warning, instead of stopping morphe", () => {
  const h = write(home(), { ".morphe/tools.ts": addTool("mine") });
  const cwd = write(tmp(), { ".morphe/tools.ts": 'import { gone } from "morphe/tools.ts";\nexport * from "morphe/tools.ts";\n' });
  const r = morphe(["-p"], { home: h, cwd, input: "x", env: { MORPHE_MODEL: "fake/tools", MORPHE_TRUST: "1" } });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "bash,mine\n", "yours still loads; the message on stdin still arrives");
  assert.match(r.err, /\.morphe\/ doesn't load, so morphe runs without it: .*'gone'\n.*\/morph in this project repairs it/);
});

test("overrides work when ~/.morphe is a link to another folder (a dotfiles repository)", () => {
  const h = home(), dots = path.join(tmp("dots"), "morphe");
  fs.renameSync(path.join(h, ".morphe"), dots);
  fs.symlinkSync(dots, path.join(h, ".morphe"));
  write(dots, { "tools.ts": addTool("mine") });
  const r = morphe(["-p", "x"], { home: h, cwd: tmp(), env: { MORPHE_MODEL: "fake/tools" } });
  assert.equal(r.out, "bash,mine\n", r.err);
});

test("the project is the git repository morphe runs in (from any folder in it), but not your home folder", () => {
  const repo = write(tmp(), { ".git/HEAD": "", "a/b/f": "" });
  assert.equal(projectRoot(path.join(repo, "a", "b")), repo);
  assert.deepEqual(projectDirs(repo, path.join(repo, "a", "b")), [repo, path.join(repo, "a"), path.join(repo, "a", "b")]);
  const plain = tmp();
  assert.equal(projectRoot(plain), plain);
  const h = write(tmp(), { ".git/HEAD": "", "p/f": "" }), restore = setHome(h);
  try { assert.equal(projectRoot(path.join(h, "p")), path.join(h, "p"), "a dotfiles repository in HOME isn't a project"); }
  finally { restore(); }
});

test("in a folder below the project's root, morphe uses the root's .morphe and trust, and AGENTS.md and skills from there down", () => {
  const h = home(), repo = write(tmp(), {
    ".git/HEAD": "", "AGENTS.md": "root rules", ".agents/skills/r/SKILL.md": "---\ndescription: root skill\n---\n",
    ".morphe/tools.ts": addTool("project"), "pkg/AGENTS.md": "package rules",
    "pkg/.agents/skills/r/SKILL.md": "---\ndescription: the package's own r\n---\n",
  });
  const run = { home: h, cwd: path.join(repo, "pkg"), env: { MORPHE_MODEL: "fake/tools" } };
  const untrusted = morphe(["-p", "x"], run);
  assert.equal(untrusted.code, 2);
  const own = ["AGENTS.md", ".agents/", "pkg/AGENTS.md", "pkg/.agents/"].map((f) => path.join(f)).join(", "); // \ on Windows
  assert.ok(untrusted.err.includes(`${repo} has its own ${own}, .morphe/`), untrusted.err);
  write(h, { ".morphe/trusted.json": JSON.stringify({ [repo]: codeHash(path.join(repo, ".morphe")) }) });
  assert.equal(morphe(["-p", "x"], run).out, "bash,project\n");
  const prompt = morphe(["-p", "x"], { ...run, env: { MORPHE_MODEL: "fake/prompt" } }).out;
  assert.match(prompt, /root rules[\s\S]*package rules/);
  assert.match(prompt, /- r: the package's own r \(/, "the deeper skill wins a name clash");
});

test("an override's relative imports fall back to morphe's files, and its packages to morphe's node_modules", () => {
  const h = write(home(), {
    ".morphe/config.ts": 'export * from "morphe/config.ts";\nexport const DEFAULT_TIMEOUT_S = 7;\n',
    ".morphe/tools.ts": `import OpenAI from "openai";
import { tools as base } from "morphe/tools.ts";
import { DEFAULT_TIMEOUT_S } from "./config.ts";
import { invalid } from "./connector.ts";
const name = \`t\${DEFAULT_TIMEOUT_S}-\${typeof OpenAI}-\${typeof invalid}\`;
export const tools = { ...base, [name]: { ...base.bash, spec: { ...base.bash.spec, name } } };\n`,
  });
  const r = morphe(["-p", "x"], { home: h, cwd: tmp(), env: { MORPHE_MODEL: "fake/tools" } });
  assert.equal(r.out, "bash,t7-function-function\n", r.err);
  const prompt = morphe(["-p", "x"], { home: h, cwd: tmp(), env: { MORPHE_MODEL: "fake/prompt" } }).out;
  assert.match(prompt, /timeout_s defaults to 7;/, "morphe's own files see your config.ts");
});

test("morphe's own skills, such as morph, are listed everywhere; yours or the project's win a name clash", () => {
  const run = { home: home(), cwd: tmp(), env: { MORPHE_MODEL: "fake/prompt" } };
  const bundled = path.join(import.meta.dirname, "..", "skills", "morph", "SKILL.md");
  assert.ok(morphe(["-p", "x"], run).out.includes(`- morph: Reshape morphe itself`), "listed");
  assert.ok(morphe(["-p", "x"], run).out.includes(`(${bundled})`), "with its path in morphe's skills/");
  write(run.home, { ".agents/skills/morph/SKILL.md": "---\ndescription: my own morph\n---\n" });
  assert.match(morphe(["-p", "x"], run).out, /- morph: my own morph \(/);
});

test("AGENTS.md and skills: yours always, the project's only once trusted", () => {
  const h = write(home(), {
    ".agents/AGENTS.md": "global rules",
    ".agents/skills/g/SKILL.md": "---\nname: g\ndescription: >-\n  a global\n  skill\n---\nbody",
    ".agents/skills/g/templates/SKILL.md": "---\nname: inner\ndescription: part of g, not a skill\n---\n",
    ".agents/skills/team/review/SKILL.md": "---\ndescription: grouped\n---\n",
    ".agents/skills/m/SKILL.md": "---\nname: m\ndescription: mine\ndisable-model-invocation: true\n---\nMANUAL BODY",
  });
  const cwd = write(tmp(), { "AGENTS.md": "project rules", ".agents/skills/p/SKILL.md": "---\ndescription: 'the project skill'\n---\n" });
  const run = { home: h, cwd, env: { MORPHE_MODEL: "fake/prompt" } };
  assert.equal(morphe(["-p", "x"], run).code, 2);
  const trusted = morphe(["-p", "x"], { ...run, env: { ...run.env, MORPHE_TRUST: "1" } }).out;
  assert.match(trusted, /global rules[\s\S]*project rules/);
  assert.match(trusted, /- g: a global skill \(/);
  assert.match(trusted, /- p: the project skill \(/);
  assert.match(trusted, /- review: grouped \(/, "folders can group skills");
  assert.doesNotMatch(trusted, /- inner:/, "a skill's own folders aren't searched for skills");
  assert.doesNotMatch(trusted, /- m:/, "a skill only you can load isn't listed");
  const elsewhere = morphe(["-p", "x"], { ...run, cwd: tmp() }).out;
  assert.match(elsewhere, /global rules/);
  assert.doesNotMatch(elsewhere, /project rules|- p:/);
  const manual = morphe(["-p", "/skill:m now"], { ...run, cwd: tmp(), env: { MORPHE_MODEL: "fake/echo" } });
  assert.match(manual.out, /MANUAL BODY\n<\/skill>\n\nnow/, "but /skill: loads it");
});
