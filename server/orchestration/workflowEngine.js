'use strict';

const { v4: uuidv4 }           = require('uuid');
const { createWorkflowState, WORKFLOW_STATUSES, isTerminalStatus } = require('../schemas/workflowSchemas');
const { SUPERVISOR_ACTIONS, AGENT_IDS } = require('../schemas/agentSchemas');
const { ExecutionBudget }      = require('./executionBudget');
const { detectConflicts, resolveConflicts } = require('./conflictResolver');
const { transition }           = require('./stateMachine');
const { save, load }           = require('../storage/workflowRepository');
const { createStepTrace, finalizeStepTrace, buildWorkflowSummary } = require('../observability/tracing');
const { authorizeToolCall }    = require('../tools/toolAuthorization');
const { executeTool }          = require('../tools/toolExecutor');
const { evaluate: runPolicyEngine } = require('../policies/policyEngine');
const { validate }             = require('../validation/validator');
const log                      = require('../observability/logger');
const metrics                  = require('../observability/metricsCollector');
const { detect: detectInjection } = require('../security/promptInjectionDetector');

const supervisorAgent          = require('../agents/supervisorAgent');
const documentAgent            = require('../agents/documentAgent');
const commercialRiskAgent      = require('../agents/commercialRiskAgent');
const legalRiskAgent           = require('../agents/legalRiskAgent');
const vendorRiskAgent          = require('../agents/vendorRiskAgent');

const { getContractSections, findPreviousContracts } = require('../tools/contractTools');
const { retrieveCompanyPolicy, retrieveApprovedClause } = require('../tools/policyTools');
const { getVendorRiskProfile }  = require('../tools/vendorTools');
const { calculateFinancialExposure, requestHumanApproval, updateReviewStatus } = require('../tools/workflowTools');

// ── Agent dispatch table ──────────────────────────────────────────────────────
const AGENTS = {
  [AGENT_IDS.DOCUMENT_INTELLIGENCE]: documentAgent,
  [AGENT_IDS.COMMERCIAL_RISK]:       commercialRiskAgent,
  [AGENT_IDS.LEGAL_RISK]:            legalRiskAgent,
  [AGENT_IDS.VENDOR_RISK]:           vendorRiskAgent,
};

// ── Tool dispatch table ───────────────────────────────────────────────────────
const TOOLS = {
  get_contract_sections:     ({ workflowState })              => getContractSections({ workflowState }),
  retrieve_company_policy:   ({ query, category, topK })      => retrieveCompanyPolicy({ query, category, topK }),
  retrieve_approved_clause:  ({ clauseType, topK })           => retrieveApprovedClause({ clauseType, topK }),
  get_vendor_risk_profile:   ({ vendorId, vendorName })       => getVendorRiskProfile({ vendorId, vendorName }),
  find_previous_contracts:   ({ vendorId, vendorName })       => findPreviousContracts({ vendorId, vendorName }),
  calculate_financial_exposure: ({ workflowState })           => calculateFinancialExposure({ workflowState }),
  request_human_approval:    ({ workflowState, reason, urgency, findings }) =>
    requestHumanApproval({ workflowState, reason, urgency, findings }),
  update_review_status:      ({ workflowState, status, recommendation, summary, policyViolations, confidence }) =>
    updateReviewStatus({ workflowState, status, recommendation, summary, policyViolations, confidence }),
};

/**
 * Start a new contract review workflow.
 *
 * @param {object} params
 * @param {string} params.contractText
 * @param {string} params.contractId
 * @param {string} params.vendor
 * @param {number} params.contractValue
 * @param {string} params.submittedBy
 * @param {string} params.submittedByRole
 * @returns {Promise<WorkflowResult>}
 */
async function startReview({ contractText, contractId, vendor, contractValue, submittedBy, submittedByRole }) {
  const reviewId = `RVW-${uuidv4().split('-')[0].toUpperCase()}`;

  let workflowState = createWorkflowState({
    reviewId,
    contractId,
    contractText,
    vendor,
    contractValue,
    submittedBy,
    submittedByRole,
  });

  await save(workflowState);

  // Scan untrusted fields for prompt injection before any LLM call
  detectInjection(contractText, { reviewId, field: 'contractText' });
  detectInjection(vendor,       { reviewId, field: 'vendor' });
  detectInjection(submittedBy,  { reviewId, field: 'submittedBy' });

  log.workflowStart({ reviewId, contractId, vendor, contractValue, submittedBy });
  metrics.workflowStarted();

  const budget = new ExecutionBudget();
  const _startTime = Date.now();

  try {
    workflowState = await runLoop(workflowState, budget);
  } catch (err) {
    log.error(`Unhandled engine error: ${err.message}`);
    workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.FAILED);
    workflowState.finalDecision = { error: err.message, failedAt: new Date().toISOString() };
    await save(workflowState);
  }

  const summary = buildWorkflowSummary(workflowState);
  const _elapsedMs = Date.now() - _startTime;
  log.workflowEnd({
    reviewId:     workflowState.reviewId,
    status:       workflowState.status,
    decision:     workflowState.finalDecision?.recommendation,
    steps:        summary.totalSteps,
    totalCostUSD: summary.totalCostUSD,
    elapsedMs:    budget.elapsedMs,
  });
  metrics.workflowCompleted(workflowState.status, _elapsedMs);
  if (workflowState.status === 'FAILED') metrics.workflowFailed(workflowState.finalDecision?.reason);

  return {
    reviewId:    workflowState.reviewId,
    contractId:  workflowState.contractId,
    status:      workflowState.status,
    decision:    workflowState.finalDecision,
    summary,
    workflowState,
  };
}

// ── Deterministic agent execution order ──────────────────────────────────────
// These run in sequence without consulting the supervisor LLM.
const AGENT_SEQUENCE = [
  AGENT_IDS.DOCUMENT_INTELLIGENCE,
  AGENT_IDS.COMMERCIAL_RISK,
  AGENT_IDS.LEGAL_RISK,
  AGENT_IDS.VENDOR_RISK,
];

/**
 * Returns the next deterministic action if the current state has an obvious
 * right answer. Returns null when a real supervisor decision is needed
 * (failed agents, CRITICAL findings, human escalation).
 */
function getDeterministicAction(workflowState) {
  // Only apply the fast-path while actively analyzing.
  // If we're already in WAITING_FOR_HUMAN_REVIEW or any other non-ANALYZING
  // status, return null so the loop termination logic handles it — prevents
  // repeated COMPLETE_REVIEW firings that cause the same-state transition warning.
  if (workflowState.status !== WORKFLOW_STATUSES.ANALYZING) return null;

  const findings = workflowState.agentFindings;

  // Step 1 — document agent must always run first.
  if (!findings[AGENT_IDS.DOCUMENT_INTELLIGENCE]) {
    return { action: SUPERVISOR_ACTIONS.DELEGATE_TO_AGENT,
             targetAgent: AGENT_IDS.DOCUMENT_INTELLIGENCE,
             reason: 'Document Intelligence must run first (deterministic)' };
  }

  // Step 2 — run each risk agent in order, once document findings exist.
  for (const agentId of [AGENT_IDS.COMMERCIAL_RISK, AGENT_IDS.LEGAL_RISK, AGENT_IDS.VENDOR_RISK]) {
    if (!findings[agentId]) {
      return { action: SUPERVISOR_ACTIONS.DELEGATE_TO_AGENT,
               targetAgent: agentId,
               reason: `${agentId} has not run yet (deterministic)` };
    }
  }

  // Step 3 — all agents done: complete the review.
  const allDone = AGENT_SEQUENCE.every(id => findings[id] !== null);
  if (allDone) {
    return { action: SUPERVISOR_ACTIONS.COMPLETE_REVIEW,
             reason: 'All agents complete — finalising review (deterministic)' };
  }

  return null; // needs supervisor LLM
}

/**
 * Main agentic loop — runs until terminal status or budget exhausted.
 *
 * Uses a deterministic fast-path for routine steps so the supervisor LLM is
 * only called when a real decision is needed (CRITICAL finding, failed agent,
 * escalation). Typical happy path: 0 supervisor model calls.
 */
async function runLoop(workflowState, budget) {
  workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.ANALYZING);
  await save(workflowState);

  while (!isTerminalStatus(workflowState.status) && budget.canProceed()) {
    budget.incrementSteps();

    // ── Deterministic fast-path ────────────────────────────────────────────
    const auto = getDeterministicAction(workflowState);
    let decision;

    if (auto) {
      decision = auto;
      log.stepStart({
        stepNumber:  budget._steps,
        action:      decision.action,
        targetAgent: decision.targetAgent || null,
        toolName:    null,
        reason:      decision.reason,
      });
    } else {
      // ── Supervisor LLM — only for genuinely ambiguous situations ─────────
      log.budgetStatus(budget.toJSON());
      try {
        budget.incrementModelCalls();
        decision = await supervisorAgent.decide(workflowState, budget.toJSON());
      } catch (err) {
        log.error(`Supervisor failed: ${err.message}`);
        workflowState = failWorkflow(workflowState, `Supervisor error: ${err.message}`);
        break;
      }

      log.stepStart({
        stepNumber:  budget._steps,
        action:      decision.action,
        targetAgent: decision.targetAgent || null,
        toolName:    decision.toolName    || null,
        reason:      decision.reason,
      });
      log.supervisorDecision({
        action:      decision.action,
        targetAgent: decision.targetAgent,
        toolName:    decision.toolName,
        reason:      decision.reason,
      });
    }

    const stepTrace = createStepTrace({
      stepNumber:  budget._steps,
      action:      decision.action,
      targetAgent: decision.targetAgent || null,
      toolName:    decision.toolName    || null,
      input:       { reason: decision.reason, toolArguments: decision.toolArguments },
    });

    workflowState.steps.push(stepTrace);

    switch (decision.action) {

      case SUPERVISOR_ACTIONS.DELEGATE_TO_AGENT:
        workflowState = await handleAgentDelegation(workflowState, decision, stepTrace, budget);
        break;

      case SUPERVISOR_ACTIONS.CALL_TOOL:
        workflowState = await handleToolCall(workflowState, decision, stepTrace, budget);
        break;

      case SUPERVISOR_ACTIONS.REQUEST_HUMAN_REVIEW: {
        log.humanEscalation({ reviewId: workflowState.reviewId, reason: decision.reason, urgency: 'HIGH' });
        const result = await requestHumanApproval({
          workflowState,
          reason:   decision.reason,
          urgency:  'HIGH',
          findings: gatherCriticalFindings(workflowState),
        });
        finalizeStepTrace(stepTrace, { outcome: 'success', output: result });
        workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW);
        break;
      }

      case SUPERVISOR_ACTIONS.COMPLETE_REVIEW:
        workflowState = await handleCompleteReview(workflowState, decision, stepTrace);
        break;

      case SUPERVISOR_ACTIONS.FAIL_SAFELY:
        log.error(`Supervisor FAIL_SAFELY: ${decision.reason}`);
        finalizeStepTrace(stepTrace, { outcome: 'error', error: decision.reason });
        workflowState = failWorkflow(workflowState, decision.reason);
        break;

      case SUPERVISOR_ACTIONS.REQUEST_MORE_INFORMATION:
        log.warn(`More information requested: ${decision.reason}`);
        finalizeStepTrace(stepTrace, { outcome: 'success', output: { pendingQuestion: decision.reason } });
        workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.WAITING_FOR_INFORMATION);
        break;

      default:
        finalizeStepTrace(stepTrace, { outcome: 'error', error: `Unknown action: ${decision.action}` });
        workflowState = failWorkflow(workflowState, `Unknown supervisor action: ${decision.action}`);
    }

    workflowState.updatedAt = new Date().toISOString();
    await save(workflowState);

    if (isTerminalStatus(workflowState.status)) break;
  }

  if (!isTerminalStatus(workflowState.status) && !budget.canProceed()) {
    const reason = budget.exhaustionReason() || 'Budget exhausted';
    log.warn(`Budget exhausted: ${reason}`);
    workflowState = failWorkflow(workflowState, reason);
    await save(workflowState);
  }

  return workflowState;
}

// ── Per-agent retry configuration ─────────────────────────────────────────────
const AGENT_MAX_RETRIES  = 2;      // up to 3 total attempts per agent
const AGENT_BASE_BACKOFF = 500;    // ms — doubles on each retry

// Critical agents: failure after max retries escalates to human review instead
// of failing the workflow outright.
const ESCALATE_ON_FAILURE = new Set([
  AGENT_IDS.DOCUMENT_INTELLIGENCE,
  AGENT_IDS.COMMERCIAL_RISK,
  AGENT_IDS.LEGAL_RISK,
]);

function categorizeAgentError(errorMsg) {
  const m = (errorMsg || '').toLowerCase();
  if (m.includes('timeout'))                           return 'MODEL_TIMEOUT';
  if (m.includes('rate limit') || m.includes('429'))   return 'MODEL_RATE_LIMIT';
  if (m.includes('invalid json') || m.includes('missing riskscore')) return 'INVALID_MODEL_OUTPUT';
  if (m.includes('policy retrieval') || m.includes('retrieval failed')) return 'POLICY_RETRIEVAL_FAILURE';
  if (m.includes('authorization'))                     return 'TOOL_AUTHORIZATION_FAILURE';
  if (m.includes('validation'))                        return 'TOOL_VALIDATION_FAILURE';
  if (m.includes('storage') || m.includes('persistence')) return 'PERSISTENCE_FAILURE';
  if (m.includes('injection') || m.includes('security violation')) return 'SECURITY_VIOLATION';
  return 'UNKNOWN_ERROR';
}

// ── Action handlers ───────────────────────────────────────────────────────────

async function handleAgentDelegation(workflowState, decision, stepTrace, budget) {
  const agentId = decision.targetAgent;
  const agent   = AGENTS[agentId];

  if (!agent) {
    log.agentError(agentId, `Unknown agent ID — not registered`);
    finalizeStepTrace(stepTrace, { outcome: 'error', error: `Unknown agent: "${agentId}"` });
    return failWorkflow(workflowState, `Supervisor delegated to unknown agent "${agentId}"`);
  }

  // Ensure tracking arrays exist
  if (!workflowState.agentAttempts) workflowState.agentAttempts = {};
  if (!workflowState.agentErrors)   workflowState.agentErrors   = {};
  if (!workflowState.agentAttempts[agentId]) workflowState.agentAttempts[agentId] = 0;
  if (!workflowState.agentErrors[agentId])   workflowState.agentErrors[agentId]   = [];

  const maxAttempts = AGENT_MAX_RETRIES + 1;
  let result;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      const delay = AGENT_BASE_BACKOFF * Math.pow(2, attempt - 2);
      log.warn(`Retrying ${agentId} (attempt ${attempt}/${maxAttempts}) after ${delay}ms backoff`);
      await new Promise(r => setTimeout(r, delay));
    }

    log.agentStart(agentId);
    budget.incrementModelCalls();
    workflowState.agentAttempts[agentId] = attempt;
    metrics.agentInvoked(agentId);
    const _agentStart = Date.now();

    result = await agent.run(workflowState);

    if (result.success) {
      metrics.agentCompleted(agentId, { success: true, durationMs: Date.now() - _agentStart, attempts: attempt });
      workflowState.lastSuccessfulAgentStep = agentId;
      break;
    }

    lastError = result.error || 'Unknown agent failure';
    metrics.agentCompleted(agentId, { success: false, durationMs: Date.now() - _agentStart, attempts: attempt });
    const errorCategory = categorizeAgentError(lastError);

    workflowState.agentErrors[agentId].push({
      attempt,
      error:    lastError,
      category: errorCategory,
      at:       new Date().toISOString(),
    });

    log.agentError(agentId, `[${errorCategory}] attempt ${attempt}: ${lastError}`);

    // Security violations should not be retried
    if (errorCategory === 'SECURITY_VIOLATION') break;
  }

  if (!result.success) {
    finalizeStepTrace(stepTrace, { outcome: 'error', error: lastError });

    if (ESCALATE_ON_FAILURE.has(agentId)) {
      log.warn(`${agentId} failed after ${workflowState.agentAttempts[agentId]} attempts — escalating to human review`);
      workflowState.humanReviewRequest = {
        reason:      `Agent ${agentId} failed after ${workflowState.agentAttempts[agentId]} attempts: ${lastError}`,
        urgency:     'HIGH',
        agentFailure: { agentId, errors: workflowState.agentErrors[agentId] },
        requestedAt: new Date().toISOString(),
      };
      workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW);
    } else {
      // Non-critical agent failure (e.g., vendor risk) — log and continue
      workflowState.agentFindings[agentId] = { skipped: true, reason: lastError };
    }
    return workflowState;
  }

  // Validate agent output structure
  const agentSchemaName = agentId === AGENT_IDS.DOCUMENT_INTELLIGENCE
    ? 'documentAgentOutput'
    : ['commercial-risk-agent', 'legal-risk-agent'].includes(agentId)
      ? 'riskAgentOutput'
      : null;

  if (agentSchemaName && result.findings) {
    const validation = validate(agentSchemaName, result.findings);
    if (!validation.valid) {
      log.warn(`Agent output validation warning for ${agentId}: ${validation.errors.map(e => e.issue).join('; ')}`);
      result.findings._validationWarnings = validation.errors;
    }
  }

  workflowState.agentFindings[agentId] = result.findings;

  // Track per-agent grounding status on the findings object for aggregation later
  if (result.groundingStatus && workflowState.agentFindings[agentId]) {
    workflowState.agentFindings[agentId]._groundingStatus = result.groundingStatus;
    workflowState.agentFindings[agentId]._policyRetrievalStatus = result.policyRetrievalStatus;
  }

  log.agentSuccess(agentId, {
    riskScore:       result.findings?.riskScore,
    recommendation:  result.findings?.recommendation,
    findingCount:    (result.findings?.findings || []).length,
    attempts:        workflowState.agentAttempts[agentId],
    cost:            result.cost,
    latency:         result.latency,
  });

  finalizeStepTrace(stepTrace, {
    outcome: 'success',
    output:  { agentId, recommendation: result.findings?.recommendation, riskScore: result.findings?.riskScore },
    usage:   result.usage,
    cost:    result.cost,
    latency: result.latency,
  });

  return workflowState;
}

async function handleToolCall(workflowState, decision, stepTrace, budget) {
  const toolName = decision.toolName;
  const toolArgs = decision.toolArguments || {};

  const toolFn = TOOLS[toolName];
  if (!toolFn) {
    log.toolError(toolName, 'not implemented');
    finalizeStepTrace(stepTrace, { outcome: 'error', error: `Tool not implemented: "${toolName}"` });
    return failWorkflow(workflowState, `Tool "${toolName}" is not implemented`);
  }

  log.toolStart(toolName, toolArgs);
  budget.incrementToolCalls();

  // Route through the governed executor (authorization, schema validation, timeout, audit)
  const execResult = await executeTool({
    requestingAgent:   AGENT_IDS.SUPERVISOR,
    toolName,
    arguments:         toolArgs,
    workflowContext:   workflowState,
    traceContext:      { traceId: workflowState.reviewId, stepNumber: budget._steps },
    toolImplementation: toolFn,
  });

  if (!execResult.success) {
    const errMsg = execResult.error?.message || 'Tool execution failed';
    log.toolError(toolName, errMsg);
    finalizeStepTrace(stepTrace, { outcome: 'error', error: errMsg });
    // Authorization failures and input failures do not fail the workflow — they log and continue
    if (['TOOL_AUTHORIZATION_FAILED', 'TOOL_INPUT_VALIDATION_FAILED'].includes(execResult.error?.errorCode)) {
      return workflowState;
    }
    return workflowState;
  }

  const toolResult  = execResult.output;
  const toolSummary = summarizeTool(toolName, toolResult);
  workflowState.toolResults.push({
    toolName,
    args:     toolArgs,
    result:   toolResult,
    calledAt: new Date().toISOString(),
    latencyMs: execResult.latencyMs,
    attempts:  execResult.attempts,
  });
  finalizeStepTrace(stepTrace, { outcome: 'success', output: { toolName, summary: toolSummary }, latency: execResult.latencyMs });

  // Side-effect: if the tool updated the workflow status, apply the transition
  if (toolResult?.status && toolResult.status !== workflowState.status) {
    const t = transition(workflowState.status, toolResult.status);
    if (t.ok) workflowState.status = t.status;
  }

  return workflowState;
}

async function handleCompleteReview(workflowState, decision, stepTrace) {
  // ── Step 0: Aggregate grounding status across all agents ──────────────────
  // RETRIEVAL_FAILED from any agent blocks autonomous approval — an analysis
  // built on unavailable policy data cannot be trusted without human review.
  workflowState.groundingStatus = aggregateGroundingStatus(workflowState);

  if (workflowState.groundingStatus === 'RETRIEVAL_FAILED') {
    log.warn(`Grounding status RETRIEVAL_FAILED — routing to human review without autonomous decision`);
    finalizeStepTrace(stepTrace, {
      outcome: 'success',
      output:  { blocked: 'RETRIEVAL_FAILED', reason: 'Policy retrieval failed for one or more agents' },
    });
    workflowState.humanReviewRequest = {
      reason:      'Policy retrieval failed during agent analysis. Human review required — autonomous decision blocked.',
      urgency:     'HIGH',
      groundingStatus: 'RETRIEVAL_FAILED',
      requestedAt: new Date().toISOString(),
    };
    workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW);
    return workflowState;
  }

  // ── Step 1: Run deterministic policy engine ───────────────────────────────
  // Policy engine results override agent recommendations for mandatory outcomes.
  let policyResult;
  try {
    policyResult = runPolicyEngine(workflowState);
    workflowState.policyEngineResults = policyResult;
    log.policyEngineResult(policyResult);
    metrics.policyEngineRan(policyResult);
  } catch (err) {
    log.error(`Policy engine failed: ${err.message} — defaulting to human review`);
    workflowState.policyEngineResults = null;
    // Policy engine failure must not silently allow autonomous approval
    finalizeStepTrace(stepTrace, { outcome: 'error', error: `Policy engine error: ${err.message}` });
    workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW);
    workflowState.humanReviewRequest = {
      reason:      `Policy engine failed to evaluate rules: ${err.message}`,
      urgency:     'HIGH',
      requestedAt: new Date().toISOString(),
    };
    return workflowState;
  }

  // ── Step 2: Apply mandatory policy outcomes FIRST ─────────────────────────
  // Mandatory rules cannot be overridden by agent recommendations.
  if (policyResult.blocksApproval) {
    // Record the AI recommendation based on agent consensus (for audit purposes)
    const conflictReport = detectConflicts(workflowState.agentFindings);
    const resolution     = resolveConflicts(conflictReport);
    workflowState.conflictResolution = resolution;
    workflowState.aiRecommendation   = {
      recommendation: resolution.resolved,
      resolution:     resolution.explanation,
      hadConflicts:   resolution.hadConflicts,
      completedAt:    new Date().toISOString(),
      overriddenByPolicyEngine: true,
    };

    // Determine status from policy engine outcome
    let mandatoryStatus;
    if (policyResult.overallDecision === 'REJECT') {
      // REJECT is still routed to human review for final authorization.
      // The policy engine recommends rejection but a human must confirm.
      mandatoryStatus = WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW;
    } else {
      mandatoryStatus = WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW;
    }

    workflowState.humanReviewRequest = {
      reason:                `Mandatory policy rules triggered: ${policyResult.summary}`,
      urgency:               policyResult.criticalRuleCount > 0 ? 'CRITICAL' : 'HIGH',
      policyOutcome:         policyResult.overallDecision,
      requiresLegalReviewer: policyResult.requiresLegalReviewer,
      firedRuleIds:          policyResult.firedRules.map(r => r.ruleId),
      requestedAt:           new Date().toISOString(),
    };

    finalizeStepTrace(stepTrace, {
      outcome: 'success',
      output:  {
        policyDecision:   policyResult.overallDecision,
        blockedApproval:  true,
        firedRules:       policyResult.firedRules.map(r => r.ruleId),
        status:           mandatoryStatus,
      },
    });

    workflowState = applyTransition(workflowState, mandatoryStatus);
    return workflowState;
  }

  // ── Step 3: No mandatory rules — proceed to agent conflict resolution ─────
  const conflictReport = detectConflicts(workflowState.agentFindings);
  const resolution     = resolveConflicts(conflictReport);
  log.conflictResolution(resolution);
  workflowState.conflictResolution = resolution;

  const finalRec = resolution.resolved;

  let finalStatus;
  if (finalRec === 'APPROVE')             finalStatus = WORKFLOW_STATUSES.APPROVED;
  else if (finalRec === 'APPROVE_WITH_REVIEW') finalStatus = WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION;
  else if (finalRec === 'REJECT')         finalStatus = WORKFLOW_STATUSES.REJECTED;
  else                                    finalStatus = WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW;

  workflowState.aiRecommendation = {
    recommendation:  finalRec,
    resolution:      resolution.explanation,
    hadConflicts:    resolution.hadConflicts,
    completedAt:     new Date().toISOString(),
    overriddenByPolicyEngine: false,
  };

  // For non-autonomous approvals route to human review
  if (finalStatus !== WORKFLOW_STATUSES.APPROVED && finalStatus !== WORKFLOW_STATUSES.REJECTED) {
    workflowState.humanReviewRequest = {
      reason:      `AI recommendation: ${finalRec}. Human review required.`,
      urgency:     'STANDARD',
      requestedAt: new Date().toISOString(),
    };
  }

  workflowState.finalDecision = workflowState.aiRecommendation;

  finalizeStepTrace(stepTrace, {
    outcome: 'success',
    output:  { finalRecommendation: finalRec, status: finalStatus, policyDecision: 'PASS' },
  });

  workflowState = applyTransition(workflowState, finalStatus);
  return workflowState;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function applyTransition(workflowState, targetStatus) {
  const t = transition(workflowState.status, targetStatus);
  if (!t.ok) {
    console.warn(`[StateMachine] ${t.error} — keeping status "${workflowState.status}"`);
    return workflowState;
  }
  workflowState.status    = t.status;
  workflowState.updatedAt = new Date().toISOString();
  return workflowState;
}

function failWorkflow(workflowState, reason) {
  workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.FAILED);
  workflowState.finalDecision = {
    recommendation: 'FAILED',
    reason,
    failedAt: new Date().toISOString(),
  };
  return workflowState;
}

// Returns the worst grounding status across all agent results.
// RETRIEVAL_FAILED > PARTIALLY_GROUNDED > FULLY_GROUNDED > PENDING
function aggregateGroundingStatus(workflowState) {
  const RANK = { RETRIEVAL_FAILED: 3, PARTIALLY_GROUNDED: 2, FULLY_GROUNDED: 1, PENDING: 0 };
  let worst = 'PENDING';
  for (const [agentId, result] of Object.entries(workflowState.agentFindings)) {
    if (!result || result.skipped) continue;
    const gs = result._groundingStatus || 'PENDING';
    if ((RANK[gs] || 0) > (RANK[worst] || 0)) worst = gs;
  }
  return worst;
}

function gatherCriticalFindings(workflowState) {
  const findings = [];
  for (const agentResult of Object.values(workflowState.agentFindings)) {
    if (!agentResult?.findings) continue;
    for (const f of (agentResult.findings || [])) {
      if (f.risk === 'CRITICAL' || f.risk === 'HIGH') findings.push(f);
    }
  }
  return findings;
}

function summarizeTool(toolName, result) {
  if (toolName === 'retrieve_company_policy') return `Retrieved ${result.count || 0} policy sections`;
  if (toolName === 'retrieve_approved_clause') return `Retrieved ${result.count || 0} approved clauses`;
  if (toolName === 'get_vendor_risk_profile')  return `Vendor risk: ${result.riskTier || 'unknown'}`;
  if (toolName === 'calculate_financial_exposure') return `Max exposure: USD ${result.totalMaxExposureUSD || 0}`;
  if (toolName === 'request_human_approval')   return `Escalation sent, email: ${result.emailSent}`;
  if (toolName === 'update_review_status')     return `Status → ${result.newStatus}`;
  return 'completed';
}

/**
 * Load an existing workflow state by review ID.
 */
async function getReview(reviewId) {
  return load(reviewId);
}

/**
 * Resume a workflow that is paused at WAITING_FOR_INFORMATION.
 * Transitions back to ANALYZING and re-runs the agent loop.
 *
 * @param {string} reviewId
 * @param {object} opts — { resumedBy, resumedByRole, additionalContext }
 * @returns {Promise<{ success: boolean, workflowState?: object, errors?: string[] }>}
 */
async function resumeReview(reviewId, { resumedBy, resumedByRole, additionalContext } = {}) {
  let workflowState;
  try {
    workflowState = await load(reviewId);
  } catch (err) {
    return { success: false, errors: [`Storage error: ${err.message}`] };
  }
  if (!workflowState) {
    return { success: false, errors: [`Review not found: "${reviewId}"`] };
  }

  const resumableStatuses = new Set([
    WORKFLOW_STATUSES.WAITING_FOR_INFORMATION,
    WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW,
  ]);
  if (!resumableStatuses.has(workflowState.status)) {
    return { success: false, errors: [`Workflow status "${workflowState.status}" is not resumable`] };
  }

  // Append resume event to audit trail
  workflowState.auditTrail = workflowState.auditTrail || [];
  workflowState.auditTrail.push({
    eventType:        'WORKFLOW_RESUMED',
    resumedBy:        resumedBy || 'system',
    resumedByRole:    resumedByRole || null,
    additionalContext: additionalContext || null,
    resumedAt:        new Date().toISOString(),
    fromStatus:       workflowState.status,
  });

  // Transition back to ANALYZING
  const t = transition(workflowState.status, WORKFLOW_STATUSES.ANALYZING);
  if (!t.ok) {
    // Some states can't transition to ANALYZING — try as-is
    log.warn(`Cannot transition from ${workflowState.status} to ANALYZING: ${t.error}`);
    return { success: false, errors: [t.error] };
  }
  workflowState.status    = WORKFLOW_STATUSES.ANALYZING;
  workflowState.updatedAt = new Date().toISOString();
  await save(workflowState);

  // Re-run the agent loop with remaining budget
  const budget = new ExecutionBudget();
  try {
    workflowState = await runLoop(workflowState, budget);
  } catch (err) {
    log.error(`Resume loop error: ${err.message}`);
    workflowState = applyTransition(workflowState, WORKFLOW_STATUSES.FAILED);
    workflowState.finalDecision = { error: err.message, failedAt: new Date().toISOString() };
    await save(workflowState);
  }

  return { success: true, workflowState };
}

module.exports = { startReview, getReview, resumeReview };
