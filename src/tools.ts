/**
 * MCP tool handlers — analyze_text, analyze_repo_slice, analyze_git_diff, get_trajectory.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import type { RLMConfig, Profile } from "./config.js";
import { PROFILE_SETTINGS, HARD_OUTPUT_CHARS, VERBOSE_OUTPUT_CHARS, MIN_CONTEXT_CHARS } from "./config.js";
import { RLMEngine } from "./engine.js";
import { discoverFiles, formatFilesAsContext } from "./file-loader.js";
import type {
  RLMResult, UsageInfo, AnalyzeTextResult,
  AnalyzeRepoResult, AnalyzeDiffResult, TrajectoryInfo,
} from "./types.js";

// ── Helpers ──────────────────────────────────────────────────────────

function makeUsage(r: RLMResult): UsageInfo {
  return {
    total_input_tokens: r.usage.inputTokens,
    total_output_tokens: r.usage.outputTokens,
    total_cost: null,
    execution_time_ms: r.totalDurationMs,
    llm_calls: r.usage.totalCalls,
  };
}

function tryParseJSON(raw: string): Record<string, unknown> {
  try { return JSON.parse(raw); } catch { /* ignore */ }
  // Try to extract JSON from markdown fences
  const match = raw.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
  if (match) {
    try { return JSON.parse(match[1].trim()); } catch { /* ignore */ }
  }
  return { summary: raw };
}

function truncate(obj: unknown, limit: number): string {
  const raw = JSON.stringify(obj, null, 2);
  if (raw.length <= limit) return raw;
  return raw.slice(0, limit - 40) + '\n... [truncated to fit limit]';
}

function serialize(result: unknown, verbose: boolean): string {
  const limit = verbose ? VERBOSE_OUTPUT_CHARS : HARD_OUTPUT_CHARS;
  return truncate(result, limit);
}

function engine(config: RLMConfig, profile: Profile): RLMEngine {
  return new RLMEngine(config, profile);
}

// ── analyze_text ─────────────────────────────────────────────────────

const TEXT_Q = (q: string) =>
  `Analyze the provided text and return a JSON object:\n{"summary":"concise summary (2-5 sentences)","key_findings":["..."],"warnings":["..."],"suggested_next_actions":["..."]}\n\nQuestion: ${q}\n\nReturn ONLY valid JSON.`;

export function analyzeText(
  config: RLMConfig, question: string, text: string, profile: Profile = "balanced", verbose = false, rootPrompt?: string,
): string {
  if (text.length < MIN_CONTEXT_CHARS) {
    return serialize({
      summary: `Context is ${(text.length / 1000).toFixed(0)}K chars (~${Math.ceil(text.length / 4).toLocaleString()} tokens). ` +
        `RLM is designed for large contexts (>${(MIN_CONTEXT_CHARS / 1000).toFixed(0)}K chars). ` +
        `For this size, use Claude directly — it will be faster and more accurate. ` +
        `Set RLM_MIN_CONTEXT_CHARS=0 to override.`,
      key_findings: [],
      warnings: ["Context below RLM minimum threshold"],
      usage: { total_input_tokens: 0, total_output_tokens: 0, total_cost: null, execution_time_ms: 0, llm_calls: 0 },
      trajectory_id: "",
      suggested_next_actions: ["Use Claude directly for this analysis"],
    } satisfies AnalyzeTextResult, verbose);
  }

  const r = engine(config, profile).run(TEXT_Q(question), text, rootPrompt);

  if (r.error) {
    const out: AnalyzeTextResult = {
      summary: `Error: ${r.error}`, key_findings: [], warnings: [r.error],
      usage: makeUsage(r), trajectory_id: r.trajectoryId, suggested_next_actions: [],
    };
    return serialize(out, verbose);
  }

  const parsed = tryParseJSON(r.answer);
  const out: AnalyzeTextResult = {
    summary: String(parsed.summary ?? r.answer.slice(0, 2000)),
    key_findings: (parsed.key_findings ?? []) as string[],
    warnings: (parsed.warnings ?? []) as string[],
    usage: makeUsage(r),
    trajectory_id: r.trajectoryId,
    suggested_next_actions: (parsed.suggested_next_actions ?? []) as string[],
  };
  return serialize(out, verbose);
}

// ── analyze_repo_slice ───────────────────────────────────────────────

const REPO_Q = (q: string, count: number, manifest: string) =>
  `Analyze the repository files and return a JSON object:\n{"summary":"concise (2-5 sentences)","relevant_files":["path1",...],"evidence":[{"path":"file","relevance":"why","excerpt":"snippet"}],"gaps":["what couldn't be determined"]}\n\nQuestion: ${q}\n\nFiles loaded (${count}):\n${manifest}\n\nReturn ONLY valid JSON.`;

export function analyzeRepoSlice(
  config: RLMConfig, question: string,
  includeGlobs?: string[], excludeGlobs?: string[],
  maxFiles?: number, maxTotalBytes?: number,
  profile: Profile = "balanced", verbose = false, rootPrompt?: string,
): string {
  const root = process.cwd();
  const files = discoverFiles(
    root, includeGlobs || ["**/*"], excludeGlobs || [],
    maxFiles ?? config.maxFiles, maxTotalBytes ?? config.maxTotalBytes,
  );

  if (files.length === 0) {
    const out: AnalyzeRepoResult = {
      summary: "No files matched the provided glob patterns.",
      relevant_files: [], evidence: [], gaps: ["No files found."],
      usage: { total_input_tokens: 0, total_output_tokens: 0, total_cost: null, execution_time_ms: 0, llm_calls: 0 },
      trajectory_id: "",
    };
    return serialize(out, verbose);
  }

  const context = formatFilesAsContext(files);

  if (context.length < MIN_CONTEXT_CHARS) {
    return serialize({
      summary: `Repository slice is ${(context.length / 1000).toFixed(0)}K chars (${files.length} files). ` +
        `RLM is designed for large contexts (>${(MIN_CONTEXT_CHARS / 1000).toFixed(0)}K chars). ` +
        `For this size, use Claude's built-in file reading — it will be faster and more accurate. ` +
        `Set RLM_MIN_CONTEXT_CHARS=0 to override.`,
      relevant_files: files.map((f) => f.path),
      evidence: [],
      gaps: ["Context below RLM minimum threshold"],
      usage: { total_input_tokens: 0, total_output_tokens: 0, total_cost: null, execution_time_ms: 0, llm_calls: 0 },
      trajectory_id: "",
    } satisfies AnalyzeRepoResult, verbose);
  }

  const manifest = files.map((f) => `- ${f.path} (${f.size}B)`).join("\n");
  const r = engine(config, profile).run(REPO_Q(question, files.length, manifest), context, rootPrompt);

  if (r.error) {
    const out: AnalyzeRepoResult = {
      summary: `Error: ${r.error}`, relevant_files: [], evidence: [],
      gaps: [r.error], usage: makeUsage(r), trajectory_id: r.trajectoryId,
    };
    return serialize(out, verbose);
  }

  const parsed = tryParseJSON(r.answer);
  const evidence = ((parsed.evidence ?? []) as Array<Record<string, string>>)
    .slice(0, 10)
    .map((e) => ({
      path: e.path ?? "", relevance: e.relevance ?? "",
      excerpt: (e.excerpt ?? "").slice(0, 500),
    }));

  const out: AnalyzeRepoResult = {
    summary: String(parsed.summary ?? r.answer.slice(0, 2000)),
    relevant_files: (parsed.relevant_files ?? files.slice(0, 20).map((f) => f.path)) as string[],
    evidence, gaps: (parsed.gaps ?? []) as string[],
    usage: makeUsage(r), trajectory_id: r.trajectoryId,
  };
  return serialize(out, verbose);
}

// ── analyze_git_diff ─────────────────────────────────────────────────

const DIFF_Q = (q: string, base: string, head: string) =>
  `Analyze the git diff and return a JSON object:\n{"summary":"concise (2-5 sentences)","risk_areas":[{"file":"path","description":"risk","severity":"low|medium|high|critical"}],"test_implications":["..."],"files_to_review":["..."]}\n\nQuestion: ${q}\nBase: ${base} -> Head: ${head}\n\nReturn ONLY valid JSON.`;

export function analyzeGitDiff(
  config: RLMConfig, baseRef: string, headRef: string,
  question = "Review this diff for risks, bugs, and test implications.",
  profile: Profile = "balanced", verbose = false,
): string {
  const result = spawnSync("git", ["diff", `${baseRef}...${headRef}`], {
    encoding: "utf-8", timeout: 30_000, maxBuffer: 10 * 1024 * 1024,
  });

  if (result.error || result.status !== 0) {
    const msg = result.error?.message ?? (result.stderr?.trim() || `git diff failed (exit ${result.status})`);
    const out: AnalyzeDiffResult = {
      summary: msg, risk_areas: [], test_implications: [], files_to_review: [],
      usage: { total_input_tokens: 0, total_output_tokens: 0, total_cost: null, execution_time_ms: 0, llm_calls: 0 },
      trajectory_id: "",
    };
    return serialize(out, verbose);
  }

  const diffContent = result.stdout?.trim() ?? "";

  if (!diffContent) {
    const out: AnalyzeDiffResult = {
      summary: `No diff between ${baseRef} and ${headRef}.`, risk_areas: [], test_implications: [], files_to_review: [],
      usage: { total_input_tokens: 0, total_output_tokens: 0, total_cost: null, execution_time_ms: 0, llm_calls: 0 },
      trajectory_id: "",
    };
    return serialize(out, verbose);
  }

  if (diffContent.length < MIN_CONTEXT_CHARS) {
    return serialize({
      summary: `Diff is ${(diffContent.length / 1000).toFixed(0)}K chars. ` +
        `RLM is designed for large diffs (>${(MIN_CONTEXT_CHARS / 1000).toFixed(0)}K chars). ` +
        `For this size, use Claude directly. Set RLM_MIN_CONTEXT_CHARS=0 to override.`,
      risk_areas: [], test_implications: [], files_to_review: [],
      usage: { total_input_tokens: 0, total_output_tokens: 0, total_cost: null, execution_time_ms: 0, llm_calls: 0 },
      trajectory_id: "",
    } satisfies AnalyzeDiffResult, verbose);
  }

  const r = engine(config, profile).run(DIFF_Q(question, baseRef, headRef), diffContent);

  if (r.error) {
    const out: AnalyzeDiffResult = {
      summary: `Error: ${r.error}`, risk_areas: [], test_implications: [],
      files_to_review: [], usage: makeUsage(r), trajectory_id: r.trajectoryId,
    };
    return serialize(out, verbose);
  }

  const parsed = tryParseJSON(r.answer);
  const riskAreas = ((parsed.risk_areas ?? []) as Array<Record<string, string>>)
    .slice(0, 10)
    .map((ra) => ({ file: ra.file ?? "", description: ra.description ?? "", severity: ra.severity ?? "medium" }));

  const out: AnalyzeDiffResult = {
    summary: String(parsed.summary ?? r.answer.slice(0, 2000)),
    risk_areas: riskAreas,
    test_implications: (parsed.test_implications ?? []) as string[],
    files_to_review: (parsed.files_to_review ?? []) as string[],
    usage: makeUsage(r), trajectory_id: r.trajectoryId,
  };
  return serialize(out, verbose);
}

// ── get_trajectory ───────────────────────────────────────────────────

const TRAJECTORY_ID_RE = /^rlm-[0-9a-f]{12}$/;

export function getTrajectory(config: RLMConfig, trajectoryId: string, verbose = false): string {
  // Validate trajectory ID format to prevent path traversal
  if (!TRAJECTORY_ID_RE.test(trajectoryId)) {
    return serialize({ trajectory_id: trajectoryId, summary: `Invalid trajectory ID format: ${trajectoryId}`, iterations: 0, log_path: "" } satisfies TrajectoryInfo, verbose);
  }

  const logPath = path.join(config.logDir, `${trajectoryId}.jsonl`);
  if (!fs.existsSync(logPath)) {
    return serialize({ trajectory_id: trajectoryId, summary: `Not found: ${trajectoryId}`, iterations: 0, log_path: "" } satisfies TrajectoryInfo, verbose);
  }

  const lines = fs.readFileSync(logPath, "utf-8").split("\n").filter(Boolean);
  let meta: Record<string, unknown> = {};
  const iterations: Array<Record<string, unknown>> = [];

  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (entry.type === "metadata") meta = entry;
      else if (entry.type === "iteration") iterations.push(entry);
    } catch { /* skip bad lines */ }
  }

  const previews = iterations.slice(0, 5).map((it) =>
    `Iteration ${it.index}: ${String(it.responsePreview ?? "").slice(0, 200)}`
  );

  const summary = [
    `RLM run: ${iterations.length} iterations, ${meta.total_calls ?? 0} LLM calls, ${meta.input_tokens ?? 0}+${meta.output_tokens ?? 0} tokens.`,
    ...previews,
  ].join("\n");

  const out: TrajectoryInfo = { trajectory_id: trajectoryId, summary, iterations: iterations.length, log_path: logPath };
  return serialize(out, verbose);
}
