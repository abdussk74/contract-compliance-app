'use strict';

// ── Workflow statuses ─────────────────────────────────────────────────────────
const WORKFLOW_STATUSES = Object.freeze({
  RECEIVED:               'RECEIVED',
  ANALYZING:              'ANALYZING',
  WAITING_FOR_INFORMATION:'WAITING_FOR_INFORMATION',
  WAITING_FOR_HUMAN_REVIEW:'WAITING_FOR_HUMAN_REVIEW',
  APPROVED:               'APPROVED',
  APPROVED_WITH_EXCEPTION:'APPROVED_WITH_EXCEPTION',
  REJECTED:               'REJECTED',
  FAILED:                 'FAILED',
});

// WAITING_FOR_HUMAN_REVIEW is terminal for the AI engine — the loop stops here
// and a human acts on the review externally. The state machine still allows
// outbound transitions (APPROVED/REJECTED/FAILED) for when that human decision
// arrives, but the agentic loop itself must not continue past this point.
const TERMINAL_STATUSES = new Set([
  WORKFLOW_STATUSES.WAITING_FOR_HUMAN_REVIEW,
  WORKFLOW_STATUSES.APPROVED,
  WORKFLOW_STATUSES.APPROVED_WITH_EXCEPTION,
  WORKFLOW_STATUSES.REJECTED,
  WORKFLOW_STATUSES.FAILED,
]);

// ── Creates a fresh workflow state object ─────────────────────────────────────
// Which agents are active for each submittedByRole.
// Agents absent from the set are pre-marked { skipped: true } and never dispatched.
// null scope = all agents run (supervisor, unset).
const ROLE_AGENT_SCOPE = {
  procurement: new Set(['document-intelligence-agent', 'commercial-risk-agent', 'vendor-risk-agent']),
  legal:       new Set(['document-intelligence-agent', 'legal-risk-agent']),
};

function _agentSlot(agentId, scope) {
  return scope && !scope.has(agentId) ? { skipped: true } : null;
}

function createWorkflowState({ reviewId, contractId, contractText, vendor, contractValue, submittedBy, submittedByRole, role = 'agentic' }) {
  const now   = new Date().toISOString();
  const scope = ROLE_AGENT_SCOPE[submittedByRole] || null;
  return {
    reviewId,
    contractId:      contractId || `CTR-${Date.now()}`,
    status:          WORKFLOW_STATUSES.RECEIVED,
    role,
    createdAt:       now,
    updatedAt:       now,

    // Top-level fields used by supervisor and specialist agents
    vendor:          vendor        || null,
    contractValue:   contractValue || 0,
    contractText:    contractText  || '',
    submittedBy:     submittedBy   || null,
    submittedByRole: submittedByRole || null,

    // Agent findings — keyed by agent ID (matches AGENT_IDS in agentSchemas).
    // Agents not in scope for the submittedByRole are pre-marked { skipped: true }
    // so getDeterministicAction never dispatches them.
    agentFindings: {
      'document-intelligence-agent': _agentSlot('document-intelligence-agent', scope),
      'commercial-risk-agent':       _agentSlot('commercial-risk-agent',       scope),
      'legal-risk-agent':            _agentSlot('legal-risk-agent',            scope),
      'vendor-risk-agent':           _agentSlot('vendor-risk-agent',           scope),
    },

    // Evidence store — formal contract and policy evidence references
    evidenceStore: {
      contractEvidence: {},
      policyEvidence:   {},
    },

    // Tool results log
    toolResults:         [],
    // Policy Engine results (deterministic rule firings) — populated after all agents complete
    policyEngineResults: null,
    // Conflict resolution summary
    conflictResolution:  null,
    // Structured execution steps (trace)
    steps:               [],

    // Evidence grounding status
    policyRetrievalStatus: 'PENDING',   // PENDING | SUCCESS | PARTIAL | FAILED
    groundingStatus:       'PENDING',   // PENDING | FULLY_GROUNDED | PARTIALLY_GROUNDED | UNGROUNDED | RETRIEVAL_FAILED
    groundingFailureReason: null,

    // Per-agent retry and error tracking
    agentAttempts: {
      'document-intelligence-agent': 0,
      'commercial-risk-agent':       0,
      'legal-risk-agent':            0,
      'vendor-risk-agent':           0,
    },
    agentErrors: {
      'document-intelligence-agent': [],
      'commercial-risk-agent':       [],
      'legal-risk-agent':            [],
      'vendor-risk-agent':           [],
    },
    lastSuccessfulAgentStep: null,

    // Human-in-the-loop
    humanReviewRequest: null,        // set when WAITING_FOR_HUMAN_REVIEW
    humanDecision:      null,        // set by reviewer POST /decision
    auditTrail:         [],          // immutable audit events

    aiRecommendation:  null,
    finalDecision:     null,
  };
}

function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(status);
}

module.exports = { WORKFLOW_STATUSES, TERMINAL_STATUSES, createWorkflowState, isTerminalStatus };
