'use strict';

const { v4: uuidv4 } = require('uuid');

// ── Contract Evidence ─────────────────────────────────────────────────────────
// Represents a specific excerpt from the contract document.
// Never invent page or section numbers — use null when unavailable.
function createContractEvidence({ text, section = null, page = null, confidence = null, clauseType = null }) {
  return {
    evidenceId:          `CE-${uuidv4().split('-')[0].toUpperCase()}`,
    evidenceType:        'CONTRACT',
    sourceDocument:      'vendor-contract',
    text:                typeof text === 'string' ? text.slice(0, 500) : null, // cap at 500 chars
    section:             section  || null,
    page:                page     || null,
    clauseType:          clauseType || null,
    extractionConfidence:confidence !== null ? Math.min(1, Math.max(0, Number(confidence))) : null,
    createdAt:           new Date().toISOString(),
  };
}

// ── Policy Evidence ───────────────────────────────────────────────────────────
// Represents a specific excerpt from a retrieved policy document.
function createPolicyEvidence({ policyId, policyVersion, section = null, text = null, retrievalScore = null, effectiveDate = null }) {
  return {
    evidenceId:    `PE-${uuidv4().split('-')[0].toUpperCase()}`,
    evidenceType:  'POLICY',
    policyId:      policyId || null,
    policyVersion: policyVersion || null,
    effectiveDate: effectiveDate || null,
    section:       section || null,
    text:          typeof text === 'string' ? text.slice(0, 500) : null,
    retrievalScore:retrievalScore !== null ? Math.min(1, Math.max(0, Number(retrievalScore))) : null,
    createdAt:     new Date().toISOString(),
  };
}

// ── Finding ───────────────────────────────────────────────────────────────────
// A material finding from a specialist agent.
// Findings without evidence references are marked UNVERIFIED.
function createFinding({
  agent,
  type,
  severity,
  summary,
  recommendation = null,
  confidence = null,
  contractEvidenceIds = [],
  policyEvidenceIds   = [],
}) {
  const isVerified = contractEvidenceIds.length > 0 || policyEvidenceIds.length > 0;
  return {
    findingId:          `F-${uuidv4().split('-')[0].toUpperCase()}`,
    agent,
    type,
    severity,
    summary,
    recommendation,
    confidence:         confidence !== null ? Math.min(1, Math.max(0, Number(confidence))) : null,
    contractEvidenceIds,
    policyEvidenceIds,
    groundingStatus:    isVerified ? 'GROUNDED' : 'UNVERIFIED',
    createdAt:          new Date().toISOString(),
  };
}

// ── Evidence Store ────────────────────────────────────────────────────────────
// Container for all evidence referenced in a workflow.
function createEvidenceStore() {
  return {
    contractEvidence: {},  // evidenceId → ContractEvidence
    policyEvidence:   {},  // evidenceId → PolicyEvidence
  };
}

function addContractEvidence(store, evidence) {
  store.contractEvidence[evidence.evidenceId] = evidence;
  return evidence.evidenceId;
}

function addPolicyEvidence(store, evidence) {
  store.policyEvidence[evidence.evidenceId] = evidence;
  return evidence.evidenceId;
}

// ── Risk levels ───────────────────────────────────────────────────────────────
const RISK_LEVELS = Object.freeze({ LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH', CRITICAL: 'CRITICAL' });

function riskScoreToLevel(score) {
  if (score <= 3) return RISK_LEVELS.LOW;
  if (score <= 5) return RISK_LEVELS.MEDIUM;
  if (score <= 7) return RISK_LEVELS.HIGH;
  return RISK_LEVELS.CRITICAL;
}

// ── Recommendations ───────────────────────────────────────────────────────────
const RECOMMENDATIONS = Object.freeze({
  APPROVE:            'APPROVE',
  APPROVE_WITH_REVIEW:'APPROVE_WITH_REVIEW',
  MANDATORY_REVIEW:   'MANDATORY_REVIEW',
  REJECT:             'REJECT',
});

// ── Policy engine rule result ─────────────────────────────────────────────────
function createPolicyRuleResult({ ruleId, ruleVersion, severity, outcome, reason, evidenceRefs = [] }) {
  return { ruleId, ruleVersion, severity, outcome, reason, evidenceRefs, firedAt: new Date().toISOString() };
}

module.exports = {
  createContractEvidence,
  createPolicyEvidence,
  createFinding,
  createEvidenceStore,
  addContractEvidence,
  addPolicyEvidence,
  RISK_LEVELS,
  riskScoreToLevel,
  RECOMMENDATIONS,
  createPolicyRuleResult,
};
