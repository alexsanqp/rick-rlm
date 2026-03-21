/**
 * Bootstrap script for the RLM plugin.
 * Runs on SessionStart to ensure dependencies are installed and TypeScript is compiled.
 */

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = process.env.CLAUDE_PLUGIN_ROOT || path.resolve(__dirname, "..");
const distIndex = path.join(root, "dist", "index.js");
const nodeModules = path.join(root, "node_modules");

function run(command, args) {
  try {
    execFileSync(command, args, {
      cwd: root,
      stdio: "pipe",
      timeout: 90_000,
      // On Windows, npm/npx are .cmd scripts — need shell to resolve them
      shell: process.platform === "win32",
    });
  } catch (err) {
    process.stderr.write(`[rlm-bootstrap] ${command} ${args.join(" ")} failed: ${err.message}\n`);
    process.exit(1);
  }
}

// Install dependencies if missing
if (!fs.existsSync(nodeModules)) {
  process.stderr.write("[rlm-bootstrap] Installing dependencies...\n");
  run("npm", ["install", "--no-audit", "--no-fund"]);
}

// Build TypeScript if dist is missing
if (!fs.existsSync(distIndex)) {
  process.stderr.write("[rlm-bootstrap] Building TypeScript...\n");
  run("npm", ["run", "build"]);
}

process.stderr.write("[rlm-bootstrap] Ready.\n");
