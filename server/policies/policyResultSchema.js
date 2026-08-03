'use strict';

/**
 * Schema definitions and validators for policy engine inputs and outputs.
 * Pure validation — no LLM calls.
 */

const VALID_SEVERITIES = new Set(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);
const VALID_OUTCOMES   = new Set(['REJECT', 'MANDATORY_LEGAL_REVIEW', 'MANDATORY_REVIEW', 'WARNING']);
const VALID_DECISIONS  = new Set(['REJECT', 'MANDATORY_LEGAL_REVIEW', 'MANDATORY_REVIEW', 'PASS']);

/**
 * Validate the normalized findings object passed to the policy engine.
 * @param {object} nf
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validateNormalizedFindings(nf) {
  const errors = [];

  if (!nf || typeof nf !== 'object') {
    return { valid: false, errors: ['normalizedFindings must be a non-null object'] };
  }

  if (typeof nf.contractValueUSD !== 'number' || nf.contractValueUSD < 0) {
    errors.push('contractValueUSD must be a non-negative number');
  }

  if (!nf.clauses || typeof nf.clauses !== 'object') {
    errors.push('clauses must be an object');
  }

  if (!(nf.missingClauses instanceof Set) && !Array.isArray(nf.missingClauses)) {
    errors.push('missingClauses must be a Set or Array');
  }

  if (!Array.isArray(nf.commercialFindings)) {
    errors.push('commercialFindings must be an array');
  }

  if (!Array.isArray(nf.legalFindings)) {
    errors.push('legalFindings must be an array');
  }

  if (!Array.isArray(nf.vendorIncidents)) {
    errors.push('vendorIncidents must be an array');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate a single policy rule result.
 * @param {object} result
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validatePolicyRuleResult(result) {
  const errors = [];

  if (!result || typeof result !== 'object') {
    return { valid: false, errors: ['policyRuleResult must be a non-null object'] };
  }

  if (typeof result.ruleId !== 'string' || !result.ruleId) {
    errors.push('ruleId is required');
  }
  if (typeof result.ruleVersion !== 'string' || !result.ruleVersion) {
    errors.push('ruleVersion is required');
  }
  if (!VALID_SEVERITIES.has(result.severity)) {
    errors.push(`severity must be one of: ${[...VALID_SEVERITIES].join(', ')}`);
  }
  if (!VALID_OUTCOMES.has(result.outcome)) {
    errors.push(`outcome must be one of: ${[...VALID_OUTCOMES].join(', ')}`);
  }
  if (typeof result.matched !== 'boolean') {
    errors.push('matched must be a boolean');
  }
  if (typeof result.reason !== 'string') {
    errors.push('reason must be a string');
  }
  if (!Array.isArray(result.evidenceRefs)) {
    errors.push('evidenceRefs must be an array');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate the overall policy engine output.
 * @param {object} output
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validatePolicyEngineOutput(output) {
  const errors = [];

  if (!output || typeof output !== 'object') {
    return { valid: false, errors: ['policyEngineOutput must be a non-null object'] };
  }

  if (!VALID_DECISIONS.has(output.overallDecision)) {
    errors.push(`overallDecision must be one of: ${[...VALID_DECISIONS].join(', ')}`);
  }

  if (typeof output.blocksApproval !== 'boolean') {
    errors.push('blocksApproval must be a boolean');
  }

  if (typeof output.requiresLegalReviewer !== 'boolean') {
    errors.push('requiresLegalReviewer must be a boolean');
  }

  if (!Array.isArray(output.firedRules)) {
    errors.push('firedRules must be an array');
  }

  if (typeof output.evaluatedAt !== 'string') {
    errors.push('evaluatedAt must be a string');
  }

  if (typeof output.ruleEngineVersion !== 'string') {
    errors.push('ruleEngineVersion must be a string');
  }

  return { valid: errors.length === 0, errors };
}

module.exports = {
  validateNormalizedFindings,
  validatePolicyRuleResult,
  validatePolicyEngineOutput,
  VALID_SEVERITIES,
  VALID_OUTCOMES,
  VALID_DECISIONS,
};
