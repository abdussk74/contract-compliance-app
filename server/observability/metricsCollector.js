'use strict';

/**
 * In-process metrics aggregator.
 *
 * Tracks counters and histograms for workflows, agents, tools, models, and
 * policy engine invocations. Metrics are in-memory only — they reset on
 * process restart. For persistent metrics, use an OTel exporter (see otelAdapter.js).
 *
 * Usage:
 *   const metrics = require('./metricsCollector');
 *   metrics.workflowStarted();
 *   metrics.workflowCompleted('APPROVED', 2450);
 *   metrics.getReport();
 */

// ── Internal storage ──────────────────────────────────────────────────────────

const _counters = {};
const _histograms = {};

function inc(name, tags = {}) {
  const key = _metricKey(name, tags);
  _counters[key] = (_counters[key] || 0) + 1;
}

function observe(name, value, tags = {}) {
  const key = _metricKey(name, tags);
  if (!_histograms[key]) _histograms[key] = { count: 0, sum: 0, min: Infinity, max: -Infinity, values: [] };
  const h = _histograms[key];
  h.count++;
  h.sum += value;
  if (value < h.min) h.min = value;
  if (value > h.max) h.max = value;
  // Keep last 1000 values for p50/p95 calculation
  if (h.values.length < 1000) h.values.push(value);
}

function _metricKey(name, tags) {
  const parts = [name];
  for (const [k, v] of Object.entries(tags).sort()) parts.push(`${k}=${v}`);
  return parts.join(',');
}

function _percentile(sortedArr, p) {
  if (sortedArr.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sortedArr.length) - 1;
  return sortedArr[Math.max(0, idx)];
}

// ── Public recording API ──────────────────────────────────────────────────────

function workflowStarted() {
  inc('workflow.started');
}

function workflowCompleted(status, durationMs) {
  inc('workflow.completed', { status });
  inc('workflow.completed.total');
  if (durationMs != null) observe('workflow.duration_ms', durationMs, { status });
}

function workflowFailed(reason) {
  inc('workflow.failed');
  inc(`workflow.failed.reason`, { reason: _sanitizeTag(reason) });
}

function agentInvoked(agentId) {
  inc('agent.invoked', { agentId });
}

function agentCompleted(agentId, { success, durationMs, attempts = 1 } = {}) {
  inc('agent.completed', { agentId, success: String(success) });
  if (!success) inc('agent.failed', { agentId });
  if (durationMs != null) observe('agent.duration_ms', durationMs, { agentId });
  if (attempts > 1) {
    inc('agent.retried', { agentId });
    observe('agent.retry_count', attempts - 1, { agentId });
  }
}

function modelCalled(agentId, { tokens = 0, costUSD = 0, durationMs = 0 } = {}) {
  inc('model.calls', { agentId });
  inc('model.calls.total');
  observe('model.tokens', tokens, { agentId });
  observe('model.cost_usd', costUSD, { agentId });
  if (durationMs) observe('model.duration_ms', durationMs, { agentId });
}

function toolInvoked(toolName) {
  inc('tool.invoked', { toolName });
  inc('tool.invoked.total');
}

function toolCompleted(toolName, { success, durationMs } = {}) {
  inc('tool.completed', { toolName, success: String(success) });
  if (!success) inc('tool.failed', { toolName });
  if (durationMs != null) observe('tool.duration_ms', durationMs, { toolName });
}

function policyEngineRan({ firedRuleCount, criticalRuleCount, overallDecision, blocksApproval }) {
  inc('policy.engine.ran');
  inc('policy.engine.decision', { decision: overallDecision });
  if (blocksApproval) inc('policy.engine.blocked');
  observe('policy.engine.fired_rules', firedRuleCount);
  observe('policy.engine.critical_rules', criticalRuleCount);
}

function humanReviewRequested(urgency) {
  inc('human.review.requested', { urgency: urgency || 'UNKNOWN' });
}

function humanDecisionRecorded(decision, role) {
  inc('human.decision.recorded', { decision, role: role || 'unknown' });
}

function retrievalAttempted(status) {
  inc('retrieval.attempted', { status });
}

// ── Reporting ─────────────────────────────────────────────────────────────────

function getReport() {
  const report = {
    generatedAt: new Date().toISOString(),
    counters:    {},
    histograms:  {},
  };

  for (const [key, value] of Object.entries(_counters)) {
    report.counters[key] = value;
  }

  for (const [key, h] of Object.entries(_histograms)) {
    const sorted = [...h.values].sort((a, b) => a - b);
    report.histograms[key] = {
      count: h.count,
      sum:   +h.sum.toFixed(6),
      min:   h.min === Infinity  ? 0 : +h.min.toFixed(3),
      max:   h.max === -Infinity ? 0 : +h.max.toFixed(3),
      avg:   h.count > 0 ? +(h.sum / h.count).toFixed(3) : 0,
      p50:   +_percentile(sorted, 50).toFixed(3),
      p95:   +_percentile(sorted, 95).toFixed(3),
    };
  }

  return report;
}

function getSummary() {
  const c = _counters;
  const totalStarted   = c['workflow.started']      || 0;
  const totalCompleted = c['workflow.completed.total'] || 0;
  const totalFailed    = c['workflow.failed']        || 0;
  const totalModelCalls = c['model.calls.total']     || 0;
  const totalToolCalls  = c['tool.invoked.total']    || 0;
  const totalBlocked    = c['policy.engine.blocked'] || 0;

  const approvedKey   = _metricKey('workflow.completed', { status: 'APPROVED' });
  const rejectedKey   = _metricKey('workflow.completed', { status: 'REJECTED' });
  const humanReviewKey = _metricKey('workflow.completed', { status: 'WAITING_FOR_HUMAN_REVIEW' });

  return {
    workflows:   { started: totalStarted, completed: totalCompleted, failed: totalFailed },
    decisions:   {
      approved:    c[approvedKey]    || 0,
      rejected:    c[rejectedKey]    || 0,
      humanReview: c[humanReviewKey] || 0,
    },
    policyEngine: { blocked: totalBlocked },
    model:        { calls: totalModelCalls },
    tools:        { invocations: totalToolCalls },
  };
}

function reset() {
  for (const k of Object.keys(_counters))   delete _counters[k];
  for (const k of Object.keys(_histograms)) delete _histograms[k];
}

function _sanitizeTag(s) {
  return String(s || 'unknown').slice(0, 50).replace(/[^a-zA-Z0-9_.\- ]/g, '_');
}

module.exports = {
  workflowStarted,
  workflowCompleted,
  workflowFailed,
  agentInvoked,
  agentCompleted,
  modelCalled,
  toolInvoked,
  toolCompleted,
  policyEngineRan,
  humanReviewRequested,
  humanDecisionRecorded,
  retrievalAttempted,
  getReport,
  getSummary,
  reset,
};
