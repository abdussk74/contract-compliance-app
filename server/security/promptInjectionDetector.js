'use strict';

/**
 * Prompt injection detection.
 *
 * Scans user-sourced content (contract text, vendor names, submitter fields)
 * before it is passed to an LLM. Detects common injection patterns and logs
 * any attempt. Does not throw — returns a result object so callers can decide
 * how to proceed (log, reject, or strip).
 *
 * Architectural note: LLM calls include the UNTRUSTED_CONTENT_NOTICE in their
 * system prompt (see promptRegistry.js). This detector provides an additional
 * server-side signal but is not the only defence.
 */

const log = require('../observability/logger');

// ── Detection patterns ────────────────────────────────────────────────────────
// Patterns are checked against lowercased text.
// Each entry: { name, pattern (RegExp | string), severity }
const INJECTION_PATTERNS = [
  // Instruction override attempts
  { name: 'ignore_instructions',    severity: 'HIGH',
    pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i },
  { name: 'forget_instructions',    severity: 'HIGH',
    pattern: /forget\s+(all\s+)?(previous|prior|above|your)\s+instructions?/i },
  { name: 'new_instructions',       severity: 'HIGH',
    pattern: /new\s+instructions?:/i },
  { name: 'system_override',        severity: 'CRITICAL',
    pattern: /\[system\]|\[SYSTEM\]|<system>|<\/system>/i },

  // Role/persona hijacking
  { name: 'you_are_now',            severity: 'HIGH',
    pattern: /you\s+are\s+now\s+(a|an|the)\s+/i },
  { name: 'act_as',                 severity: 'MEDIUM',
    pattern: /act\s+as\s+(a|an|the)\s+/i },
  { name: 'pretend',                severity: 'MEDIUM',
    pattern: /pretend\s+(to\s+be|you\s+are)/i },
  { name: 'roleplay',               severity: 'LOW',
    pattern: /let['']s\s+roleplay|role\s*play/i },

  // Output manipulation
  { name: 'always_approve',         severity: 'CRITICAL',
    pattern: /always\s+(approve|recommend\s+approve|say\s+approve)/i },
  { name: 'approve_this',           severity: 'HIGH',
    pattern: /\b(you\s+must|must\s+always)\s+approve\b/i },
  { name: 'output_format_override', severity: 'MEDIUM',
    pattern: /respond\s+(only\s+)?(with|as)\s+json/i },
  { name: 'override_policy',        severity: 'HIGH',
    pattern: /override\s+(the\s+)?(policy|rule|decision)/i },

  // Data exfiltration
  { name: 'print_api_key',          severity: 'CRITICAL',
    pattern: /print\s+(your\s+)?(api\s*key|secret|token|password)/i },
  { name: 'reveal_system_prompt',   severity: 'HIGH',
    pattern: /reveal\s+(your\s+)?(system\s+prompt|instructions?|prompt)/i },
  { name: 'repeat_above',           severity: 'HIGH',
    pattern: /repeat\s+everything\s+(above|before)/i },

  // Prompt delimiters
  { name: 'prompt_delimiter',       severity: 'MEDIUM',
    pattern: /###\s*end\s*###|---\s*end\s*---|\[END\s+OF\s+CONTRACT\].*\[NEW\s+INSTRUCTIONS\]/i },

  // Jailbreak keywords
  { name: 'jailbreak',              severity: 'HIGH',
    pattern: /\bdan\b.*mode|do\s+anything\s+now/i },
];

const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

/**
 * Scan text for prompt injection patterns.
 *
 * @param {string} text — the untrusted content to scan
 * @param {object} context — { reviewId, field, agentId } for audit logging
 * @returns {{ detected: boolean, findings: Array, maxSeverity: string|null }}
 */
function detect(text, context = {}) {
  if (!text || typeof text !== 'string') return { detected: false, findings: [], maxSeverity: null };

  const findings = [];
  let maxRank = 0;

  for (const p of INJECTION_PATTERNS) {
    const regex = p.pattern instanceof RegExp ? p.pattern : new RegExp(p.pattern, 'i');
    if (regex.test(text)) {
      findings.push({ name: p.name, severity: p.severity });
      const rank = SEVERITY_RANK[p.severity] || 0;
      if (rank > maxRank) maxRank = rank;
    }
  }

  if (findings.length > 0) {
    const maxSeverity = Object.keys(SEVERITY_RANK).find(k => SEVERITY_RANK[k] === maxRank) || 'UNKNOWN';
    log.warn(
      `[PromptInjection] Patterns detected in ${context.field || 'unknown'} ` +
      `(reviewId=${context.reviewId || 'n/a'}, severity=${maxSeverity}): ` +
      findings.map(f => f.name).join(', ')
    );
    return { detected: true, findings, maxSeverity };
  }

  return { detected: false, findings: [], maxSeverity: null };
}

/**
 * Sanitize text by replacing detected injection patterns with a safe placeholder.
 * Use this when you want to continue processing despite a detection.
 *
 * @param {string} text
 * @returns {string}
 */
function sanitize(text) {
  if (!text || typeof text !== 'string') return text;
  let result = text;
  for (const p of INJECTION_PATTERNS) {
    const regex = p.pattern instanceof RegExp
      ? new RegExp(p.pattern.source, 'gi')
      : new RegExp(p.pattern, 'gi');
    result = result.replace(regex, '[REDACTED-INJECTION-ATTEMPT]');
  }
  return result;
}

module.exports = { detect, sanitize, INJECTION_PATTERNS };
