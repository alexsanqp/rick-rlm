/**
 * Synthetic test data generator for RLM benchmark.
 *
 * Creates "needle-in-haystack" style tests at various context sizes.
 * Each test has a known correct answer, so we can objectively compare
 * Direct Claude vs RLM approaches.
 *
 * Test types:
 *   1. Single fact retrieval (easy) — one fact buried in text
 *   2. Multi-fact reasoning (medium) — 3-5 facts scattered, must combine
 *   3. Aggregation (hard) — count/list items spread across document
 */

import crypto from "node:crypto";

// ── Filler text paragraphs (diverse topics to simulate real documents) ──

const FILLER_PARAGRAPHS = [
  "The evolution of software architecture has seen a dramatic shift from monolithic applications to microservices over the past decade. This transformation has brought both benefits and challenges, including the need for sophisticated orchestration, service discovery, and distributed tracing systems. Teams must now consider network latency, data consistency, and fault tolerance as first-class concerns in their designs.",
  "Database indexing strategies play a crucial role in application performance. B-tree indexes provide efficient range queries, while hash indexes excel at point lookups. Composite indexes can dramatically reduce query times for multi-column WHERE clauses, but they consume additional disk space and slow down write operations. The key is finding the right balance for each workload.",
  "Modern container orchestration platforms like Kubernetes have revolutionized how we deploy and manage applications at scale. Pod scheduling, horizontal autoscaling, and rolling updates enable organizations to maintain high availability while efficiently utilizing compute resources. However, the complexity of managing Kubernetes clusters requires dedicated expertise.",
  "The principles of clean code emphasize readability, maintainability, and testability. Functions should do one thing and do it well. Variable names should reveal intent. Comments should explain why, not what. These practices reduce the cognitive load on developers and make codebases more sustainable over time.",
  "Distributed consensus algorithms like Raft and Paxos solve the fundamental problem of achieving agreement among multiple nodes in a network. These algorithms handle leader election, log replication, and safety guarantees even in the presence of node failures. Understanding their trade-offs is essential for building reliable distributed systems.",
  "Observability in modern systems goes beyond traditional monitoring. The three pillars — metrics, logs, and traces — provide complementary views of system behavior. Structured logging with correlation IDs enables efficient debugging across service boundaries, while distributed tracing reveals the full lifecycle of requests.",
  "Memory management in garbage-collected languages involves generational collection, where short-lived objects are collected frequently in the young generation, while long-lived objects are promoted to the old generation. Tuning GC parameters can significantly impact application latency and throughput.",
  "API versioning strategies include URL path versioning, header-based versioning, and query parameter versioning. Each approach has trade-offs in terms of cacheability, client complexity, and backward compatibility. The choice often depends on the API consumer base and the expected rate of change.",
  "Event-driven architectures decouple producers from consumers, enabling greater scalability and flexibility. Message brokers like Apache Kafka provide durable, ordered event streams that support replay and multiple consumer groups. However, eventual consistency and idempotency must be carefully managed.",
  "Security best practices for web applications include input validation, output encoding, parameterized queries, and the principle of least privilege. OWASP Top 10 provides a well-known framework for understanding and mitigating common vulnerabilities. Regular security audits and penetration testing complement automated scanning.",
  "Functional programming concepts like immutability, pure functions, and higher-order functions have influenced modern imperative languages. JavaScript's array methods (map, filter, reduce) and Python's comprehensions demonstrate how functional patterns improve code clarity and reduce side effects.",
  "Load testing reveals how applications behave under stress. Tools like k6, JMeter, and Locust simulate concurrent users to identify bottlenecks. Key metrics include response time percentiles (p50, p95, p99), throughput, and error rates. Establishing baselines enables regression detection.",
  "GraphQL provides a flexible query language for APIs, allowing clients to request exactly the data they need. While this solves over-fetching and under-fetching problems common in REST APIs, it introduces challenges around query complexity limits, caching strategies, and N+1 query prevention.",
  "Continuous integration and continuous deployment pipelines automate the process of building, testing, and deploying software. Trunk-based development with feature flags enables frequent integration while controlling feature rollout. Pipeline optimization through caching and parallelization reduces feedback loop times.",
  "The CAP theorem states that distributed systems can provide at most two of three guarantees: consistency, availability, and partition tolerance. Since network partitions are inevitable, the practical choice is between CP and AP systems. Different use cases demand different trade-offs.",
  "Technical debt accumulates when expedient solutions are chosen over well-designed alternatives. Like financial debt, it accrues interest in the form of increased maintenance costs and reduced development velocity. Strategic management of technical debt involves regular refactoring, code reviews, and architectural fitness functions.",
  "WebSocket connections enable full-duplex communication between clients and servers, essential for real-time applications like chat, collaborative editing, and live dashboards. Connection management, heartbeats, and reconnection strategies are critical for production reliability.",
  "Infrastructure as Code tools like Terraform and Pulumi enable declarative, version-controlled infrastructure management. State management, module composition, and provider ecosystems allow teams to reproduce environments consistently. Drift detection ensures infrastructure matches its declared state.",
  "The twelve-factor app methodology provides guidelines for building cloud-native applications. Factors like config through environment variables, stateless processes, and dev/prod parity promote portability and scalability. These principles remain relevant even as deployment paradigms evolve.",
  "Type systems in programming languages range from dynamic (Python, JavaScript) to static (TypeScript, Rust). Gradual typing approaches allow incremental adoption of type checking. Strong type systems catch bugs at compile time and serve as documentation, while dynamic types offer rapid prototyping flexibility.",
];

// ── Needle templates ──

interface TestCase {
  id: string;
  type: "single_fact" | "multi_fact" | "aggregation";
  contextSize: number;    // target chars
  context: string;        // the full text
  question: string;
  correctAnswer: string;
  needlePositions: number[]; // 0-1 relative positions where facts were placed
}

function randomId(): string {
  return crypto.randomBytes(4).toString("hex");
}

function generateFillerText(targetChars: number): string[] {
  const paragraphs: string[] = [];
  let total = 0;
  while (total < targetChars) {
    const p = FILLER_PARAGRAPHS[Math.floor(Math.random() * FILLER_PARAGRAPHS.length)];
    paragraphs.push(p);
    total += p.length + 2; // +2 for \n\n
  }
  return paragraphs;
}

function insertAtPosition(paragraphs: string[], needle: string, relativePos: number): void {
  const idx = Math.max(1, Math.min(paragraphs.length - 1, Math.floor(relativePos * paragraphs.length)));
  paragraphs.splice(idx, 0, needle);
}

// ── Test generators ──

function generateSingleFact(targetChars: number): TestCase {
  const codes = [
    { code: "ALPHA-7749", city: "San Francisco" },
    { code: "BRAVO-3821", city: "Tokyo" },
    { code: "CHARLIE-5590", city: "Berlin" },
    { code: "DELTA-1234", city: "Sydney" },
    { code: "ECHO-9087", city: "Toronto" },
  ];
  const pick = codes[Math.floor(Math.random() * codes.length)];
  const position = 0.1 + Math.random() * 0.8; // 10%-90% depth

  const needle = `FACILITY RECORD: The project activation code for the ${pick.city} research facility is ${pick.code}. This code was assigned during the annual review meeting.`;

  const paragraphs = generateFillerText(targetChars);
  insertAtPosition(paragraphs, needle, position);

  return {
    id: `sf-${randomId()}`,
    type: "single_fact",
    contextSize: targetChars,
    context: paragraphs.join("\n\n"),
    question: `What is the activation code for the ${pick.city} facility?`,
    correctAnswer: pick.code,
    needlePositions: [position],
  };
}

function generateMultiFact(targetChars: number): TestCase {
  const people = ["Alice", "Bob", "Charlie", "Diana", "Eve"];
  const locations = ["kitchen", "garden", "office", "library", "bedroom"];
  const objects = ["red book", "silver key", "golden ring", "blue envelope", "green notebook"];

  // Pick 3 people, each with location and object
  const selected = people.sort(() => Math.random() - 0.5).slice(0, 3);
  const facts: Array<{ person: string; location: string; object: string; needleText: string }> = [];

  for (let i = 0; i < 3; i++) {
    const loc = locations[Math.floor(Math.random() * locations.length)];
    const obj = objects[Math.floor(Math.random() * objects.length)];
    facts.push({
      person: selected[i],
      location: loc,
      object: obj,
      needleText: `OBSERVATION LOG: ${selected[i]} was last seen in the ${loc} carrying a ${obj}. Time stamp: ${new Date().toISOString().slice(0, 10)}.`,
    });
  }

  const positions = [0.15, 0.5, 0.85];
  const paragraphs = generateFillerText(targetChars);
  // Insert in reverse order so positions don't shift
  for (let i = 2; i >= 0; i--) {
    insertAtPosition(paragraphs, facts[i].needleText, positions[i]);
  }

  const targetPerson = facts[Math.floor(Math.random() * facts.length)];

  return {
    id: `mf-${randomId()}`,
    type: "multi_fact",
    contextSize: targetChars,
    context: paragraphs.join("\n\n"),
    question: `Based on the observation logs: Where was ${targetPerson.person} last seen, and what were they carrying?`,
    correctAnswer: `${targetPerson.location}, ${targetPerson.object}`,
    needlePositions: positions,
  };
}

function generateAggregation(targetChars: number): TestCase {
  const projectNames = [
    "Project Mercury", "Project Neptune", "Project Athena",
    "Project Titan", "Project Phoenix", "Project Orion",
    "Project Helios", "Project Gemini",
  ];

  // Pick 4-6 projects and scatter budget entries
  const count = 4 + Math.floor(Math.random() * 3);
  const selected = projectNames.sort(() => Math.random() - 0.5).slice(0, count);
  const budgets: Array<{ name: string; amount: number }> = selected.map((name) => ({
    name,
    amount: Math.floor(Math.random() * 900 + 100) * 1000, // $100K - $1M
  }));

  const totalBudget = budgets.reduce((s, b) => s + b.amount, 0);
  const positions = budgets.map((_, i) => (i + 1) / (budgets.length + 1));
  const paragraphs = generateFillerText(targetChars);

  for (let i = budgets.length - 1; i >= 0; i--) {
    const needle = `BUDGET ALLOCATION: ${budgets[i].name} has been allocated $${budgets[i].amount.toLocaleString()} for the current fiscal year. Approved by the finance committee.`;
    insertAtPosition(paragraphs, needle, positions[i]);
  }

  return {
    id: `ag-${randomId()}`,
    type: "aggregation",
    contextSize: targetChars,
    context: paragraphs.join("\n\n"),
    question: `Find all BUDGET ALLOCATION entries in the document. How many projects have budgets, and what is the total budget across all projects? List each project name and its amount.`,
    correctAnswer: JSON.stringify({
      count: budgets.length,
      total: totalBudget,
      projects: budgets.map((b) => ({ name: b.name, amount: b.amount })).sort((a, b) => a.name.localeCompare(b.name)),
    }),
    needlePositions: positions,
  };
}

// ── Main export ──

export interface BenchmarkSuite {
  generated: string;
  tests: TestCase[];
}

export function generateBenchmarkSuite(): BenchmarkSuite {
  const sizes = [
    10_000,     // 10K chars  (~2.5K tokens) — baseline
    50_000,     // 50K chars  (~12K tokens)
    200_000,    // 200K chars (~50K tokens)
    500_000,    // 500K chars (~125K tokens)
    1_000_000,  // 1M chars   (~250K tokens)
  ];

  const tests: TestCase[] = [];

  for (const size of sizes) {
    // 2 tests of each type per size = 6 tests per size
    for (let i = 0; i < 2; i++) {
      tests.push(generateSingleFact(size));
      tests.push(generateMultiFact(size));
      tests.push(generateAggregation(size));
    }
  }

  return {
    generated: new Date().toISOString(),
    tests,
  };
}

export type { TestCase };
