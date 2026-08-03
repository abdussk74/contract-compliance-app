'use strict';

/**
 * Structured tracing for workflow execution.
 * Each step produces a trace record appended to the workflow's steps array.
 * No external sink — records are persisted with workflow state via workflowRepository.
 */

function createStepTrace({ stepNumber, action, targetAgent = null, toolName = null, input = null }) {
  return {
    stepNumber,
    action,
    targetAgent,
    toolName,
    input:     input ? sanitize(input) : null,
    startedAt: new Date().toISOString(),
    endedAt:   null,
    outcome:   'pending',
    output:    null,
    error:     null,
    usage:     null,
    cost:      null,
    latency:   null,
  };
}

function finalizeStepTrace(trace, { outcome, output = null, error = null, usage = null, cost = null, latency = null }) {
  trace.endedAt = new Date().toISOString();
  trace.outcome = outcome; // 'success' | 'error' | 'skipped'
  trace.output  = output ? sanitize(output) : null;
  trace.error   = error  || null;
  trace.usage   = usage  || null;
  trace.cost    = cost   || null;
  trace.latency = latency || null;
  return trace;
}

// Strip contractText from trace output to keep storage lean.
function sanitize(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = { ...obj };
  delete copy.contractText;
  delete copy.workflowState; // avoid recursive blowup
  return copy;
}

function buildWorkflowSummary(workflowState) {
  const steps = workflowState.steps || [];
  const totalCost = steps.reduce((sum, s) => sum + (s.cost || 0), 0);
  const totalTokens = steps.reduce((sum, s) => sum + (s.usage?.total_tokens || 0), 0);

  return {
    reviewId:      workflowState.reviewId,
    status:        workflowState.status,
    totalSteps:    steps.length,
    totalCostUSD:  Math.round(totalCost * 1_000_000) / 1_000_000,
    totalTokens,
    completedAt:   workflowState.updatedAt,
  };
}

module.exports = { createStepTrace, finalizeStepTrace, buildWorkflowSummary };
