/**
 * Chart generator — creates a beautiful HTML report with interactive charts.
 *
 * Reads benchmark/results.json and produces benchmark/report.html
 * using Chart.js (loaded from CDN, no dependencies needed).
 *
 * Usage:
 *   npx tsx benchmark/generate-chart.ts [results.json]
 */

import fs from "node:fs";
import path from "node:path";

interface SizeStats {
  directAccuracy: number;
  rlmAccuracy: number;
  directAvgTime: number;
  rlmAvgTime: number;
  avgContextSaved: number;
}

interface TypeStats {
  directAccuracy: number;
  rlmAccuracy: number;
}

interface BenchmarkResults {
  timestamp: string;
  model: string;
  totalTests: number;
  results: Array<{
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
      mainContextTokens: number;
    };
  }>;
  summary: {
    bySize: Record<string, SizeStats>;
    byType: Record<string, TypeStats>;
    overall: {
      directAccuracy: number;
      rlmAccuracy: number;
      directAvgTime: number;
      rlmAvgTime: number;
    };
  };
}

function formatSize(chars: number): string {
  if (chars >= 1_000_000) return `${(chars / 1_000_000).toFixed(1)}M`;
  return `${(chars / 1000).toFixed(0)}K`;
}

function generateHTML(data: BenchmarkResults): string {
  const sizes = Object.keys(data.summary.bySize)
    .map(Number)
    .sort((a, b) => a - b);

  const sizeLabels = sizes.map((s) => `"${formatSize(s)} chars\\n(~${formatSize(s / 4)} tokens)"`).join(", ");
  const directAccBySize = sizes.map((s) => (data.summary.bySize[s].directAccuracy * 100).toFixed(1)).join(", ");
  const rlmAccBySize = sizes.map((s) => (data.summary.bySize[s].rlmAccuracy * 100).toFixed(1)).join(", ");
  const directTimeBySize = sizes.map((s) => (data.summary.bySize[s].directAvgTime / 1000).toFixed(1)).join(", ");
  const rlmTimeBySize = sizes.map((s) => (data.summary.bySize[s].rlmAvgTime / 1000).toFixed(1)).join(", ");
  const contextSavedBySize = sizes.map((s) => (data.summary.bySize[s].avgContextSaved * 100).toFixed(1)).join(", ");

  // Per-result data for scatter plot
  const scatterDirect = data.results.map((r) =>
    `{x: ${r.contextChars}, y: ${r.direct.correct ? 1 : 0}, label: "${r.testType}"}`
  ).join(", ");
  const scatterRlm = data.results.map((r) =>
    `{x: ${r.contextChars}, y: ${r.rlm.correct ? 1 : 0}, label: "${r.testType}"}`
  ).join(", ");

  // Context tokens comparison
  const contextDirect = data.results.map((r) => r.direct.mainContextTokens);
  const contextRlm = data.results.map((r) => r.rlm.mainContextTokens);
  const contextLabels = data.results.map((r) => `"${r.testType}\\n${formatSize(r.contextSize)}"`).join(", ");

  // Task type breakdown
  const taskTypes = Object.keys(data.summary.byType);
  const taskLabels = taskTypes.map((t) => `"${t.replace("_", " ")}"`).join(", ");
  const taskDirect = taskTypes.map((t) => (data.summary.byType[t].directAccuracy * 100).toFixed(1)).join(", ");
  const taskRlm = taskTypes.map((t) => (data.summary.byType[t].rlmAccuracy * 100).toFixed(1)).join(", ");

  // Individual results table rows
  const tableRows = data.results.map((r) => `
    <tr class="${r.direct.correct !== r.rlm.correct ? (r.rlm.correct ? 'rlm-win' : 'direct-win') : ''}">
      <td>${r.testType.replace("_", " ")}</td>
      <td>${formatSize(r.contextSize)}</td>
      <td class="${r.direct.correct ? 'correct' : 'wrong'}">${r.direct.correct ? "✓" : "✗"}</td>
      <td>${(r.direct.durationMs / 1000).toFixed(1)}s</td>
      <td>${r.direct.mainContextTokens.toLocaleString()}</td>
      <td class="${r.rlm.correct ? 'correct' : 'wrong'}">${r.rlm.correct ? "✓" : "✗"}</td>
      <td>${(r.rlm.durationMs / 1000).toFixed(1)}s</td>
      <td>${r.rlm.iterations}</td>
      <td>${r.rlm.mainContextTokens.toLocaleString()}</td>
      <td>${((1 - r.rlm.mainContextTokens / r.direct.mainContextTokens) * 100).toFixed(0)}%</td>
    </tr>
  `).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>RLM Benchmark Results</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
  <style>
    :root {
      --bg: #0d1117;
      --surface: #161b22;
      --border: #30363d;
      --text: #e6edf3;
      --text-dim: #8b949e;
      --accent-blue: #58a6ff;
      --accent-green: #3fb950;
      --accent-orange: #d29922;
      --accent-red: #f85149;
      --accent-purple: #bc8cff;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 2rem;
    }

    .container {
      max-width: 1200px;
      margin: 0 auto;
    }

    header {
      text-align: center;
      margin-bottom: 3rem;
      padding: 2rem;
      background: linear-gradient(135deg, #1a1f35 0%, #0d1117 100%);
      border: 1px solid var(--border);
      border-radius: 12px;
    }

    header h1 {
      font-size: 2.2rem;
      background: linear-gradient(135deg, var(--accent-blue), var(--accent-purple));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      margin-bottom: 0.5rem;
    }

    header .subtitle {
      color: var(--text-dim);
      font-size: 1rem;
    }

    header .meta {
      margin-top: 1rem;
      display: flex;
      justify-content: center;
      gap: 2rem;
      color: var(--text-dim);
      font-size: 0.85rem;
    }

    header .meta span { color: var(--accent-blue); }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 1rem;
      margin-bottom: 2rem;
    }

    .stat-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.2rem;
      text-align: center;
    }

    .stat-card .label {
      font-size: 0.8rem;
      color: var(--text-dim);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .stat-card .value {
      font-size: 2rem;
      font-weight: 700;
      margin: 0.3rem 0;
    }

    .stat-card .value.green { color: var(--accent-green); }
    .stat-card .value.blue { color: var(--accent-blue); }
    .stat-card .value.orange { color: var(--accent-orange); }

    .chart-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.5rem;
      margin-bottom: 2rem;
    }

    @media (max-width: 900px) {
      .chart-grid { grid-template-columns: 1fr; }
    }

    .chart-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.5rem;
    }

    .chart-card.full-width {
      grid-column: 1 / -1;
    }

    .chart-card h3 {
      font-size: 1rem;
      color: var(--text-dim);
      margin-bottom: 1rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .chart-container {
      position: relative;
      height: 350px;
    }

    .chart-card.full-width .chart-container {
      height: 300px;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.85rem;
    }

    th, td {
      padding: 0.6rem 0.8rem;
      text-align: center;
      border-bottom: 1px solid var(--border);
    }

    th {
      background: var(--surface);
      color: var(--text-dim);
      font-weight: 600;
      text-transform: uppercase;
      font-size: 0.7rem;
      letter-spacing: 0.05em;
      position: sticky;
      top: 0;
    }

    .correct { color: var(--accent-green); font-weight: 700; }
    .wrong { color: var(--accent-red); font-weight: 700; }
    .rlm-win { background: rgba(63, 185, 80, 0.08); }
    .direct-win { background: rgba(248, 81, 73, 0.08); }

    .table-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      margin-bottom: 2rem;
    }

    .table-card h3 {
      padding: 1rem 1.5rem;
      font-size: 1rem;
      color: var(--text-dim);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      border-bottom: 1px solid var(--border);
    }

    .table-wrap {
      overflow-x: auto;
    }

    th.group-direct { border-bottom: 3px solid var(--accent-orange); }
    th.group-rlm { border-bottom: 3px solid var(--accent-blue); }

    footer {
      text-align: center;
      padding: 2rem;
      color: var(--text-dim);
      font-size: 0.8rem;
    }

    footer a { color: var(--accent-blue); text-decoration: none; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>RLM Benchmark Results</h1>
      <p class="subtitle">Direct Claude vs Recursive Language Model — Needle-in-Haystack Analysis</p>
      <div class="meta">
        <div>Model: <span>${data.model}</span></div>
        <div>Tests: <span>${data.totalTests}</span></div>
        <div>Date: <span>${new Date(data.timestamp).toLocaleDateString()}</span></div>
      </div>
    </header>

    <!-- Summary Cards -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="label">Direct Accuracy</div>
        <div class="value orange">${(data.summary.overall.directAccuracy * 100).toFixed(0)}%</div>
      </div>
      <div class="stat-card">
        <div class="label">RLM Accuracy</div>
        <div class="value green">${(data.summary.overall.rlmAccuracy * 100).toFixed(0)}%</div>
      </div>
      <div class="stat-card">
        <div class="label">Avg Context Saved</div>
        <div class="value blue">${sizes.length > 0 ? (Object.values(data.summary.bySize).reduce((s, v) => s + v.avgContextSaved, 0) / sizes.length * 100).toFixed(0) : 0}%</div>
      </div>
      <div class="stat-card">
        <div class="label">Direct Avg Time</div>
        <div class="value orange">${(data.summary.overall.directAvgTime / 1000).toFixed(1)}s</div>
      </div>
      <div class="stat-card">
        <div class="label">RLM Avg Time</div>
        <div class="value blue">${(data.summary.overall.rlmAvgTime / 1000).toFixed(1)}s</div>
      </div>
    </div>

    <!-- Charts -->
    <div class="chart-grid">
      <!-- Chart 1: Accuracy vs Context Size -->
      <div class="chart-card">
        <h3>Accuracy vs Context Size</h3>
        <div class="chart-container">
          <canvas id="accuracyChart"></canvas>
        </div>
      </div>

      <!-- Chart 2: Context Tokens in Main Chat -->
      <div class="chart-card">
        <h3>Main Chat Context Usage (tokens)</h3>
        <div class="chart-container">
          <canvas id="contextChart"></canvas>
        </div>
      </div>

      <!-- Chart 3: Response Time -->
      <div class="chart-card">
        <h3>Average Response Time (seconds)</h3>
        <div class="chart-container">
          <canvas id="timeChart"></canvas>
        </div>
      </div>

      <!-- Chart 4: Accuracy by Task Type -->
      <div class="chart-card">
        <h3>Accuracy by Task Type</h3>
        <div class="chart-container">
          <canvas id="taskChart"></canvas>
        </div>
      </div>

      <!-- Chart 5: Context Savings -->
      <div class="chart-card full-width">
        <h3>Context Savings by Size — % of main chat tokens saved with RLM</h3>
        <div class="chart-container">
          <canvas id="savingsChart"></canvas>
        </div>
      </div>
    </div>

    <!-- Results Table -->
    <div class="table-card">
      <h3>Individual Test Results</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th rowspan="2">Type</th>
              <th rowspan="2">Size</th>
              <th colspan="3" class="group-direct">Direct Claude</th>
              <th colspan="4" class="group-rlm">RLM Engine</th>
              <th rowspan="2">Saved</th>
            </tr>
            <tr>
              <th class="group-direct">Result</th>
              <th class="group-direct">Time</th>
              <th class="group-direct">Tokens</th>
              <th class="group-rlm">Result</th>
              <th class="group-rlm">Time</th>
              <th class="group-rlm">Iters</th>
              <th class="group-rlm">Tokens</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
      </div>
    </div>

    <footer>
      <p>Based on <a href="https://arxiv.org/abs/2512.24601">Recursive Language Models (arXiv:2512.24601)</a></p>
      <p>Generated by <strong>rick-rlm</strong> benchmark suite</p>
    </footer>
  </div>

  <script>
    Chart.defaults.color = '#8b949e';
    Chart.defaults.borderColor = '#30363d';
    Chart.defaults.font.family = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

    const COLORS = {
      direct: '#d29922',
      directBg: 'rgba(210, 153, 34, 0.15)',
      rlm: '#58a6ff',
      rlmBg: 'rgba(88, 166, 255, 0.15)',
      green: '#3fb950',
      greenBg: 'rgba(63, 185, 80, 0.2)',
    };

    // Chart 1: Accuracy vs Context Size
    new Chart(document.getElementById('accuracyChart'), {
      type: 'line',
      data: {
        labels: [${sizeLabels}],
        datasets: [
          {
            label: 'Direct Claude',
            data: [${directAccBySize}],
            borderColor: COLORS.direct,
            backgroundColor: COLORS.directBg,
            fill: true,
            tension: 0.3,
            pointRadius: 6,
            pointHoverRadius: 8,
            borderWidth: 3,
          },
          {
            label: 'RLM Engine',
            data: [${rlmAccBySize}],
            borderColor: COLORS.rlm,
            backgroundColor: COLORS.rlmBg,
            fill: true,
            tension: 0.3,
            pointRadius: 6,
            pointHoverRadius: 8,
            borderWidth: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            beginAtZero: true,
            max: 105,
            title: { display: true, text: 'Accuracy (%)' },
            grid: { color: '#21262d' },
          },
          x: {
            grid: { color: '#21262d' },
          },
        },
        plugins: {
          legend: { position: 'top' },
          tooltip: {
            callbacks: {
              label: (ctx) => ctx.dataset.label + ': ' + ctx.parsed.y.toFixed(1) + '%',
            },
          },
        },
      },
    });

    // Chart 2: Context Usage (bar chart, per-size average)
    new Chart(document.getElementById('contextChart'), {
      type: 'bar',
      data: {
        labels: [${sizeLabels}],
        datasets: [
          {
            label: 'Direct (full context in chat)',
            data: [${sizes.map((s) => {
              const sizeResults = data.results.filter((r) => r.contextSize === s);
              return Math.round(sizeResults.reduce((sum, r) => sum + r.direct.mainContextTokens, 0) / (sizeResults.length || 1));
            }).join(", ")}],
            backgroundColor: COLORS.direct,
            borderRadius: 4,
          },
          {
            label: 'RLM (only result in chat)',
            data: [${sizes.map((s) => {
              const sizeResults = data.results.filter((r) => r.contextSize === s);
              return Math.round(sizeResults.reduce((sum, r) => sum + r.rlm.mainContextTokens, 0) / (sizeResults.length || 1));
            }).join(", ")}],
            backgroundColor: COLORS.rlm,
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            type: 'logarithmic',
            title: { display: true, text: 'Tokens in main chat (log)' },
            grid: { color: '#21262d' },
          },
          x: { grid: { display: false } },
        },
        plugins: {
          legend: { position: 'top' },
          tooltip: {
            callbacks: {
              label: (ctx) => ctx.dataset.label + ': ' + ctx.parsed.y.toLocaleString() + ' tokens',
            },
          },
        },
      },
    });

    // Chart 3: Response Time
    new Chart(document.getElementById('timeChart'), {
      type: 'bar',
      data: {
        labels: [${sizeLabels}],
        datasets: [
          {
            label: 'Direct Claude',
            data: [${directTimeBySize}],
            backgroundColor: COLORS.direct,
            borderRadius: 4,
          },
          {
            label: 'RLM Engine',
            data: [${rlmTimeBySize}],
            backgroundColor: COLORS.rlm,
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            title: { display: true, text: 'Seconds' },
            grid: { color: '#21262d' },
          },
          x: { grid: { display: false } },
        },
        plugins: { legend: { position: 'top' } },
      },
    });

    // Chart 4: Accuracy by Task Type
    new Chart(document.getElementById('taskChart'), {
      type: 'bar',
      data: {
        labels: [${taskLabels}],
        datasets: [
          {
            label: 'Direct Claude',
            data: [${taskDirect}],
            backgroundColor: COLORS.direct,
            borderRadius: 4,
          },
          {
            label: 'RLM Engine',
            data: [${taskRlm}],
            backgroundColor: COLORS.rlm,
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        scales: {
          x: {
            beginAtZero: true,
            max: 105,
            title: { display: true, text: 'Accuracy (%)' },
            grid: { color: '#21262d' },
          },
          y: { grid: { display: false } },
        },
        plugins: { legend: { position: 'top' } },
      },
    });

    // Chart 5: Context Savings
    new Chart(document.getElementById('savingsChart'), {
      type: 'bar',
      data: {
        labels: [${sizeLabels}],
        datasets: [{
          label: 'Context Saved (%)',
          data: [${contextSavedBySize}],
          backgroundColor: (ctx) => {
            const v = ctx.parsed?.y ?? 0;
            return v > 90 ? COLORS.green : v > 70 ? COLORS.rlm : COLORS.direct;
          },
          borderRadius: 6,
          barPercentage: 0.6,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            beginAtZero: true,
            max: 100,
            title: { display: true, text: '% of main context tokens saved' },
            grid: { color: '#21262d' },
            ticks: { callback: (v) => v + '%' },
          },
          x: { grid: { display: false } },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => 'Saved: ' + ctx.parsed.y.toFixed(1) + '% of tokens from main chat',
            },
          },
        },
      },
    });
  </script>
</body>
</html>`;
}

// ── Main ──

function main() {
  const inputFile = process.argv[2] || "benchmark/results.json";
  const inputPath = path.resolve(inputFile);

  if (!fs.existsSync(inputPath)) {
    console.error(`Results file not found: ${inputPath}`);
    console.error("Run the benchmark first: npx tsx benchmark/runner.ts");
    process.exit(1);
  }

  const data: BenchmarkResults = JSON.parse(fs.readFileSync(inputPath, "utf-8"));
  const html = generateHTML(data);

  const outputPath = path.resolve("benchmark/report.html");
  fs.writeFileSync(outputPath, html, "utf-8");

  console.log(`Report generated: ${outputPath}`);
  console.log(`Open in browser: file://${outputPath.replace(/\\/g, "/")}`);
}

main();
