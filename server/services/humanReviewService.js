'use strict';

/**
 * Human Review Service
 *
 * Governs all reviewer actions on a workflow.
 *
 * Architectural principles enforced here:
 *  - Human decisions are immutable once recorded.
 *  - A reason is mandatory for any override.
 *  - An exception ID is mandatory for APPROVED_WITH_EXCEPTION.
 *  - Only authorized roles may set certain outcomes.
 *  - MANDATORY_LEGAL_REVIEW policy outcomes require a 'legal' reviewer role.
 *  - Every decision generates an audit event.
 *  - Final status changes occur through the governed workflow state machine.
 */

const { save, load }        = require('../storage/workflowRepository');
const { appendEvent }       = require('../storage/auditRepository');
const { transition }        = require('../orchestration/stateMachine');
const { WORKFLOW_STATUSES } = require('../schemas/workflowSchemas');
const log                   = require('../observability/logger');

// ── Role authorization ────────────────────────────────────────────────────────
// Maps reviewer roles to the outcomes they are permitted to set.
const ROLE_PERMISSIONS = {
  legal:       new Set(['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'NEEDS_MORE_INFORMATION', 'NEEDS_MORE_ANALYSIS']),
  compliance:  new Set(['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'NEEDS_MORE_INFORMATION', 'NEEDS_MORE_ANALYSIS']),
  procurement: new Set(['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'NEEDS_MORE_INFORMATION', 'NEEDS_MORE_ANALYSIS']),
  cfo:         new Set(['APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED']),
};

// Decisions that map to terminal workflow statuses
const DECISION_TO_STATUS = {
  APPROVED:               WORKFLOW_STATUSES.APPROVED,
  APPROVED_WITH_EXCEPTION:WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION,
  REJECTED:               WORKFLOW_STATUSES.REJECTED,
  NEEDS_MORE_INFORMATION: WORKFLOW_STATUSES.WAITING_FOR_INFORMATION,
  NEEDS_MORE_ANALYSIS:    WORKFLOW_STATUSES.ANALYZING,
};

// Decisions that require a non-empty reason
const DECISIONS_REQUIRING_REASON = new Set([
  'APPROVED_WITH_EXCEPTION', 'REJECTED', 'NEEDS_MORE_INFORMATION', 'NEEDS_MORE_ANALYSIS',
]);

// Valid decision values
const VALID_DECISIONS = new Set(Object.keys(DECISION_TO_STATUS));

/**
 * Validate a reviewer decision payload.
 *
 * @param {object} payload
 * @param {object} workflowState
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validateDecision(payload, workflowState) {
  const errors = [];
  const { decision, reviewerId, reviewerRole, reason, exceptionId } = payload;

  if (!decision || !VALID_DECISIONS.has(decision)) {
    errors.push(`decision must be one of: ${[...VALID_DECISIONS].join(', ')}`);
  }

  if (!reviewerId || typeof reviewerId !== 'string' || reviewerId.trim().length === 0) {
    errors.push('reviewerId is required');
  }

  if (!reviewerRole || typeof reviewerRole !== 'string') {
    errors.push('reviewerRole is required');
  } else if (!ROLE_PERMISSIONS[reviewerRole]) {
    errors.push(`reviewerRole must be one of: ${Object.keys(ROLE_PERMISSIONS).join(', ')}`);
  }

  if (errors.length > 0) return { valid: false, errors };

  // Role authorization check
  const permitted = ROLE_PERMISSIONS[reviewerRole];
  if (!permitted.has(decision)) {
    errors.push(`Role "${reviewerRole}" is not authorized to set decision "${decision}"`);
  }

  // Mandatory legal reviewer for policy engine MANDATORY_LEGAL_REVIEW outcomes
  const policyResult = workflowState.policyEngineResults;
  if (
    policyResult?.requiresLegalReviewer &&
    decision !== 'NEEDS_MORE_INFORMATION' &&
    decision !== 'NEEDS_MORE_ANALYSIS' &&
    reviewerRole !== 'legal' &&
    reviewerRole !== 'cfo'
  ) {
    errors.push(
      'This contract has a mandatory legal review policy rule. Only a legal or CFO reviewer may approve, reject, or grant an exception.'
    );
  }

  // Reason is mandatory for overrides
  if (DECISIONS_REQUIRING_REASON.has(decision)) {
    if (!reason || typeof reason !== 'string' || reason.trim().length < 10) {
      errors.push(`A reason (minimum 10 characters) is required when decision is "${decision}"`);
    }
  }

  // Exception ID is mandatory for APPROVED_WITH_EXCEPTION
  if (decision === 'APPROVED_WITH_EXCEPTION') {
    if (!exceptionId || typeof exceptionId !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(exceptionId)) {
      errors.push('exceptionId is required for APPROVED_WITH_EXCEPTION (alphanumeric, 3-64 chars)');
    }
  }

  // Workflow must be in a state that accepts human input
  const reviewableStatuses = new Set([
    WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW,
    WORKFLOW_STATUSES.WAITING_FOR_INFORMATION,
    WORKFLOW_STATUSES.ANALYZING, // allow during re-analysis
  ]);
  if (!reviewableStatuses.has(workflowState.status)) {
    errors.push(`Workflow is in status "${workflowState.status}" which does not accept human decisions`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Record a human reviewer decision and transition the workflow.
 *
 * @param {string} reviewId
 * @param {object} payload  — { decision, reviewerId, reviewerRole, reason, exceptionId, comments }
 * @returns {Promise<{ success: boolean, workflowState?: object, errors?: string[] }>}
 */
async function recordDecision(reviewId, payload) {
  // Load current state
  let workflowState;
  try {
    workflowState = await load(reviewId);
  } catch (err) {
    return { success: false, errors: [`Storage error: ${err.message}`] };
  }
  if (!workflowState) {
    return { success: false, errors: [`Review not found: "${reviewId}"`] };
  }

  // Idempotency: if the decision has already been recorded with the same outcome, return success
  if (workflowState.humanDecision?.decision === payload.decision &&
      workflowState.humanDecision?.reviewerId === payload.reviewerId) {
    return { success: true, workflowState, idempotent: true };
  }

  // Validate
  const validation = validateDecision(payload, workflowState);
  if (!validation.valid) {
    return { success: false, errors: validation.errors };
  }

  const { decision, reviewerId, reviewerRole, reason, exceptionId, comments } = payload;
  const targetStatus = DECISION_TO_STATUS[decision];
  const now          = new Date().toISOString();

  // Attempt state machine transition
  const t = transition(workflowState.status, targetStatus);
  if (!t.ok) {
    return { success: false, errors: [`State transition failed: ${t.error}`] };
  }

  // Record the human decision
  const humanDecision = {
    decision,
    reviewerId,
    reviewerRole,
    reason:      reason || null,
    exceptionId: exceptionId || null,
    comments:    comments || null,
    decidedAt:   now,
    previousStatus:  workflowState.status,
    aiRecommendation: workflowState.aiRecommendation?.recommendation || null,
    policyOutcome:   workflowState.policyEngineResults?.overallDecision || null,
    overrodeAI: decision !== workflowState.aiRecommendation?.recommendation,
  };

  // Update workflow state (immutable decision record)
  workflowState.humanDecision = humanDecision;
  workflowState.status        = t.status;
  workflowState.updatedAt     = now;

  // For non-terminal outcomes (re-analysis, more info) append to audit trail
  // For terminal outcomes update finalDecision
  if ([WORKFLOW_STATUSES.APPROVED, WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION, WORKFLOW_STATUSES.REJECTED].includes(targetStatus)) {
    workflowState.finalDecision = {
      recommendation: decision,
      decidedBy:      reviewerId,
      decidedByRole:  reviewerRole,
      reason,
      exceptionId:    exceptionId || null,
      decidedAt:      now,
      isHumanDecision: true,
    };
  }

  // Append to in-state audit trail
  workflowState.auditTrail = workflowState.auditTrail || [];
  workflowState.auditTrail.push({
    eventType:  'HUMAN_DECISION',
    ...humanDecision,
  });

  // Persist workflow state
  try {
    await save(workflowState);
  } catch (err) {
    return { success: false, errors: [`Failed to persist decision: ${err.message}`] };
  }

  // Append to external audit log (append-only JSONL)
  try {
    await appendEvent(reviewId, {
      eventType:    'HUMAN_DECISION',
      reviewId,
      contractId:   workflowState.contractId,
      vendor:       workflowState.vendor,
      decision,
      reviewerId,
      reviewerRole,
      reason:       reason || null,
      exceptionId:  exceptionId || null,
      comments:     comments || null,
      fromStatus:   humanDecision.previousStatus,
      toStatus:     targetStatus,
      overrodeAI:   humanDecision.overrodeAI,
    });
  } catch (auditErr) {
    // Audit write failure must not roll back the decision
    log.warn(`Audit write failed for ${reviewId}: ${auditErr.message}`);
  }

  log.humanDecision({ reviewId, decision, reviewerId, reviewerRole, overrodeAI: humanDecision.overrodeAI });

  return { success: true, workflowState };
}

/**
 * Request additional information from the submitter — pauses the workflow.
 */
async function requestInformation(reviewId, payload) {
  const { reviewerId, reviewerRole, question, reason } = payload;
  const errors = [];

  if (!reviewerId) errors.push('reviewerId is required');
  if (!question || question.trim().length < 5) errors.push('question must be at least 5 characters');
  if (errors.length > 0) return { success: false, errors };

  let workflowState;
  try { workflowState = await load(reviewId); }
  catch (err) { return { success: false, errors: [`Storage error: ${err.message}`] }; }
  if (!workflowState) return { success: false, errors: [`Review not found: "${reviewId}"`] };

  return recordDecision(reviewId, {
    decision:     'NEEDS_MORE_INFORMATION',
    reviewerId,
    reviewerRole: reviewerRole || 'compliance',
    reason:       reason || question,
    comments:     question,
  });
}

/**
 * Request additional AI analysis — resumes the workflow loop.
 */
async function requestAnalysis(reviewId, payload) {
  const { reviewerId, reviewerRole, instruction } = payload;
  const errors = [];

  if (!reviewerId) errors.push('reviewerId is required');
  if (!instruction || instruction.trim().length < 5) errors.push('instruction must be at least 5 characters');
  if (errors.length > 0) return { success: false, errors };

  return recordDecision(reviewId, {
    decision:     'NEEDS_MORE_ANALYSIS',
    reviewerId,
    reviewerRole: reviewerRole || 'compliance',
    reason:       instruction,
  });
}

module.exports = {
  recordDecision,
  requestInformation,
  requestAnalysis,
  validateDecision,
  VALID_DECISIONS,
  ROLE_PERMISSIONS,
};
