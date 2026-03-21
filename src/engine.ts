/**
 * RLM Engine — the core iterative REPL loop.
 *
 * Algorithm (from arxiv.org/abs/2512.24601):
 * 1. Context is loaded into a REPL variable (never in the LLM prompt directly)
 * 2. LLM generates JavaScript code in ```repl blocks
 * 3. Code runs in a sandboxed VM with llm_query/rlm_query available
 * 4. Execution results are fed back as the next turn
 * 5. Repeats until FINAL() is called or max iterations reached
 * 6. Compaction summarizes history when it grows too large
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { RLMConfig, Profile } from "./config.js";
import { PROFILE_SETTINGS } from "./config.js";
import { ClaudeCLI } from "./llm.js";
import { REPL } from "./repl.js";
import type { RLMResult, Iteration } from "./types.js";

// ── System prompt ────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are tasked with answering a query using an interactive JavaScript REPL environment that can recursively query sub-LLMs.

The REPL provides:
1. \`context\` — variable containing the data to analyze. Check it first via \`console.log(context.slice(0, 500))\`.
2. \`llm_query(prompt)\` — single LLM completion. Fast, use for extraction/summarization/Q&A on text chunks. Returns string.
3. \`llm_query_batched(prompts)\` — parallel LLM calls. Returns string[] in same order. Much faster for independent questions.
4. \`rlm_query(prompt, context)\` — recursive sub-call: spawns a new RLM with its own REPL and iteration loop. Use for complex sub-tasks that need multi-step reasoning. Returns string.
5. \`rlm_query_batched([{prompt, context}, ...])\` — parallel recursive calls. Returns string[].
6. \`FINAL(value)\` — **you MUST call this** to provide your final answer. The loop ends here.
7. \`FINAL_VAR(name)\` — return a REPL variable as the final answer.
8. \`SHOW_VARS()\` — list all variables you've created.
9. \`console.log()\` — output visible in the next iteration.

Write code in \`\`\`repl blocks:
\`\`\`repl
console.log(context.length);
console.log(context.slice(0, 200));
\`\`\`

**Strategy:**
- Peek at context first (length, structure, first/last N chars)
- Use regex or string methods to grep for relevant sections
- Break large problems: chunk context, map llm_query_batched over chunks, aggregate
- Use rlm_query for sub-tasks that need their own iterative reasoning
- Call FINAL() when done — do NOT just write the answer in text

**Important:** FINAL() is the ONLY way to return your answer. Text outside code blocks is ignored for the final result.`;

// ── Code block parser ────────────────────────────────────────────────

const CODE_BLOCK_RE = /```repl\s*\n([\s\S]*?)\n```/g;
function findInlineFinal(text: string): string | null {
  // Remove code blocks first so we only look at prose
  const cleaned = text.replace(/```[\s\S]*?```/g, "");
  // Find FINAL(...) with balanced parentheses
  const idx = cleaned.indexOf("FINAL(");
  if (idx === -1) return null;
  let depth = 0;
  let start = idx + 6; // after "FINAL("
  for (let i = start; i < cleaned.length; i++) {
    if (cleaned[i] === "(") depth++;
    else if (cleaned[i] === ")") {
      if (depth === 0) {
        const val = cleaned.slice(start, i).trim();
        // Strip surrounding quotes if present
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          return val.slice(1, -1);
        }
        return val;
      }
      depth--;
    }
  }
  return null;
}

function extractCodeBlocks(text: string): string[] {
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  CODE_BLOCK_RE.lastIndex = 0;
  while ((match = CODE_BLOCK_RE.exec(text)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}

function formatREPLOutput(stdout: string, stderr: string): string {
  const parts: string[] = [];
  if (stdout) parts.push(stdout);
  if (stderr) parts.push(`[stderr] ${stderr}`);
  return parts.join("\n") || "[no output]";
}

// ── Engine ────────────────────────────────────────────────────────────

export class RLMEngine {
  private readonly config: RLMConfig;
  private readonly profile: Profile;
  private readonly depth: number;

  constructor(config: RLMConfig, profile: Profile = "balanced", depth = 0) {
    this.config = config;
    this.profile = profile;
    this.depth = depth;
  }

  run(question: string, context: string, rootPrompt?: string): RLMResult {
    const id = `rlm-${crypto.randomBytes(6).toString("hex")}`;
    // Profile provides defaults; env config overrides if explicitly set
    const profileDefaults = PROFILE_SETTINGS[this.profile];
    const pcfg = {
      maxIterations: Math.min(this.config.maxIterations, profileDefaults.maxIterations),
      maxTimeout: Math.min(this.config.maxTimeout, profileDefaults.maxTimeout),
    };
    const cli = new ClaudeCLI(this.config.model, this.config.llmTimeout);

    // Build rlm_query for recursion (if depth allows)
    const canRecurse = this.depth < this.config.maxDepth;
    const rlmQueryFn = canRecurse
      ? (prompt: string, ctx: string) => {
          const sub = new RLMEngine(this.config, this.profile, this.depth + 1);
          const r = sub.run(prompt, ctx);
          cli.usage.totalCalls += r.usage.totalCalls;
          cli.usage.inputTokens += r.usage.inputTokens;
          cli.usage.outputTokens += r.usage.outputTokens;
          return r.answer;
        }
      : null;

    const rlmBatchedFn = canRecurse
      ? (items: Array<{ prompt: string; context: string }>) =>
          items.map((it) => rlmQueryFn!(it.prompt, it.context))
      : null;

    const repl = new REPL({
      context,
      llmQuery: (p) => cli.query(p),
      llmQueryBatched: (ps) => cli.queryBatched(ps),
      rlmQuery: rlmQueryFn,
      rlmQueryBatched: rlmBatchedFn,
    });

    const contextHint = `(available as \`context\` variable, ${context.length.toLocaleString()} chars)`;
    const rootHint = rootPrompt ? `\nReminder: ${rootPrompt}` : "";

    const messages: Array<{ role: string; content: string }> = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `## Context\n\n${contextHint}\n\n## Question\n\n${question}` },
    ];

    const trajectory: Iteration[] = [];
    let bestAnswer = "";
    let lastCompactionIter = -10; // allow compaction from the start
    const start = performance.now();

    try {
      for (let i = 0; i < pcfg.maxIterations; i++) {
        if (performance.now() - start >= pcfg.maxTimeout) break;

        // Compaction — with cooldown of 3 iterations between compactions
        const historyChars = messages.reduce((s, m) => s + m.content.length, 0);
        const charBudget = 400_000; // ~100k tokens
        if (historyChars > charBudget * this.config.compactionThreshold && i - lastCompactionIter >= 3) {
          this.compact(messages, cli);
          lastCompactionIter = i;
        }

        const iterStart = performance.now();
        const prompt = this.formatMessages(messages, rootHint);
        const response = cli.query(prompt);

        const codeBlocks = extractCodeBlocks(response);
        const replOutputs: string[] = [];
        let finalAnswer: string | null = null;

        for (const code of codeBlocks) {
          const result = repl.execute(code);
          let output = formatREPLOutput(result.stdout, result.stderr);
          if (output.length > 20_000) {
            output = output.slice(0, 20_000) + "\n... [truncated]";
          }
          replOutputs.push(output);
          if (result.finalAnswer !== null) {
            finalAnswer = result.finalAnswer;
            break;
          }
        }

        if (finalAnswer === null) finalAnswer = findInlineFinal(response);
        if (response.trim()) bestAnswer = response;

        trajectory.push({
          index: i + 1,
          responsePreview: response.slice(0, 2000),
          codeBlocks: codeBlocks.length,
          finalAnswer,
          durationMs: performance.now() - iterStart,
        });

        if (finalAnswer !== null) {
          this.saveTrajectory(id, trajectory, cli);
          return this.result(id, finalAnswer, trajectory, cli, start);
        }

        messages.push({ role: "assistant", content: response });
        messages.push({
          role: "user",
          content: replOutputs.length > 0
            ? `REPL results:\n\n${replOutputs.map((o, j) => `[Block ${j + 1}]\n${o}`).join("\n\n")}\n\nContinue. Call FINAL() when done.${rootHint}`
            : `No code executed. Write \`\`\`repl blocks, then call FINAL().${rootHint}`,
        });
      }
    } catch (err) {
      this.saveTrajectory(id, trajectory, cli);
      return this.result(id, bestAnswer || `Error: ${err}`, trajectory, cli, start, String(err));
    }

    this.saveTrajectory(id, trajectory, cli);
    return this.result(id, bestAnswer || "Max iterations reached.", trajectory, cli, start);
  }

  private compact(messages: Array<{ role: string; content: string }>, cli: ClaudeCLI): void {
    if (messages.length <= 5) return;
    const middle = messages.slice(2, -2);
    const summaryPrompt =
      "Summarize this conversation concisely, preserving ALL key findings, variable values, and intermediate results:\n\n" +
      middle.map((m) => `[${m.role}] ${m.content.slice(0, 10_000)}`).join("\n\n");
    try {
      const summary = cli.query(summaryPrompt);
      messages.splice(2, middle.length, {
        role: "user",
        content: `[Compacted history]\n${summary}\n\n[Continuing...]`,
      });
    } catch { /* non-critical */ }
  }

  private formatMessages(messages: Array<{ role: string; content: string }>, rootHint: string): string {
    const formatted = messages
      .map((m) =>
        m.role === "system" ? m.content :
        m.role === "user" ? `\n---\n${m.content}` :
        `\n[Previous response]\n${m.content}`
      )
      .join("\n");
    return rootHint ? formatted + `\n${rootHint}` : formatted;
  }

  private result(
    id: string, answer: string, trajectory: Iteration[],
    cli: ClaudeCLI, startTime: number, error: string | null = null,
  ): RLMResult {
    return {
      answer, iterations: trajectory.length,
      totalDurationMs: performance.now() - startTime,
      usage: { ...cli.usage }, trajectoryId: id, trajectory, error,
    };
  }

  private saveTrajectory(id: string, trajectory: Iteration[], cli: ClaudeCLI): void {
    if (!this.config.logDir) return;
    try {
      fs.mkdirSync(this.config.logDir, { recursive: true });
      const lines = [
        JSON.stringify({
          type: "metadata", trajectory_id: id, model: this.config.model, depth: this.depth,
          total_calls: cli.usage.totalCalls, input_tokens: cli.usage.inputTokens,
          output_tokens: cli.usage.outputTokens,
        }),
        ...trajectory.map((it) => JSON.stringify({ type: "iteration", ...it })),
      ];
      fs.writeFileSync(path.join(this.config.logDir, `${id}.jsonl`), lines.join("\n") + "\n", "utf-8");
    } catch { /* non-critical */ }
  }
}
