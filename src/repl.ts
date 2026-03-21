/**
 * VM-sandboxed JavaScript REPL for RLM code execution.
 *
 * Uses Node.js `vm` module to create an isolated V8 context.
 * Host-context constructors (Array, Object, Promise, etc.) are NOT injected
 * to prevent sandbox escapes via the `.constructor.constructor` chain.
 * The VM context provides its own built-in globals automatically.
 *
 * Note: Node.js `vm` is not a full security boundary — it protects against
 * accidental access, not a determined attacker. The code executed here is
 * LLM-generated, not arbitrary user input.
 */

import vm from "node:vm";
import type { REPLResult } from "./types.js";

/** Thrown by FINAL()/FINAL_VAR() to halt VM execution immediately. */
class FinalSignal extends Error {
  constructor() { super("FINAL"); this.name = "FinalSignal"; }
}

export interface REPLOptions {
  /** The data to analyze — available as `context` in the REPL */
  context: string;
  /** Single LLM completion */
  llmQuery: (prompt: string) => string;
  /** Parallel LLM completions */
  llmQueryBatched: (prompts: string[]) => string[];
  /** Recursive RLM sub-call (optional, null if at max depth) */
  rlmQuery: ((prompt: string, ctx: string) => string) | null;
  /** Parallel recursive RLM sub-calls */
  rlmQueryBatched: ((items: Array<{ prompt: string; context: string }>) => string[]) | null;
  /** Code execution timeout in ms */
  timeoutMs?: number;
}

export class REPL {
  private vmContext: vm.Context;
  private stdout = "";
  private stderr = "";
  private finalAnswer: string | null = null;
  private userVars = new Set<string>();
  private readonly timeoutMs: number;
  private readonly reservedNames: Set<string>;

  constructor(options: REPLOptions) {
    this.timeoutMs = options.timeoutMs ?? 30_000;

    const self = this;

    // Only inject data and callable APIs — no host-context constructors.
    // The VM context automatically provides its own isolated Array, Object,
    // Map, Set, Promise, JSON, Math, Date, RegExp, String, Number, etc.
    // Injecting host-context versions would allow sandbox escapes via
    // Array.constructor.constructor("return process")().
    const sandbox: Record<string, unknown> = {
      // Data
      context: options.context,

      // LLM functions (sync — spawnSync under the hood)
      llm_query: (prompt: string) => options.llmQuery(prompt),
      llm_query_batched: (prompts: string[]) => options.llmQueryBatched(prompts),

      // Control flow — FINAL throws to halt execution immediately.
      // This prevents code after FINAL() from running and mutating state.
      FINAL: (value: unknown) => {
        if (self.finalAnswer !== null) return; // guard against double-FINAL
        self.finalAnswer = typeof value === "object" && value !== null
          ? JSON.stringify(value, null, 2)
          : String(value);
        throw new FinalSignal();
      },
      FINAL_VAR: (name: string) => {
        if (self.finalAnswer !== null) return self.finalAnswer; // guard against double-FINAL
        const val = (self.vmContext as Record<string, unknown>)[name];
        if (val === undefined) {
          self.finalAnswer = `<variable '${name}' not found>`;
        } else {
          self.finalAnswer = typeof val === "object" && val !== null
            ? JSON.stringify(val, null, 2)
            : String(val);
        }
        throw new FinalSignal();
      },
      SHOW_VARS: () => Array.from(self.userVars),

      // Console (captured)
      console: {
        log: (...args: unknown[]) => { self.stdout += args.map(self.stringify).join(" ") + "\n"; },
        error: (...args: unknown[]) => { self.stderr += args.map(self.stringify).join(" ") + "\n"; },
        warn: (...args: unknown[]) => { self.stderr += args.map(self.stringify).join(" ") + "\n"; },
      },
    };

    // Add recursive calls if available
    if (options.rlmQuery) {
      sandbox.rlm_query = (prompt: string, ctx: string) => options.rlmQuery!(prompt, ctx);
    }
    if (options.rlmQueryBatched) {
      sandbox.rlm_query_batched = (items: Array<{ prompt: string; context: string }>) =>
        options.rlmQueryBatched!(items);
    }

    this.reservedNames = new Set(Object.keys(sandbox));
    this.vmContext = vm.createContext(sandbox, {
      // Disable dynamic code generation from strings (blocks Function("...") calls).
      // The code executed here is LLM-generated, not adversarial user input.
      codeGeneration: { strings: false, wasm: false },
    });
  }

  private stringify(value: unknown): string {
    if (typeof value === "object" && value !== null) {
      try { return JSON.stringify(value, null, 2); } catch { return String(value); }
    }
    return String(value);
  }

  execute(code: string): REPLResult {
    this.stdout = "";
    this.stderr = "";
    this.finalAnswer = null;
    const start = performance.now();

    try {
      vm.runInContext(code, this.vmContext, {
        timeout: this.timeoutMs,
        filename: "repl.js",
      });

      // Track user-created variables
      for (const key of Object.keys(this.vmContext)) {
        if (!this.reservedNames.has(key)) {
          this.userVars.add(key);
        }
      }
    } catch (err) {
      // FinalSignal is expected — FINAL() throws to halt execution
      if (!(err instanceof FinalSignal)) {
        const msg = err instanceof Error ? err.message : String(err);
        this.stderr += `\n${msg}`;
      }
    }

    return {
      stdout: this.stdout,
      stderr: this.stderr,
      finalAnswer: this.finalAnswer,
      durationMs: performance.now() - start,
    };
  }
}
