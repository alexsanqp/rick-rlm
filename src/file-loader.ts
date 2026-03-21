/**
 * File discovery and loading for repository analysis.
 * Uses glob patterns with budget constraints (max files, max bytes).
 */

import fs from "node:fs";
import path from "node:path";

export interface LoadedFile {
  path: string;
  content: string;
  size: number;
}

const DEFAULT_EXCLUDES = new Set([
  ".git", "node_modules", "__pycache__", ".venv", "venv",
  "dist", "build", ".next", ".nuxt", "coverage", ".cache",
]);

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp",
  ".woff", ".woff2", ".ttf", ".eot",
  ".zip", ".gz", ".tar", ".rar", ".7z",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".wasm",
  ".mp3", ".mp4", ".avi", ".mov", ".pdf",
  ".pyc",
]);

/** Simple glob-like matcher supporting ** and * */
function matchGlob(filePath: string, pattern: string): boolean {
  // Replace **/ with a pattern that matches zero or more path segments
  const regex = pattern
    .replace(/\./g, "\\.")
    .replace(/\*\*\//g, "(.*\\/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${regex}$`).test(filePath);
}

function shouldExcludeDir(name: string): boolean {
  return DEFAULT_EXCLUDES.has(name) || name.startsWith(".");
}

function isBinaryFile(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  if (base.endsWith(".min.js") || base.endsWith(".min.css")) return true;
  if (base === "package-lock.json" || base.endsWith(".lock")) return true;
  const ext = path.extname(filePath).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

export function discoverFiles(
  root: string,
  includeGlobs: string[] = ["**/*"],
  excludeGlobs: string[] = [],
  maxFiles = 100,
  maxTotalBytes = 2_000_000,
): LoadedFile[] {
  const rootResolved = path.resolve(root);
  const files: LoadedFile[] = [];
  let totalBytes = 0;

  function walk(dir: string): void {
    if (files.length >= maxFiles) return;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= maxFiles) return;

      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(rootResolved, fullPath).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        if (!shouldExcludeDir(entry.name)) walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (isBinaryFile(entry.name)) continue;

      // Check exclude patterns
      if (excludeGlobs.some((g) => matchGlob(relPath, g))) continue;

      // Check include patterns
      if (!includeGlobs.some((g) => matchGlob(relPath, g))) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }

      if (totalBytes + stat.size > maxTotalBytes) continue;

      let content: string;
      try {
        content = fs.readFileSync(fullPath, "utf-8");
      } catch {
        continue;
      }

      files.push({ path: relPath, content, size: stat.size });
      totalBytes += stat.size;
    }
  }

  walk(rootResolved);
  return files;
}

export function formatFilesAsContext(files: LoadedFile[]): string {
  return files
    .map((f) => `=== FILE: ${f.path} (${f.size} bytes) ===\n${f.content}`)
    .join("\n\n");
}
