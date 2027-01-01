import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const names = fs.readdirSync(path.join(root, "skills")).filter((name) => !name.startsWith("."));

function setup(t) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), "fsd-"));
  t.after(() => fs.rmSync(config, { recursive: true }));
  const run = (...args) =>
    spawnSync(process.execPath, [path.join(root, "bin/cli.js"), ...args], {
      cwd: config,
      encoding: "utf8",
      env: { ...process.env, CLAUDE_CONFIG_DIR: config },
    });
  return { config, skills: path.join(config, "skills"), run };
}

test("every skill has a valid name and description", () => {
  assert.ok(names.length > 0);
  for (const name of names) {
    const text = fs.readFileSync(path.join(root, "skills", name, "SKILL.md"), "utf8");
    const header = text.match(/^---\n(.*?)\n---\n/s)?.[1] ?? "";
    assert.match(header, new RegExp(`^name: ${name}$`, "m"));
    const description = header.match(/^description: (.+)$/m)?.[1] ?? "";
    assert.ok(description.length > 20 && description.length <= 1024);
  }
});

test("the index names every reference file, and every named file exists", () => {
  for (const name of names) {
    const skill = path.join(root, "skills", name);
    const index = fs.readFileSync(path.join(skill, "SKILL.md"), "utf8");
    for (const file of fs.readdirSync(path.join(skill, "references"))) assert.ok(index.includes(`references/${file}`), `${name}: ${file}`);
    for (const [file] of index.matchAll(/\b(?:references|scripts|data)\/[\w-]+\.\w+/g)) assert.ok(fs.existsSync(path.join(skill, file)), `${name}: ${file}`);
  }
});

test("the search tool is the same in three skills and finds a section", (t) => {
  const tool = (name) => path.join(root, "skills", `${name}-engineering`, "scripts/search.py");
  const text = fs.readFileSync(tool("backend"), "utf8");
  assert.equal(fs.readFileSync(tool("frontend"), "utf8"), text);
  assert.equal(fs.readFileSync(tool("docker"), "utf8"), text);
  const result = spawnSync("python3", ["-B", tool("docker"), "healthcheck"], { encoding: "utf8" });
  if (result.error) return t.skip("Python 3 is not installed");
  assert.match(result.stdout, /references\/standards\.md:\d+-\d+ {2}Standard 4/);
});

test("the version is the same in both manifests", () => {
  const version = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8")).version;
  assert.equal(version("package.json"), version(".claude-plugin/plugin.json"));
});

test("install, update, and uninstall", (t) => {
  const { skills, run } = setup(t);
  assert.equal(run().status, 0);
  const old = path.join(skills, names[0], "old-file.md");
  fs.writeFileSync(old, "");
  fs.mkdirSync(path.join(skills, "other-skill"));
  assert.equal(run("install").status, 0);
  assert.equal(fs.existsSync(old), false);
  for (const name of names) assert.ok(fs.existsSync(path.join(skills, name, "SKILL.md")));
  assert.equal(run("uninstall").status, 0);
  assert.deepEqual(fs.readdirSync(skills), ["other-skill"]);
});

test("a skill of the user is not touched without --force", (t) => {
  const { config, skills, run } = setup(t);
  const mine = path.join(skills, names[1]);
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, "SKILL.md"), "mine");
  assert.equal(run().status, 1);
  assert.deepEqual(fs.readdirSync(skills), [names[1]]);
  run("uninstall");
  assert.equal(fs.readFileSync(path.join(mine, "SKILL.md"), "utf8"), "mine");
  assert.equal(run("--force").status, 0);
  const backup = fs.readdirSync(config).find((name) => name.startsWith("skills-backup-"));
  assert.equal(fs.readFileSync(path.join(config, backup, names[1], "SKILL.md"), "utf8"), "mine");
});

test("a linked skill folder is never written through", { skip: process.platform === "win32" }, (t) => {
  const { config, skills, run } = setup(t);
  const master = path.join(config, "master");
  fs.mkdirSync(master);
  fs.writeFileSync(path.join(master, ".full-stack-development"), "");
  fs.mkdirSync(skills);
  fs.symlinkSync(master, path.join(skills, names[0]));
  assert.equal(run().status, 1);
  assert.equal(run("--force").status, 0);
  assert.deepEqual(fs.readdirSync(master), [".full-stack-development"]);
});

test("--project, --dir, and wrong arguments", (t) => {
  const { config, run } = setup(t);
  assert.equal(run("--project").status, 0);
  assert.ok(fs.existsSync(path.join(config, ".claude/skills", names[0], "SKILL.md")));
  assert.equal(run("--dir", "custom").status, 0);
  assert.ok(fs.existsSync(path.join(config, "custom", names[0], "SKILL.md")));
  assert.equal(run("--wrong").status, 1);
  assert.equal(run("remove").status, 1);
  assert.equal(run("--dir=").status, 1);
});
