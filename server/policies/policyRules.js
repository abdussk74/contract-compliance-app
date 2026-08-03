'use strict';

/**
 * Versioned deterministic policy rules.
 *
 * Each rule:
 *  - Has a stable ruleId and ruleVersion.
 *  - Declares its severity and mandatory outcome.
 *  - Implements evaluate(normalizedFindings) → { matched, reason, evidenceRefs }.
 *  - Is testable without calling an LLM.
 *
 * Outcomes:
 *   REJECT                — contract must not be approved; mandatory block
 *   MANDATORY_LEGAL_REVIEW — must be reviewed by a qualified legal reviewer
 *   MANDATORY_REVIEW      — must be reviewed by an authorised reviewer (any role)
 *   WARNING               — advisory only; does not block autonomous approval
 *
 * Severity:
 *   CRITICAL — mandatory outcome; LLM recommendation cannot override
 *   HIGH     — mandatory outcome; same
 *   MEDIUM   — warning only
 *   LOW      — informational
 */

const OUTCOMES = Object.freeze({
  REJECT:                  'REJECT',
  MANDATORY_LEGAL_REVIEW:  'MANDATORY_LEGAL_REVIEW',
  MANDATORY_REVIEW:        'MANDATORY_REVIEW',
  WARNING:                 'WARNING',
});

const SEVERITIES = Object.freeze({
  CRITICAL: 'CRITICAL',
  HIGH:     'HIGH',
  MEDIUM:   'MEDIUM',
  LOW:      'LOW',
});

// Thresholds (configurable here; not buried in rule logic)
const THRESHOLDS = Object.freeze({
  LIABILITY_CAP_MIN_USD:      50_000,   // caps at or below this trigger CRITICAL
  PRICE_INCREASE_MAX_PCT:     20,        // price caps >= this trigger REJECT
  AUTO_RENEWAL_MAX_DAYS:      150,       // notice periods > this trigger HIGH
  CONTRACT_VALUE_CFO_USD:     500_000,   // above this triggers CFO mandatory review
  CONTRACT_VALUE_BOARD_USD:   5_000_000, // above this triggers board-level review
  MISSING_CLAUSE_RISK_SCORE:  6,         // risk score threshold for clause-absence escalation
});

// ─────────────────────────────────────────────────────────────────────────────
// Rule definitions
// ─────────────────────────────────────────────────────────────────────────────

const POLICY_RULES = [

  // ── LEGAL-LIABILITY-001 ───────────────────────────────────────────────────
  // Any finding with area LIABILITY at CRITICAL risk triggers mandatory legal review.
  // Also fires when the liability clause evidence text signals a very low fixed cap
  // or when the legal agent explicitly marks it CRITICAL.
  {
    ruleId:      'LEGAL-LIABILITY-001',
    ruleVersion: '1.0',
    category:    'legal',
    severity:    SEVERITIES.CRITICAL,
    outcome:     OUTCOMES.MANDATORY_LEGAL_REVIEW,
    description: 'Liability exposure is critically below Acme minimum threshold.',
    evaluate(nf) {
      const legalLiability = nf.legalFindings.find(f =>
        f.area === 'LIABILITY' && (f.risk === 'CRITICAL' || f.risk === 'HIGH')
      );
      const commLiability = nf.commercialFindings.find(f =>
        f.area === 'LIABILITY_CAP' && (f.risk === 'CRITICAL' || f.risk === 'HIGH')
      );

      // Also detect zero/unlimited from doc agent clause evidence text
      const liabilityClause = nf.clauses['LIABILITY'];
      const evidenceText    = (liabilityClause?.evidence?.text || '').toLowerCase();
      const isUnlimited     = evidenceText.includes('unlimited') || evidenceText.includes('no cap') || evidenceText.includes('without limit');
      const hasVeryLowCap   = evidenceText.match(/\$\s*(\d[\d,]*)/)?.[1]?.replace(/,/g, '');
      const capAmount       = hasVeryLowCap ? parseInt(hasVeryLowCap, 10) : null;
      const capIsCritical   = capAmount !== null && capAmount <= THRESHOLDS.LIABILITY_CAP_MIN_USD;

      if (legalLiability || commLiability || isUnlimited || capIsCritical) {
        const refs = [];
        if (liabilityClause?.evidence?.text) refs.push('clause-liability');
        if (legalLiability)  refs.push('legal-finding-liability');
        if (commLiability)   refs.push('commercial-finding-liability-cap');
        return {
          matched: true,
          reason: isUnlimited
            ? 'Contract contains unlimited or uncapped liability — mandatory legal review required.'
            : capIsCritical
              ? `Liability cap ($${capAmount.toLocaleString()} USD) is at or below the $${THRESHOLDS.LIABILITY_CAP_MIN_USD.toLocaleString()} minimum threshold.`
              : 'Liability clause rated CRITICAL or HIGH by legal/commercial agents — mandatory legal review required.',
          evidenceRefs: refs,
        };
      }
      return { matched: false };
    },
  },

  // ── LEGAL-TERMINATION-001 ─────────────────────────────────────────────────
  // Buyer lacks termination rights while supplier retains unilateral rights.
  {
    ruleId:      'LEGAL-TERMINATION-001',
    ruleVersion: '1.0',
    category:    'legal',
    severity:    SEVERITIES.CRITICAL,
    outcome:     OUTCOMES.REJECT,
    description: 'Buyer cannot terminate contract; supplier retains unilateral right.',
    evaluate(nf) {
      const finding = nf.legalFindings.find(f =>
        f.area === 'TERMINATION' && f.risk === 'CRITICAL'
      );
      const termClause = nf.clauses['TERMINATION'];
      const text = (termClause?.evidence?.text || '').toLowerCase();
      const asymmetric = text.includes('supplier may terminate') &&
        (text.includes('buyer may not') || !text.includes('buyer may terminate'));

      const isMissing = nf.missingClauses.has('TERMINATION');

      if (finding || asymmetric) {
        return {
          matched: true,
          reason: 'Asymmetric termination rights detected — buyer cannot terminate while supplier retains unilateral right. Contract must be rejected.',
          evidenceRefs: finding ? ['legal-finding-termination'] : ['clause-termination'],
        };
      }
      if (isMissing && nf.legalRiskScore >= 6) {
        return {
          matched: true,
          reason: 'Termination clause is absent and legal risk score is HIGH — escalating for mandatory review.',
          evidenceRefs: ['missing-clause-termination'],
        };
      }
      return { matched: false };
    },
  },

  // ── COMM-PRICE-001 ────────────────────────────────────────────────────────
  // Uncapped or excessive price escalation.
  {
    ruleId:      'COMM-PRICE-001',
    ruleVersion: '1.0',
    category:    'commercial',
    severity:    SEVERITIES.CRITICAL,
    outcome:     OUTCOMES.REJECT,
    description: `Price increases are uncapped or exceed ${THRESHOLDS.PRICE_INCREASE_MAX_PCT}% annually.`,
    evaluate(nf) {
      const finding = nf.commercialFindings.find(f =>
        (f.area === 'PRICE_ESCALATION' || f.area === 'PRICE_INCREASE') && f.risk === 'CRITICAL'
      );
      const priceClause = nf.clauses['PRICE_INCREASE'];
      const text = (priceClause?.evidence?.text || '').toLowerCase();
      const uncapped = text.includes('unlimited') || text.includes('uncapped') || text.includes('at supplier discretion');

      // Extract explicit percentage from clause text
      const pctMatch = text.match(/(\d+)\s*%/);
      const pct      = pctMatch ? parseInt(pctMatch[1], 10) : null;
      const excessive = pct !== null && pct >= THRESHOLDS.PRICE_INCREASE_MAX_PCT;

      if (finding || uncapped || excessive) {
        return {
          matched: true,
          reason: uncapped
            ? 'Contract allows unlimited or uncapped price increases — must be rejected.'
            : excessive
              ? `Contract allows price increases of ${pct}% annually, exceeding the ${THRESHOLDS.PRICE_INCREASE_MAX_PCT}% threshold.`
              : 'Commercial agent rated price escalation as CRITICAL — contract must be rejected.',
          evidenceRefs: finding ? ['commercial-finding-price'] : ['clause-price-increase'],
        };
      }
      return { matched: false };
    },
  },

  // ── LEGAL-PRIVACY-001 ─────────────────────────────────────────────────────
  // Buyer data sold or shared with third parties for commercial purposes.
  {
    ruleId:      'LEGAL-PRIVACY-001',
    ruleVersion: '1.0',
    category:    'legal',
    severity:    SEVERITIES.CRITICAL,
    outcome:     OUTCOMES.REJECT,
    description: 'Contract permits sale or commercial transfer of buyer data to third parties.',
    evaluate(nf) {
      const finding = nf.legalFindings.find(f =>
        (f.area === 'DATA_PRIVACY' || f.area === 'CCPA_CPRA' || f.area === 'PRIVACY') && f.risk === 'CRITICAL'
      );
      const privacyClause = nf.clauses['DATA_PRIVACY'];
      const text = (privacyClause?.evidence?.text || '').toLowerCase();
      const dataSold = text.includes('sell') || text.includes('sold') || text.includes('share with') ||
        (text.includes('third part') && text.includes('commerci'));

      if (finding || dataSold) {
        return {
          matched: true,
          reason: 'Contract permits sale or commercial sharing of Acme data with third parties — must be rejected.',
          evidenceRefs: finding ? ['legal-finding-privacy'] : ['clause-data-privacy'],
        };
      }
      return { matched: false };
    },
  },

  // ── LEGAL-INDEMNITY-001 ───────────────────────────────────────────────────
  // Buyer required to indemnify supplier for supplier's own negligence.
  {
    ruleId:      'LEGAL-INDEMNITY-001',
    ruleVersion: '1.0',
    category:    'legal',
    severity:    SEVERITIES.CRITICAL,
    outcome:     OUTCOMES.MANDATORY_LEGAL_REVIEW,
    description: 'Buyer is required to indemnify supplier for supplier\'s own negligence.',
    evaluate(nf) {
      const finding = nf.legalFindings.find(f =>
        f.area === 'INDEMNIFICATION' && (f.risk === 'CRITICAL' || f.risk === 'HIGH')
      );
      const indClause = nf.clauses['INDEMNIFICATION'];
      const text = (indClause?.evidence?.text || '').toLowerCase();
      const buyerIndemnifiesNeg = text.includes('indemnif') &&
        (text.includes('negligence') || text.includes('misconduct')) &&
        (text.includes('supplier') || text.includes('vendor'));

      if (finding || buyerIndemnifiesNeg) {
        return {
          matched: true,
          reason: 'Indemnification clause rated HIGH or CRITICAL — potential buyer indemnification of supplier negligence detected. Mandatory legal review required.',
          evidenceRefs: finding ? ['legal-finding-indemnification'] : ['clause-indemnification'],
        };
      }
      return { matched: false };
    },
  },

  // ── COMM-RENEWAL-001 ─────────────────────────────────────────────────────
  // Auto-renewal notice period exceeds acceptable threshold.
  {
    ruleId:      'COMM-RENEWAL-001',
    ruleVersion: '1.0',
    category:    'commercial',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_REVIEW,
    description: `Auto-renewal notice period exceeds ${THRESHOLDS.AUTO_RENEWAL_MAX_DAYS} days.`,
    evaluate(nf) {
      const finding = nf.commercialFindings.find(f =>
        f.area === 'AUTO_RENEWAL' && (f.risk === 'HIGH' || f.risk === 'CRITICAL')
      );
      const arClause = nf.clauses['AUTO_RENEWAL'];
      const text = (arClause?.evidence?.text || '').toLowerCase();

      // Extract explicit notice days from evidence
      const daysMatch = text.match(/(\d+)\s*(?:calendar\s*)?days?\s*(?:prior|before|notice|written)/i) ||
                        text.match(/notice\s+(?:of|period)\s+(\d+)\s*days/i);
      const days = daysMatch ? parseInt(daysMatch[1], 10) : null;
      const exceedsThreshold = days !== null && days > THRESHOLDS.AUTO_RENEWAL_MAX_DAYS;

      if (finding || exceedsThreshold) {
        return {
          matched: true,
          reason: exceedsThreshold
            ? `Auto-renewal notice period is ${days} days, exceeding the ${THRESHOLDS.AUTO_RENEWAL_MAX_DAYS}-day threshold.`
            : 'Commercial agent rated auto-renewal as HIGH or CRITICAL risk — mandatory review required.',
          evidenceRefs: finding ? ['commercial-finding-auto-renewal'] : ['clause-auto-renewal'],
        };
      }
      return { matched: false };
    },
  },

  // ── VENDOR-CERT-001 ───────────────────────────────────────────────────────
  // Vendor SOC 2 Type II certification is expired.
  {
    ruleId:      'VENDOR-CERT-001',
    ruleVersion: '1.0',
    category:    'vendor',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_REVIEW,
    description: 'Vendor SOC 2 Type II security certification is expired.',
    evaluate(nf) {
      if (nf.vendorCertExpired === true) {
        return {
          matched: true,
          reason: 'Vendor SOC 2 Type II certification is expired. Acme information security policy requires current certification for all critical suppliers.',
          evidenceRefs: ['vendor-profile-cert'],
        };
      }
      return { matched: false };
    },
  },

  // ── VENDOR-BREACH-001 ────────────────────────────────────────────────────
  // Vendor has a prior data breach incident on record.
  {
    ruleId:      'VENDOR-BREACH-001',
    ruleVersion: '1.0',
    category:    'vendor',
    severity:    SEVERITIES.CRITICAL,
    outcome:     OUTCOMES.MANDATORY_LEGAL_REVIEW,
    description: 'Vendor has a prior data breach incident on record.',
    evaluate(nf) {
      const breaches = (nf.vendorIncidents || []).filter(i =>
        (i.type || '').toUpperCase() === 'DATA_BREACH'
      );
      if (breaches.length > 0) {
        return {
          matched: true,
          reason: `Vendor has ${breaches.length} prior data breach incident(s) on record. Mandatory legal and security review required before engagement.`,
          evidenceRefs: ['vendor-profile-incidents'],
        };
      }
      return { matched: false };
    },
  },

  // ── COMM-VALUE-001 ────────────────────────────────────────────────────────
  // Contract value exceeds CFO approval threshold.
  {
    ruleId:      'COMM-VALUE-001',
    ruleVersion: '1.0',
    category:    'commercial',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_REVIEW,
    description: `Contract value exceeds USD ${THRESHOLDS.CONTRACT_VALUE_CFO_USD.toLocaleString()} CFO threshold.`,
    evaluate(nf) {
      if (nf.contractValueUSD > THRESHOLDS.CONTRACT_VALUE_CFO_USD) {
        const isBoard = nf.contractValueUSD > THRESHOLDS.CONTRACT_VALUE_BOARD_USD;
        return {
          matched: true,
          reason: isBoard
            ? `Contract value (USD ${nf.contractValueUSD.toLocaleString()}) exceeds the USD ${THRESHOLDS.CONTRACT_VALUE_BOARD_USD.toLocaleString()} board approval threshold.`
            : `Contract value (USD ${nf.contractValueUSD.toLocaleString()}) exceeds the USD ${THRESHOLDS.CONTRACT_VALUE_CFO_USD.toLocaleString()} CFO approval threshold.`,
          evidenceRefs: ['contract-value'],
        };
      }
      return { matched: false };
    },
  },

  // ── DOC-MISSING-001 ───────────────────────────────────────────────────────
  // Critical clause is missing entirely from the contract.
  {
    ruleId:      'DOC-MISSING-001',
    ruleVersion: '1.0',
    category:    'document',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_REVIEW,
    description: 'One or more critical clauses are missing from the contract.',
    evaluate(nf) {
      const criticalClauses = ['LIABILITY', 'TERMINATION', 'INDEMNIFICATION', 'DATA_PRIVACY'];
      const missing = criticalClauses.filter(c => nf.missingClauses.has(c));
      if (missing.length > 0) {
        return {
          matched: true,
          reason: `Contract is missing the following critical clause(s): ${missing.join(', ')}. Cannot complete automated review without these clauses.`,
          evidenceRefs: missing.map(c => `missing-clause-${c.toLowerCase()}`),
        };
      }
      return { matched: false };
    },
  },

  // ── VENDOR-UNKNOWN-001 ───────────────────────────────────────────────────
  // Vendor is not in the enterprise vendor database.
  {
    ruleId:      'VENDOR-UNKNOWN-001',
    ruleVersion: '1.0',
    category:    'vendor',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_REVIEW,
    description: 'Vendor has no record in the enterprise vendor database.',
    evaluate(nf) {
      if (nf.vendorRiskTier === 'UNKNOWN') {
        return {
          matched: true,
          reason: `Vendor "${nf.vendor}" is not registered in the enterprise vendor database. Mandatory due diligence and vendor onboarding review required before contract approval.`,
          evidenceRefs: ['vendor-profile-not-found'],
        };
      }
      return { matched: false };
    },
  },

  // ── VENDOR-HIGH-RISK-001 ─────────────────────────────────────────────────
  // Vendor is rated HIGH risk in the enterprise database.
  {
    ruleId:      'VENDOR-HIGH-RISK-001',
    ruleVersion: '1.0',
    category:    'vendor',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_REVIEW,
    description: 'Vendor is classified as HIGH risk in the enterprise vendor database.',
    evaluate(nf) {
      if (nf.vendorRiskTier === 'HIGH') {
        return {
          matched: true,
          reason: 'Vendor is classified HIGH risk in the enterprise vendor database. All HIGH-risk vendor contracts require mandatory procurement review.',
          evidenceRefs: ['vendor-profile-risk-tier'],
        };
      }
      return { matched: false };
    },
  },

  // ── LEGAL-IP-001 ─────────────────────────────────────────────────────────
  // IP assignment clause rated HIGH or CRITICAL.
  {
    ruleId:      'LEGAL-IP-001',
    ruleVersion: '1.0',
    category:    'legal',
    severity:    SEVERITIES.HIGH,
    outcome:     OUTCOMES.MANDATORY_LEGAL_REVIEW,
    description: 'Intellectual property clause presents HIGH or CRITICAL legal risk.',
    evaluate(nf) {
      const finding = nf.legalFindings.find(f =>
        (f.area === 'IP' || f.area === 'INTELLECTUAL_PROPERTY') && (f.risk === 'HIGH' || f.risk === 'CRITICAL')
      );
      if (finding) {
        return {
          matched: true,
          reason: 'Intellectual property clause rated HIGH or CRITICAL — mandatory legal review required to protect Acme IP rights.',
          evidenceRefs: ['legal-finding-ip'],
        };
      }
      return { matched: false };
    },
  },

];

// ─────────────────────────────────────────────────────────────────────────────
// Precedence ordering for mandatory outcome resolution
// Higher number = higher precedence
// ─────────────────────────────────────────────────────────────────────────────
const OUTCOME_PRECEDENCE = {
  [OUTCOMES.WARNING]:               1,
  [OUTCOMES.MANDATORY_REVIEW]:      2,
  [OUTCOMES.MANDATORY_LEGAL_REVIEW]:3,
  [OUTCOMES.REJECT]:                4,
};

module.exports = { POLICY_RULES, OUTCOMES, SEVERITIES, THRESHOLDS, OUTCOME_PRECEDENCE };
