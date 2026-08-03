'use strict';

const { WORKFLOW_STATUSES } = require('../schemas/workflowSchemas');

// Valid transitions: from → Set of allowed "to" statuses
const TRANSITIONS = {
  [WORKFLOW_STATUSES.RECEIVED]: new Set([
    WORKFLOW_STATUSES.ANALYZING,
    WORKFLOW_STATUSES.FAILED,
  ]),
  [WORKFLOW_STATUSES.ANALYZING]: new Set([
    WORKFLOW_STATUSES.WAITING_FOR_INFORMATION,
    WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW,
    WORKFLOW_STATUSES.APPROVED,
    WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION,
    WORKFLOW_STATUSES.REJECTED,
    WORKFLOW_STATUSES.FAILED,
  ]),
  [WORKFLOW_STATUSES.WAITING_FOR_INFORMATION]: new Set([
    WORKFLOW_STATUSES.ANALYZING,
    WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW,
    WORKFLOW_STATUSES.FAILED,
  ]),
  [WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW]: new Set([
    WORKFLOW_STATUSES.ANALYZING,             // reviewer requests more analysis
    WORKFLOW_STATUSES.WAITING_FOR_INFORMATION,
    WORKFLOW_STATUSES.APPROVED,
    WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION,
    WORKFLOW_STATUSES.REJECTED,
    WORKFLOW_STATUSES.FAILED,
  ]),
  // Terminal statuses have no outbound transitions
  [WORKFLOW_STATUSES.APPROVED]:               new Set(),
  [WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION]:new Set(),
  [WORKFLOW_STATUSES.REJECTED]:               new Set(),
  [WORKFLOW_STATUSES.FAILED]:                 new Set(),
};

/**
 * Attempt a workflow status transition.
 *
 * @param {string} currentStatus
 * @param {string} targetStatus
 * @returns {{ ok: boolean, status: string, error?: string }}
 */
function transition(currentStatus, targetStatus) {
  const allowed = TRANSITIONS[currentStatus];

  // Unknown status
  if (!allowed) {
    return { ok: false, status: currentStatus, error: `Unknown status: "${currentStatus}"` };
  }

  // Statuses with an empty outbound set are truly terminal (APPROVED, REJECTED, etc.)
  // WAITING_FOR_HUMAN_REVIEW still has outbound transitions for when a human acts.
  if (allowed.size === 0) {
    return { ok: false, status: currentStatus, error: `Cannot transition from terminal status "${currentStatus}"` };
  }

  if (!allowed.has(targetStatus)) {
    return { ok: false, status: currentStatus, error: `Transition "${currentStatus}" → "${targetStatus}" is not permitted` };
  }

  return { ok: true, status: targetStatus };
}

/**
 * Check whether a transition is valid without applying it.
 */
function canTransition(currentStatus, targetStatus) {
  return transition(currentStatus, targetStatus).ok;
}

module.exports = { transition, canTransition, TRANSITIONS };
