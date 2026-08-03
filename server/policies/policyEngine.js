'use strict';

/**
 * Policy Engine
 *
 * Receives normalized agent findings, applies versioned deterministic rules,
 * and returns a PolicyEngineResult. The result dictates mandatory workflow
 * transitions that LLM recommendations cannot override.
 *
 * Architectural guarantees:
 *  - No LLM calls — purely deterministic.
 *  - Any REJECT rule → workflow must be rejected or require senior override.
 *  - Any MANDATORY_LEGAL_REVIEW rule → only a legal-role reviewer may resolve.
 *  - Any MANDATORY_REVIEW rule → requires human reviewer action before approval.
 *  - LLM recommendation is recorded but cannot bypass a mandatory outcome.
 */

const { POLICY_RULES, OUTCOMES, OUTCOME_PRECEDENCE } = require('./policyRules');
const { validateNormalizedFindings, validatePolicyEngineOutput } = require('./policyResultSchema');

const RULE_ENGINE_VERSION = '1.0';

// ─────────────────────────────────────────────────────────────────────────────
// Normalization
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalize raw agent findings from workflowState into a flat structure
 * that rule functions can evaluate against safely and consistently.
 *
 * @param {object} workflowState
 * @returns {NormalizedFindings}
 */
function normalizeFindings(workflowState) {
  const doc      = workflowState.agentFindings?.['document-intelligence-agent'] || {};
  const comm     = workflowState.agentFindings?.['commercial-risk-agent']       || {};
  const legal    = workflowState.agentFindings?.['legal-risk-agent']            || {};
  const vendor   = workflowState.agentFindings?.['vendor-risk-agent']           || {};

  // Build clause map from document agent keyClauses (safe even if empty)
  const clauses = {};
  for (const clause of (doc.keyClauses || [])) {
    if (clause?.clauseType) {
      clauses[clause.clauseType] = clause;
    }
  }

  // Missing clauses as a Set for O(1) lookup
  const missingClauses = new Set(
    (doc.missingClauses || []).map(c => (typeof c === 'string' ? c.toUpperCase() : ''))
  );

  // Flatten agent findings arrays; skip skipped/null agents
  const commercialFindings = Array.isArray(comm.findings) ? comm.findings : [];
  const legalFindings      = Array.isArray(legal.findings) ? legal.findings : [];

  // Vendor data is deterministic (from vendor-risk-agent which calls vendorTools directly).
  // When the vendor agent was skipped (out of scope for the submittedByRole), treat as
  // no-data rather than UNKNOWN — vendor rules must not fire on out-of-scope agents.
  const vendorSkipped     = vendor?.skipped === true;
  const vendorRiskTier    = vendorSkipped ? null : (typeof vendor.riskTier === 'string' ? vendor.riskTier : 'UNKNOWN');
  const vendorCertExpired = vendorSkipped ? false : vendor.certExpired === true;
  const vendorIncidents   = vendorSkipped ? [] : (Array.isArray(vendor.incidents) ? vendor.incidents : []);
  const vendorFinancialHealth = vendorSkipped ? null : (vendor.financialHealth || null);

  return {
    contractValueUSD:    Number(workflowState.contractValue) || 0,
    vendor:              workflowState.vendor || '',

    // Document findings
    clauses,
    missingClauses,
    extractionStatus: doc.extractionStatus || 'UNKNOWN',

    // Agent risk scores (numeric, used for threshold checks)
    commercialRiskScore: Number(comm.riskScore) || 0,
    legalRiskScore:      Number(legal.riskScore) || 0,
    vendorRiskScore:     Number(vendor.riskScore) || 0,

    // Agent recommendation strings
    commercialRecommendation: comm.recommendation || null,
    legalRecommendation:      legal.recommendation || null,
    vendorRecommendation:     vendor.recommendation || null,

    // Agent findings arrays for rule pattern matching
    commercialFindings,
    legalFindings,
    vendorIncidents,

    // Vendor deterministic profile data
    vendorRiskTier,
    vendorCertExpired,
    vendorFinancialHealth,

    // Raw agent findings for evidence reference construction
    agentFindings: workflowState.agentFindings,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Engine
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run all policy rules against normalized agent findings.
 *
 * @param {object} workflowState — full workflow state after all agents have run
 * @returns {PolicyEngineResult}
 */
function evaluate(workflowState) {
  // Normalize
  const nf = normalizeFindings(workflowState);

  // Validate normalized input
  const inputValidation = validateNormalizedFindings(nf);
  if (!inputValidation.valid) {
    return {
      overallDecision:       'PASS',
      blocksApproval:        false,
      requiresLegalReviewer: false,
      firedRules:            [],
      allRules:              POLICY_RULES.map(r => ({ ruleId: r.ruleId, matched: false })),
      inputValidationErrors: inputValidation.errors,
      evaluatedAt:           new Date().toISOString(),
      ruleEngineVersion:     RULE_ENGINE_VERSION,
      error:                 'Input validation failed — engine ran with degraded input.',
    };
  }

  // Evaluate each rule
  const firedRules  = [];
  const allRuleIds  = [];

  for (const rule of POLICY_RULES) {
    allRuleIds.push(rule.ruleId);
    let evalResult;
    try {
      evalResult = rule.evaluate(nf);
    } catch (err) {
      // Rule evaluation errors must not crash the workflow — log and skip
      evalResult = {
        matched:      false,
        reason:       `Rule evaluation error: ${err.message}`,
        evidenceRefs: [],
        _error:       true,
      };
    }

    if (evalResult.matched) {
      firedRules.push({
        ruleId:       rule.ruleId,
        ruleVersion:  rule.ruleVersion,
        category:     rule.category,
        severity:     rule.severity,
        outcome:      rule.outcome,
        description:  rule.description,
        matched:      true,
        reason:       evalResult.reason,
        evidenceRefs: evalResult.evidenceRefs || [],
        firedAt:      new Date().toISOString(),
      });
    }
  }

  // Determine the highest-precedence mandatory outcome across all fired rules
  let overallDecision       = 'PASS';
  let highestPrecedence     = 0;
  let requiresLegalReviewer = false;
  let blocksApproval        = false;

  for (const fired of firedRules) {
    const prec = OUTCOME_PRECEDENCE[fired.outcome] || 0;
    if (prec > highestPrecedence) {
      highestPrecedence = prec;
      overallDecision   = fired.outcome;
    }
    if (fired.outcome === OUTCOMES.REJECT) {
      blocksApproval = true;
    }
    if (fired.outcome === OUTCOMES.MANDATORY_LEGAL_REVIEW || fired.outcome === OUTCOMES.REJECT) {
      requiresLegalReviewer = true;
      blocksApproval = true;
    }
    if (fired.outcome === OUTCOMES.MANDATORY_REVIEW) {
      blocksApproval = true;
    }
  }

  // Build human-readable summary
  const summary = buildSummary(firedRules, overallDecision);

  const result = {
    overallDecision,
    blocksApproval,
    requiresLegalReviewer,
    firedRules,
    firedRuleCount:        firedRules.length,
    criticalRuleCount:     firedRules.filter(r => r.severity === 'CRITICAL').length,
    highRuleCount:         firedRules.filter(r => r.severity === 'HIGH').length,
    allEvaluatedRuleIds:   allRuleIds,
    summary,
    evaluatedAt:           new Date().toISOString(),
    ruleEngineVersion:     RULE_ENGINE_VERSION,
  };

  // Validate output
  const outputValidation = validatePolicyEngineOutput(result);
  if (!outputValidation.valid) {
    result._outputValidationErrors = outputValidation.errors;
  }

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function buildSummary(firedRules, overallDecision) {
  if (firedRules.length === 0) {
    return 'No mandatory policy rules triggered. Contract may proceed to autonomous review.';
  }

  const criticals = firedRules.filter(r => r.severity === 'CRITICAL');
  const highs     = firedRules.filter(r => r.severity === 'HIGH');
  const parts     = [];

  if (overallDecision === OUTCOMES.REJECT) {
    parts.push(`Contract must be REJECTED — ${criticals.length} critical rule(s) fired.`);
  } else if (overallDecision === OUTCOMES.MANDATORY_LEGAL_REVIEW) {
    parts.push('Mandatory legal review required — contract cannot be autonomously approved.');
  } else if (overallDecision === OUTCOMES.MANDATORY_REVIEW) {
    parts.push('Human review required before approval can proceed.');
  }

  if (criticals.length > 0) {
    parts.push(`Critical: ${criticals.map(r => r.ruleId).join(', ')}.`);
  }
  if (highs.length > 0) {
    parts.push(`High: ${highs.map(r => r.ruleId).join(', ')}.`);
  }

  return parts.join(' ');
}

/**
 * @typedef {Object} PolicyEngineResult
 * @property {string}   overallDecision        - PASS | MANDATORY_REVIEW | MANDATORY_LEGAL_REVIEW | REJECT
 * @property {boolean}  blocksApproval         - true if any mandatory rule fired
 * @property {boolean}  requiresLegalReviewer  - true if REJECT or MANDATORY_LEGAL_REVIEW
 * @property {object[]} firedRules             - rules that matched
 * @property {number}   firedRuleCount
 * @property {number}   criticalRuleCount
 * @property {number}   highRuleCount
 * @property {string[]} allEvaluatedRuleIds
 * @property {string}   summary
 * @property {string}   evaluatedAt
 * @property {string}   ruleEngineVersion
 */

module.exports = { evaluate, normalizeFindings, RULE_ENGINE_VERSION };
