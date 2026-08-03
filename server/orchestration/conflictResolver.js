'use strict';

/**
 * Conflict Resolver
 *
 * Detects and resolves disagreements between specialist agent recommendations.
 * Rules are deterministic — no LLM call required.
 *
 * Resolution precedence (highest wins):
 *   REJECT > MANDATORY_REVIEW > APPROVE_WITH_REVIEW > APPROVE
 */

const RECOMMENDATION_RANK = {
  APPROVE:             1,
  APPROVE_WITH_REVIEW: 2,
  MANDATORY_REVIEW:    3,
  REJECT:              4,
};

/**
 * Detect conflicts between agent recommendations.
 *
 * @param {object} agentFindings  - keyed by agent ID
 * @returns {ConflictReport}
 */
function detectConflicts(agentFindings) {
  const recommendations = [];

  for (const [agentId, result] of Object.entries(agentFindings)) {
    // agentFindings[agentId] IS the parsed findings object:
    // { recommendation, riskScore, findings: [...], violations, summary, ... }
    if (result?.recommendation) {
      recommendations.push({
        agentId,
        recommendation: result.recommendation,
        riskScore:      result.riskScore || 0,
      });
    }
  }

  if (recommendations.length < 2) {
    return { conflicts: [], hasConflicts: false, recommendations };
  }

  const uniqueRecs = [...new Set(recommendations.map(r => r.recommendation))];
  const hasConflicts = uniqueRecs.length > 1;

  const conflicts = [];
  if (hasConflicts) {
    for (let i = 0; i < recommendations.length; i++) {
      for (let j = i + 1; j < recommendations.length; j++) {
        const a = recommendations[i];
        const b = recommendations[j];
        if (a.recommendation !== b.recommendation) {
          conflicts.push({
            agentA:           a.agentId,
            recommendationA:  a.recommendation,
            agentB:           b.agentId,
            recommendationB:  b.recommendation,
          });
        }
      }
    }
  }

  return { conflicts, hasConflicts, recommendations };
}

/**
 * Resolve conflicts using the highest-rank recommendation rule.
 * Legal always takes precedence over commercial when scores are equal.
 *
 * @param {ConflictReport} conflictReport
 * @returns {ResolutionResult}
 */
function resolveConflicts(conflictReport) {
  const { recommendations } = conflictReport;

  if (recommendations.length === 0) {
    return { resolved: 'APPROVE_WITH_REVIEW', rule: 'NO_DATA', explanation: 'No agent recommendations available.' };
  }

  // Find the highest-rank recommendation
  let highest = recommendations[0];
  for (const rec of recommendations) {
    const recRank     = RECOMMENDATION_RANK[rec.recommendation] || 0;
    const highestRank = RECOMMENDATION_RANK[highest.recommendation] || 0;

    if (recRank > highestRank) {
      highest = rec;
    } else if (recRank === highestRank) {
      // Tie-break: prefer legal-risk-agent and vendor-risk-agent over commercial
      if (rec.agentId === 'legal-risk-agent' || rec.agentId === 'vendor-risk-agent') {
        highest = rec;
      }
      // If equal rank and same type of precedence, take higher risk score
      if (rec.riskScore > highest.riskScore) {
        highest = rec;
      }
    }
  }

  const allRecs = recommendations.map(r => `${r.agentId}→${r.recommendation}`).join(', ');

  return {
    resolved:    highest.recommendation,
    winningAgent: highest.agentId,
    rule:         conflictReport.hasConflicts ? 'HIGHEST_RANK_WINS' : 'CONSENSUS',
    explanation: conflictReport.hasConflicts
      ? `Conflict resolved: ${allRecs}. Highest-rank recommendation wins (${highest.agentId}).`
      : `All agents agree: ${highest.recommendation}.`,
    hadConflicts: conflictReport.hasConflicts,
    allRecommendations: recommendations,
  };
}

/**
 * @typedef {Object} ConflictReport
 * @property {object[]} conflicts
 * @property {boolean}  hasConflicts
 * @property {object[]} recommendations
 *
 * @typedef {Object} ResolutionResult
 * @property {string}   resolved
 * @property {string}   winningAgent
 * @property {string}   rule
 * @property {string}   explanation
 * @property {boolean}  hadConflicts
 */

module.exports = { detectConflicts, resolveConflicts };
