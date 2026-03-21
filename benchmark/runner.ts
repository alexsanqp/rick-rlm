/**
 * Benchmark runner — compares Direct Claude vs RLM approaches.
 *
 * For each test case:
 *   1. Direct: sends full context + question in one prompt
 *   2. RLM: uses the RLM engine with iterative REPL
 *
 * Measures: accuracy, time, token usage, context impact.
 *
 * Usage:
 *   npx tsx benchmark/runner.ts [--sizes 10000,50000] [--types single_fact] [--output results.json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { RLMEngine } from '../src/engine.js';
import { ClaudeCLI } from '../src/llm.js';
import { generateBenchmarkSuite, type TestCase, type BenchmarkSuite } from './generate-data.js';

// ── Types ──

interface TestResult {
  testId: string;
  testType: string;
  contextSize: number;
  contextChars: number;
  question: string;
  correctAnswer: string;

  direct: {
    answer: string;
    correct: boolean;
    durationMs: number;
    inputTokensEstimate: number;
    mainContextTokens: number;
  };

  rlm: {
    answer: string;
    correct: boolean;
    durationMs: number;
    iterations: number;
    totalLLMCalls: number;
    inputTokens: number;
    outputTokens: number;
    mainContextTokens: number; // only the result sent back
  };
}

interface BenchmarkResults {
  timestamp: string;
  model: string;
  totalTests: number;
  results: TestResult[];
  summary: SummaryStats;
}

interface SummaryStats {
  bySize: Record<number, {
    directAccuracy: number;
    rlmAccuracy: number;
    directAvgTime: number;
    rlmAvgTime: number;
    avgContextSaved: number; // percentage of main context saved
  }>;
  byType: Record<string, {
    directAccuracy: number;
    rlmAccuracy: number;
  }>;
  overall: {
    directAccuracy: number;
    rlmAccuracy: number;
    directAvgTime: number;
    rlmAvgTime: number;
  };
}

// ── Answer checking ──

function normalizeAnswer(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9.,\-\s]/g, '').replace(/\s+/g, ' ').trim();
}

function checkAnswer(got: string, expected: string, testType: string): boolean {
  const normGot = normalizeAnswer(got);

  if (testType === 'single_fact') {
    // Check if the code appears in the answer
    const code = expected.trim();
    return got.toUpperCase().includes(code.toUpperCase());
  }

  if (testType === 'multi_fact') {
    // Check both location and object are mentioned
    const parts = expected.split(',').map((p) => p.trim().toLowerCase());
    return parts.every((part) => normGot.includes(part));
  }

  if (testType === 'aggregation') {
    // Parse expected JSON and check count + total
    try {
      const exp = JSON.parse(expected) as {
        count: number;
        total: number;
        projects: Array<{ name: string; amount: number }>
      };
      const countMatch = got.includes(String(exp.count));
      // Extract all numbers from the answer and check if total is present
      // Handle various formats: 1802000, 1,802,000, 1 802 000, $1.802M etc.
      const gotDigits = got.replace(/[^0-9]/g, '');
      const totalStr = String(exp.total);
      const totalMatch = gotDigits.includes(totalStr) || got.includes(exp.total.toLocaleString('en-US'));
      // Also check if individual project amounts are mentioned (at least half)
      const projectMatches = exp.projects.filter((p) => {
        const amtStr = String(p.amount);
        return gotDigits.includes(amtStr) || got.includes(p.amount.toLocaleString('en-US'));
      }).length;
      const projectsOk = projectMatches >= Math.ceil(exp.projects.length / 2);
      return countMatch && (totalMatch || projectsOk);
    } catch {
      return normGot.includes(normalizeAnswer(expected));
    }
  }

  return normGot.includes(normalizeAnswer(expected));
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ── Direct Claude approach ──

function runDirect(test: TestCase, cli: ClaudeCLI): TestResult['direct'] {
  const prompt = `Here is a document to analyze:\n\n---\n${test.context}\n---\n\nQuestion: ${test.question}\n\nProvide a concise answer based only on the document content.`;

  const start = performance.now();
  let answer: string;
  try {
    answer = cli.query(prompt);
  } catch (err) {
    answer = `ERROR: ${err}`;
  }
  const durationMs = performance.now() - start;

  return {
    answer,
    correct: checkAnswer(answer, test.correctAnswer, test.type),
    durationMs,
    inputTokensEstimate: estimateTokens(prompt),
    mainContextTokens: estimateTokens(prompt) + estimateTokens(answer),
  };
}

// ── RLM approach ──

function runRLM(test: TestCase, config: ReturnType<typeof loadConfig>): TestResult['rlm'] {
  const engine = new RLMEngine(config, 'balanced');

  const start = performance.now();
  const result = engine.run(test.question, test.context);
  const durationMs = performance.now() - start;

  // The key metric: only the result goes into main context, not the full document
  const resultSummary = result.answer.slice(0, 2000);

  return {
    answer: result.answer,
    correct: checkAnswer(result.answer, test.correctAnswer, test.type),
    durationMs,
    iterations: result.iterations,
    totalLLMCalls: result.usage.totalCalls,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    mainContextTokens: estimateTokens(resultSummary), // only compact result in main chat
  };
}

// ── Summary computation ──

function computeSummary(results: TestResult[]): SummaryStats {
  const bySize: SummaryStats['bySize'] = {};
  const byType: SummaryStats['byType'] = {};

  // Group by size
  const sizeGroups = new Map<number, TestResult[]>();
  const typeGroups = new Map<string, TestResult[]>();

  for (const r of results) {
    if (!sizeGroups.has(r.contextSize)) sizeGroups.set(r.contextSize, []);
    sizeGroups.get(r.contextSize)!.push(r);

    if (!typeGroups.has(r.testType)) typeGroups.set(r.testType, []);
    typeGroups.get(r.testType)!.push(r);
  }

  for (const [size, group] of sizeGroups) {
    const directCorrect = group.filter((r) => r.direct.correct).length;
    const rlmCorrect = group.filter((r) => r.rlm.correct).length;
    const avgDirectTime = group.reduce((s, r) => s + r.direct.durationMs, 0) / group.length;
    const avgRlmTime = group.reduce((s, r) => s + r.rlm.durationMs, 0) / group.length;
    const avgContextSaved = group.reduce((s, r) => {
      const saved = 1 - r.rlm.mainContextTokens / r.direct.mainContextTokens;
      return s + saved;
    }, 0) / group.length;

    bySize[size] = {
      directAccuracy: directCorrect / group.length,
      rlmAccuracy: rlmCorrect / group.length,
      directAvgTime: avgDirectTime,
      rlmAvgTime: avgRlmTime,
      avgContextSaved,
    };
  }

  for (const [type, group] of typeGroups) {
    byType[type] = {
      directAccuracy: group.filter((r) => r.direct.correct).length / group.length,
      rlmAccuracy: group.filter((r) => r.rlm.correct).length / group.length,
    };
  }

  const total = results.length;
  return {
    bySize,
    byType,
    overall: {
      directAccuracy: results.filter((r) => r.direct.correct).length / total,
      rlmAccuracy: results.filter((r) => r.rlm.correct).length / total,
      directAvgTime: results.reduce((s, r) => s + r.direct.durationMs, 0) / total,
      rlmAvgTime: results.reduce((s, r) => s + r.rlm.durationMs, 0) / total,
    },
  };
}

// ── CLI ──

function parseArgs(): { sizes?: number[]; types?: string[]; output: string; testsPerConfig: number } {
  const args = process.argv.slice(2);
  let sizes: number[] | undefined;
  let types: string[] | undefined;
  let output = 'benchmark/results.json';
  let testsPerConfig = 2;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--sizes' && args[i + 1]) {
      sizes = args[++i].split(',').map(Number);
    } else if (args[i] === '--types' && args[i + 1]) {
      types = args[++i].split(',');
    } else if (args[i] === '--output' && args[i + 1]) {
      output = args[++i];
    } else if (args[i] === '--tests' && args[i + 1]) {
      testsPerConfig = parseInt(args[++i], 10);
    }
  }

  return { sizes, types, output, testsPerConfig };
}

async function main() {
  const opts = parseArgs();
  const config = loadConfig();

  console.log('='.repeat(60));
  console.log('  RLM Benchmark: Direct Claude vs RLM Engine');
  console.log('='.repeat(60));
  console.log(`  Model: ${config.model}`);
  console.log(`  Timestamp: ${new Date().toISOString()}`);
  console.log();

  // Generate test suite
  console.log('Generating test data...');
  const suite = generateBenchmarkSuite();
  let tests = suite.tests;

  // Filter by requested sizes/types
  if (opts.sizes) {
    tests = tests.filter((t) => opts.sizes!.includes(t.contextSize));
  }
  if (opts.types) {
    tests = tests.filter((t) => opts.types!.includes(t.type));
  }

  // Limit tests per size+type combination (--tests flag)
  if (opts.testsPerConfig < 2) {
    const seen = new Map<string, number>();
    tests = tests.filter((t) => {
      const key = `${t.contextSize}-${t.type}`;
      const count = seen.get(key) ?? 0;
      if (count >= opts.testsPerConfig) return false;
      seen.set(key, count + 1);
      return true;
    });
  }

  console.log(`  Total tests: ${tests.length}`);
  console.log(`  Context sizes: ${[...new Set(tests.map((t) => t.contextSize))].sort((a, b) => a - b)
    .map((s) => `${(s / 1000).toFixed(0)}K`)
    .join(', ')}`);
  console.log(`  Test types: ${[...new Set(tests.map((t) => t.type))].join(', ')}`);
  console.log();

  const results: TestResult[] = [];
  const cli = new ClaudeCLI(config.model, config.llmTimeout);

  for (let i = 0; i < tests.length; i++) {
    const test = tests[i];
    const sizeLabel = test.context.length >= 1_000_000
      ? `${(test.context.length / 1_000_000).toFixed(1)}M`
      : `${(test.context.length / 1000).toFixed(0)}K`;

    console.log(`[${i +
    1}/${tests.length}] ${test.type} @ ${sizeLabel} chars (${estimateTokens(test.context)} tokens est.)`);
    console.log(`  Question: ${test.question.slice(0, 80)}...`);

    // Run Direct
    console.log('  Running Direct Claude...');
    const directResult = runDirect(test, cli);
    console.log(`    ${directResult.correct ? 'CORRECT' : 'WRONG'} (${(directResult.durationMs / 1000).toFixed(1)}s)`);

    // Run RLM
    console.log('  Running RLM Engine...');
    const rlmResult = runRLM(test, config);
    console.log(`    ${rlmResult.correct ? 'CORRECT' : 'WRONG'} (${(rlmResult.durationMs /
      1000).toFixed(1)}s, ${rlmResult.iterations} iters, ${rlmResult.totalLLMCalls} LLM calls)`);

    const contextSaved = (1 - rlmResult.mainContextTokens / directResult.mainContextTokens) * 100;
    console.log(`  Context saved: ${contextSaved.toFixed(1)}%`);
    console.log();

    results.push({
      testId: test.id,
      testType: test.type,
      contextSize: test.contextSize,
      contextChars: test.context.length,
      question: test.question,
      correctAnswer: test.correctAnswer,
      direct: directResult,
      rlm: rlmResult,
    });
  }

  // Compute summary
  const summary = computeSummary(results);

  const benchmarkResults: BenchmarkResults = {
    timestamp: new Date().toISOString(),
    model: config.model,
    totalTests: results.length,
    results,
    summary,
  };

  // Save results
  const outPath = path.resolve(opts.output);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(benchmarkResults, null, 2), 'utf-8');
  console.log('='.repeat(60));
  console.log(`Results saved to: ${outPath}`);

  // Print summary table
  console.log('\n  ACCURACY BY CONTEXT SIZE:');
  console.log('  ' + '-'.repeat(56));
  console.log('  Size         | Direct    | RLM       | Context Saved');
  console.log('  ' + '-'.repeat(56));
  for (const [size, stats] of Object.entries(summary.bySize).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const sizeLabel = (Number(size) / 1000).toFixed(0).padStart(6) + 'K';
    console.log(`  ${sizeLabel}       | ${(stats.directAccuracy * 100).toFixed(0)
      .padStart(5)}%    | ${(stats.rlmAccuracy * 100).toFixed(0).padStart(5)}%    | ${(stats.avgContextSaved *
      100).toFixed(0).padStart(5)}%`);
  }
  console.log('  ' + '-'.repeat(56));
  console.log(`  OVERALL      | ${(summary.overall.directAccuracy * 100).toFixed(0)
    .padStart(5)}%    | ${(summary.overall.rlmAccuracy * 100).toFixed(0).padStart(5)}%    |`);

  console.log('\n  ACCURACY BY TASK TYPE:');
  for (const [type, stats] of Object.entries(summary.byType)) {
    console.log(`  ${type.padEnd(15)} Direct: ${(stats.directAccuracy * 100).toFixed(0)}% | RLM: ${(stats.rlmAccuracy *
      100).toFixed(0)}%`);
  }

  console.log(`\nNow run: npx tsx benchmark/generate-chart.ts`);
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
