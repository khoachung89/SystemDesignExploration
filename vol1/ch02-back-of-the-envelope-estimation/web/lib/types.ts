export interface Scenario {
  name: string;
  daily_active_users: number;
  writes_per_user_per_day: number;
  reads_per_user_per_day: number;
  peak_factor: number;
  record_bytes: number;
  media_fraction: number;
  media_bytes: number;
  response_bytes: number;
  retention_years: number;
  replication_factor: number;
  cache_hot_fraction: number;
  server_qps_capacity: number;
  target_utilization: number;
}

export interface Step {
  key: string;
  label: string;
  formula: string;
  working: string;
  value: number;
  display: string;
  napkin_value: number;
  napkin_display: string;
  napkin_error_pct: number;
}

export interface Estimate {
  scenario: Scenario;
  steps: Step[];
  summary: Record<string, string>;
  notes: string[];
}

export interface BenchResult {
  key: string;
  group: string;
  label: string;
  expected: string;
  iterations?: number;
  p50_ns?: number;
  p99_ns?: number;
  mean_ns?: number;
  error?: string;
}

export function fmtNs(ns: number): string {
  if (ns >= 1e9) return `${(ns / 1e9).toFixed(2)} s`;
  if (ns >= 1e6) return `${(ns / 1e6).toFixed(2)} ms`;
  if (ns >= 1e3) return `${(ns / 1e3).toFixed(1)} µs`;
  return `${Math.round(ns)} ns`;
}
