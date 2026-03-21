/**
 * Claude Code CLI wrapper for LLM calls.
 * Uses `claude -p` with CLAUDECODE env var removed to allow nested calls.
 */

import { spawnSync } from "node:child_process";
import type { LLMUsage } from "./types.js";

export class ClaudeCLI {
  readonly model: string;
  readonly timeoutMs: number;
  readonly usage: LLMUsage = { inputTokens: 0, outputTokens: 0, totalCalls: 0 };
  private env: Record<string, string>;

  constructor(model: string, timeoutMs = 120_000) {
    this.model = model;
    this.timeoutMs = timeoutMs;
    // Remove CLAUDECODE to allow nested CLI calls from within Claude Code
    this.env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => k !== "CLAUDECODE")
    ) as Record<string, string>;
  }

  query(prompt: string): string {
    const result = spawnSync(
      "claude",
      ["-p", "--output-format", "json", "--model", this.model],
      {
        input: prompt,
        encoding: "utf-8",
        timeout: this.timeoutMs,
        env: this.env,
        maxBuffer: 10 * 1024 * 1024, // 10 MB
      }
    );

    if (result.error) {
      throw new Error(`claude CLI error: ${result.error.message}`);
    }
    if (result.status === null || result.status !== 0) {
      const detail = result.signal
        ? `killed by signal ${result.signal}`
        : `exit ${result.status}: ${(result.stderr || "").slice(0, 300)}`;
      throw new Error(`claude CLI ${detail}`);
    }

    const { text, usage } = this.parseResponse(result.stdout || "");
    this.usage.totalCalls++;
    this.usage.inputTokens += usage.inputTokens;
    this.usage.outputTokens += usage.outputTokens;
    return text;
  }

  queryBatched(prompts: string[]): string[] {
    // Sequential for now — Node.js spawnSync is blocking
    // Could use worker_threads for true parallelism if needed
    return prompts.map((p) => this.query(p));
  }

  private parseResponse(raw: string): { text: string; usage: { inputTokens: number; outputTokens: number } } {
    const usage = { inputTokens: 0, outputTokens: 0 };

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw);
    } catch {
      return { text: raw.trim(), usage };
    }

    let content = (data.result ?? data.content ?? data.text ?? "") as string | unknown[];
    if (Array.isArray(content)) {
      content = content
        .map((b) => (typeof b === "object" && b !== null && "text" in b ? (b as { text: string }).text : String(b)))
        .join("\n");
    }

    const rawUsage = (data.usage ?? {}) as Record<string, number>;
    usage.inputTokens = rawUsage.input_tokens ?? 0;
    usage.outputTokens = rawUsage.output_tokens ?? 0;

    return { text: String(content), usage };
  }
}
