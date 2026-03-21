/** Shared types for the RLM engine. */

export interface LLMUsage {
  inputTokens: number;
  outputTokens: number;
  totalCalls: number;
}

export interface REPLResult {
  stdout: string;
  stderr: string;
  finalAnswer: string | null;
  durationMs: number;
}

export interface Iteration {
  index: number;
  responsePreview: string;
  codeBlocks: number;
  finalAnswer: string | null;
  durationMs: number;
}

export interface RLMResult {
  answer: string;
  iterations: number;
  totalDurationMs: number;
  usage: LLMUsage;
  trajectoryId: string;
  trajectory: Iteration[];
  error: string | null;
}

// MCP tool response schemas

export interface UsageInfo {
  total_input_tokens: number;
  total_output_tokens: number;
  total_cost: number | null;
  execution_time_ms: number;
  llm_calls: number;
}

export interface AnalyzeTextResult {
  summary: string;
  key_findings: string[];
  warnings: string[];
  usage: UsageInfo;
  trajectory_id: string;
  suggested_next_actions: string[];
}

export interface FileEvidence {
  path: string;
  relevance: string;
  excerpt: string;
}

export interface AnalyzeRepoResult {
  summary: string;
  relevant_files: string[];
  evidence: FileEvidence[];
  gaps: string[];
  usage: UsageInfo;
  trajectory_id: string;
}

export interface RiskArea {
  file: string;
  description: string;
  severity: string;
}

export interface AnalyzeDiffResult {
  summary: string;
  risk_areas: RiskArea[];
  test_implications: string[];
  files_to_review: string[];
  usage: UsageInfo;
  trajectory_id: string;
}

export interface TrajectoryInfo {
  trajectory_id: string;
  summary: string;
  iterations: number;
  log_path: string;
}
