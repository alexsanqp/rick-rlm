/**
 * Configuration from environment variables.
 * No API key needed — uses Claude Code CLI.
 */

import path from "node:path";

export interface RLMConfig {
  model: string;
  maxIterations: number;
  maxTimeout: number;
  llmTimeout: number;
  maxFiles: number;
  maxTotalBytes: number;
  maxDepth: number;
  logDir: string;
  compactionThreshold: number; // 0-1, fraction of estimated context budget
}

export type Profile = "fast" | "balanced" | "deep";

export const PROFILE_SETTINGS: Record<Profile, { maxIterations: number; maxTimeout: number }> = {
  fast: { maxIterations: 5, maxTimeout: 60_000 },
  balanced: { maxIterations: 15, maxTimeout: 180_000 },
  deep: { maxIterations: 30, maxTimeout: 300_000 },
};

// Output size limits (chars, ~4 chars per token)
export const TARGET_OUTPUT_CHARS = 16_000;
export const HARD_OUTPUT_CHARS = 32_000;
export const VERBOSE_OUTPUT_CHARS = 100_000;

// Minimum context size (chars) for RLM to be worthwhile.
// Below this threshold, Direct Claude handles it better and faster.
// 500K chars ≈ 125K tokens. Configurable via env.
export const MIN_CONTEXT_CHARS = parseInt(
  process.env.RLM_MIN_CONTEXT_CHARS || "500000", 10,
);

export function loadConfig(): RLMConfig {
  const pluginData = process.env.RLM_PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA || "";
  const logDir = path.resolve(pluginData ? `${pluginData}/logs` : "./logs");

  return {
    model: process.env.RLM_MODEL || "claude-sonnet-4-20250514",
    maxIterations: parseInt(process.env.RLM_MAX_ITERATIONS || "15", 10),
    maxTimeout: parseInt(process.env.RLM_MAX_TIMEOUT || "180000", 10),
    llmTimeout: parseInt(process.env.RLM_LLM_TIMEOUT || "180000", 10),
    maxFiles: parseInt(process.env.RLM_MAX_FILES || "100", 10),
    maxTotalBytes: parseInt(process.env.RLM_MAX_TOTAL_BYTES || "2000000", 10),
    maxDepth: parseInt(process.env.RLM_MAX_DEPTH || "1", 10),
    logDir,
    compactionThreshold: parseFloat(process.env.RLM_COMPACTION_THRESHOLD || "0.85"),
  };
}
