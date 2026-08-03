'use strict';

// ── Allowed supervisor actions ────────────────────────────────────────────────
const SUPERVISOR_ACTIONS = Object.freeze({
  DELEGATE_TO_AGENT:       'DELEGATE_TO_AGENT',
  CALL_TOOL:               'CALL_TOOL',
  REQUEST_MORE_INFORMATION:'REQUEST_MORE_INFORMATION',
  REQUEST_HUMAN_REVIEW:    'REQUEST_HUMAN_REVIEW',
  COMPLETE_REVIEW:         'COMPLETE_REVIEW',
  FAIL_SAFELY:             'FAIL_SAFELY',
});

const VALID_SUPERVISOR_ACTIONS = new Set(Object.values(SUPERVISOR_ACTIONS));

// ── Known agent identifiers ───────────────────────────────────────────────────
const AGENT_IDS = Object.freeze({
  SUPERVISOR:            'supervisor',
  DOCUMENT_INTELLIGENCE: 'document-intelligence-agent',
  COMMERCIAL_RISK:       'commercial-risk-agent',
  LEGAL_RISK:            'legal-risk-agent',
  VENDOR_RISK:           'vendor-risk-agent',
});

// ── Validate a supervisor action object returned by the LLM ──────────────────
function validateSupervisorAction(action) {
  if (!action || typeof action !== 'object') {
    throw new Error('Supervisor action must be a non-null object');
  }
  if (!VALID_SUPERVISOR_ACTIONS.has(action.action)) {
    throw new Error(`Invalid supervisor action: "${action.action}". Must be one of: ${[...VALID_SUPERVISOR_ACTIONS].join(', ')}`);
  }
  if (typeof action.reason !== 'string' || action.reason.trim() === '') {
    throw new Error('Supervisor action must include a non-empty "reason" string');
  }
  if (action.action === 'DELEGATE_TO_AGENT' && !action.targetAgent) {
    throw new Error('DELEGATE_TO_AGENT action requires "targetAgent"');
  }
  if (action.action === 'CALL_TOOL' && !action.toolName) {
    throw new Error('CALL_TOOL action requires "toolName"');
  }
  return true;
}

module.exports = { SUPERVISOR_ACTIONS, VALID_SUPERVISOR_ACTIONS, AGENT_IDS, validateSupervisorAction };
