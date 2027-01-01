#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HELP = `Usage: ai-fsd [install|uninstall] [options]

  install      Copy the skills to ~/.claude/skills (default). Also updates them.
  uninstall    Remove the skills that this tool installed.

  --project    Use .claude/skills in the current folder instead
  --dir <path> Use another skills folder
  --force      Replace skills of the same name that this tool did not install.
               The old ones are moved to a backup folder.
  --help       Show this text`;

// Version 1.0.0 wrote this name. A new one would stop its installs from updating.
const MARKER = ".full-stack-development";
const source = fileURLToPath(new URL("../skills/", import.meta.url));
const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function fail(message) {
  console.error(message);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: "boolean" },
      dir: { type: "string" },
      force: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
} catch (error) {
  fail(`${error.message}\n\n${HELP}`);
}
const { values: options, positionals } = args;
const command = positionals[0] ?? "install";

if (options.help) {
  console.log(HELP);
  process.exit(0);
}
if (positionals.length > 1 || !["install", "uninstall"].includes(command)) fail(HELP);
if (options.dir === "") fail("--dir needs a path.");

const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const target = path.resolve(options.dir ?? path.join(options.project ? ".claude" : home, "skills"));

const skills = fs
  .readdirSync(source, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => {
    const to = path.join(target, name);
    const stat = fs.lstatSync(to, { throwIfNoEntry: false });
    // A symlink is never ours, even if it leads to a folder with a marker
    const ours = Boolean(stat?.isDirectory()) && fs.existsSync(path.join(to, MARKER));
    return { name, to, exists: Boolean(stat), ours };
  });

if (command === "uninstall") {
  for (const { name, to, ours } of skills) {
    if (ours) fs.rmSync(to, { recursive: true });
    console.log(ours ? `Removed ${name}` : `Skipped ${name}: not installed by this tool`);
  }
  process.exit(0);
}

const foreign = skills.filter((skill) => skill.exists && !skill.ours);
if (foreign.length > 0 && !options.force) {
  fail(
    `These already exist in ${target} and were not installed by this tool:\n` +
      foreign.map(({ name }) => `  ${name}`).join("\n") +
      "\nNothing was changed. Use --force to replace them. The old ones are kept in a backup folder.",
  );
}

fs.mkdirSync(target, { recursive: true });
if (foreign.length > 0) {
  // Outside the skills folder, so that Claude does not load the old copies
  const backup = `${target}-backup-${Date.now()}`;
  fs.mkdirSync(backup);
  for (const { name, to } of foreign) fs.renameSync(to, path.join(backup, name));
  console.log(`Moved the old skills to ${backup}`);
}
for (const { name, to } of skills) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(path.join(source, name), to, { recursive: true });
  fs.writeFileSync(path.join(to, MARKER), `${version}\n`);
  console.log(`Installed ${name}`);
}
console.log(`\nVersion ${version} is in ${target}\nStart a new Claude Code session, then type /${skills[0].name}`);
