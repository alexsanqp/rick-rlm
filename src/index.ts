/**
 * RLM MCP Server — stdio transport for Claude Code.
 *
 * Lightweight implementation of Recursive Language Models (arxiv.org/abs/2512.24601).
 * Uses Claude Code CLI as the LLM backend. No API key required.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { loadConfig } from "./config.js";
import { analyzeText, analyzeRepoSlice, analyzeGitDiff, getTrajectory } from "./tools.js";

const config = loadConfig();
const server = new Server({ name: "rlm", version: "0.1.0" }, { capabilities: { tools: {} } });

// ── Tool definitions ─────────────────────────────────────────────────

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "analyze_text",
      description:
        "Analyze very large text (500K+ chars / 125K+ tokens) using RLM recursive inference with a sandboxed REPL loop. " +
        "Returns compact structured summary. Only use for content too large for direct analysis. " +
        "For smaller texts, use Claude directly — it's faster and more accurate.",
      inputSchema: {
        type: "object" as const,
        required: ["question", "text"],
        properties: {
          question: { type: "string", description: "Analysis question or task." },
          text: { type: "string", description: "Full text to analyze." },
          root_prompt: { type: "string", description: "Persistent reminder appended to every iteration (keeps LLM focused on the task)." },
          profile: { type: "string", enum: ["fast", "balanced", "deep"], default: "balanced" },
          verbose: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "analyze_repo_slice",
      description:
        "Analyze large repository slices (500K+ chars total) without loading them into Claude's context. " +
        "Discovers files via globs, analyzes with RLM REPL loop. Only use for very large codebases. " +
        "For smaller repos, use Claude's built-in file reading.",
      inputSchema: {
        type: "object" as const,
        required: ["question"],
        properties: {
          question: { type: "string", description: "Research question about the codebase." },
          root_prompt: { type: "string", description: "Persistent reminder appended to every iteration." },
          include_globs: { type: "array", items: { type: "string" }, default: ["**/*"] },
          exclude_globs: { type: "array", items: { type: "string" } },
          max_files: { type: "integer", default: 100 },
          max_total_bytes: { type: "integer", default: 2000000 },
          profile: { type: "string", enum: ["fast", "balanced", "deep"], default: "balanced" },
          verbose: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "analyze_git_diff",
      description:
        "Analyze a git diff between two refs using RLM. Returns risk areas, test implications, files to review.",
      inputSchema: {
        type: "object" as const,
        required: ["base_ref", "head_ref"],
        properties: {
          base_ref: { type: "string" },
          head_ref: { type: "string" },
          question: { type: "string", default: "Review this diff for risks, bugs, and test implications." },
          profile: { type: "string", enum: ["fast", "balanced", "deep"], default: "balanced" },
          verbose: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "get_trajectory",
      description: "Retrieve summary and log path of a previous RLM run by trajectory ID.",
      inputSchema: {
        type: "object" as const,
        required: ["trajectory_id"],
        properties: {
          trajectory_id: { type: "string" },
          verbose: { type: "boolean", default: false },
        },
      },
    },
  ],
}));

// ── Tool dispatch ────────────────────────────────────────────────────

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const a = (args ?? {}) as Record<string, unknown>;

  try {
    let result: string;

    // Validate required string parameters
    const requireStr = (key: string): string => {
      const val = a[key];
      if (val == null || typeof val !== "string" || !val.trim()) {
        throw new Error(`Missing or empty required parameter: "${key}"`);
      }
      return val;
    };

    switch (name) {
      case "analyze_text":
        result = analyzeText(config, requireStr("question"), requireStr("text"), (a.profile as "fast" | "balanced" | "deep") ?? "balanced", !!a.verbose, (a.root_prompt as string) || undefined);
        break;
      case "analyze_repo_slice":
        result = analyzeRepoSlice(config, requireStr("question"), a.include_globs as string[] | undefined, a.exclude_globs as string[] | undefined, a.max_files as number | undefined, a.max_total_bytes as number | undefined, (a.profile as "fast" | "balanced" | "deep") ?? "balanced", !!a.verbose, (a.root_prompt as string) || undefined);
        break;
      case "analyze_git_diff":
        result = analyzeGitDiff(config, requireStr("base_ref"), requireStr("head_ref"), (a.question as string) ?? "Review this diff for risks, bugs, and test implications.", (a.profile as "fast" | "balanced" | "deep") ?? "balanced", !!a.verbose);
        break;
      case "get_trajectory":
        result = getTrajectory(config, a.trajectory_id as string, !!a.verbose);
        break;
      default:
        result = JSON.stringify({ error: `Unknown tool: ${name}` });
    }

    return { content: [{ type: "text", text: result }] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { content: [{ type: "text", text: JSON.stringify({ error: msg }) }] };
  }
});

// ── Start ────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`[rlm-mcp] Server started (model=${config.model})\n`);
}

main().catch((err) => {
  process.stderr.write(`[rlm-mcp] Fatal: ${err}\n`);
  process.exit(1);
});
