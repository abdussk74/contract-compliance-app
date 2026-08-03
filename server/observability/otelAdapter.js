'use strict';

/**
 * OpenTelemetry Adapter Interface.
 *
 * Provides a no-op default implementation that can be replaced with a real
 * OTel SDK binding without changing call sites. All methods are synchronous
 * and safe to call unconditionally.
 *
 * To activate real OTel tracing:
 *   1. Install @opentelemetry/sdk-node and configure an exporter
 *   2. Replace the noop implementations below with SDK calls
 *   3. Or inject a real implementation via setAdapter()
 *
 * This adapter intentionally has no dependencies on the OTel SDK packages
 * so it can ship with the demo without requiring additional installs.
 *
 * Semantic conventions follow OpenTelemetry Semantic Conventions 1.21.
 */

let _adapter = null;

// ── No-op defaults ────────────────────────────────────────────────────────────
// Each function accepts the same interface a real OTel adapter would use.
// Return values follow the OTel span API shape (noop span returns null-safe stubs).

const NOOP_SPAN = Object.freeze({
  setAttribute:    () => NOOP_SPAN,
  setStatus:       () => NOOP_SPAN,
  recordException: () => NOOP_SPAN,
  end:             () => {},
});

const NOOP = {
  startWorkflowSpan(reviewId, attrs) { return NOOP_SPAN; },
  startAgentSpan(agentId, traceId, attrs) { return NOOP_SPAN; },
  startToolSpan(toolName, traceId, attrs) { return NOOP_SPAN; },
  startModelSpan(agentId, promptName, attrs) { return NOOP_SPAN; },

  recordWorkflowMetric(reviewId, metrics) {},
  recordAgentMetric(agentId, metrics) {},
  recordModelMetric(agentId, metrics) {},
  recordToolMetric(toolName, metrics) {},
  recordPolicyEngineMetric(metrics) {},

  addEvent(spanOrTraceId, name, attrs) {},
  getTraceId(span) { return null; },
  isEnabled() { return false; },
};

// ── Adapter management ────────────────────────────────────────────────────────

/**
 * Replace the default no-op adapter with a real OTel implementation.
 *
 * The implementation object must implement the same interface as NOOP above.
 * Call this once at application startup before any other code runs.
 *
 * @param {object} impl — OTel adapter implementation
 */
function setAdapter(impl) {
  if (!impl || typeof impl !== 'object') throw new Error('OTel adapter must be an object');
  _adapter = impl;
}

function getAdapter() {
  return _adapter || NOOP;
}

// ── Convenience wrappers ──────────────────────────────────────────────────────
// These delegate to whatever adapter is installed (real or noop).

/**
 * Start a workflow-level span.
 * @param {string} reviewId
 * @param {object} attrs — additional span attributes
 * @returns {Span}
 */
function startWorkflowSpan(reviewId, attrs = {}) {
  return getAdapter().startWorkflowSpan(reviewId, {
    'workflow.review_id':    reviewId,
    'workflow.component':    'contract-compliance',
    ...attrs,
  });
}

/**
 * Start a span for a single agent invocation.
 * @param {string} agentId
 * @param {string} traceId — parent trace / workflow ID for correlation
 * @param {object} attrs
 * @returns {Span}
 */
function startAgentSpan(agentId, traceId, attrs = {}) {
  return getAdapter().startAgentSpan(agentId, traceId, {
    'agent.id':      agentId,
    'workflow.trace_id': traceId,
    ...attrs,
  });
}

/**
 * Start a span for a tool call.
 */
function startToolSpan(toolName, traceId, attrs = {}) {
  return getAdapter().startToolSpan(toolName, traceId, {
    'tool.name':     toolName,
    'workflow.trace_id': traceId,
    ...attrs,
  });
}

/**
 * Start a span for a single LLM call.
 */
function startModelSpan(agentId, promptName, attrs = {}) {
  return getAdapter().startModelSpan(agentId, promptName, {
    'llm.system':    'openai',
    'llm.agent_id':  agentId,
    'llm.prompt':    promptName,
    ...attrs,
  });
}

function recordWorkflowMetric(reviewId, metrics) {
  return getAdapter().recordWorkflowMetric(reviewId, metrics);
}

function recordAgentMetric(agentId, metrics) {
  return getAdapter().recordAgentMetric(agentId, metrics);
}

function recordModelMetric(agentId, metrics) {
  return getAdapter().recordModelMetric(agentId, metrics);
}

function recordToolMetric(toolName, metrics) {
  return getAdapter().recordToolMetric(toolName, metrics);
}

function recordPolicyEngineMetric(metrics) {
  return getAdapter().recordPolicyEngineMetric(metrics);
}

function addEvent(spanOrTraceId, name, attrs) {
  return getAdapter().addEvent(spanOrTraceId, name, attrs);
}

function isEnabled() {
  return getAdapter().isEnabled();
}

module.exports = {
  setAdapter,
  getAdapter,
  startWorkflowSpan,
  startAgentSpan,
  startToolSpan,
  startModelSpan,
  recordWorkflowMetric,
  recordAgentMetric,
  recordModelMetric,
  recordToolMetric,
  recordPolicyEngineMetric,
  addEvent,
  isEnabled,
  NOOP,
};
