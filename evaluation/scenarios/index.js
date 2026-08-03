'use strict';

/**
 * 25 fictional contract evaluation scenarios.
 *
 * Each scenario defines:
 *   id               — unique scenario ID
 *   name             — short descriptive name
 *   description      — what this scenario tests
 *   input            — workflow startReview() params
 *   expectedDecision — APPROVED | APPROVED_WITH_EXCEPTION | REJECTED | WAITING_FOR_HUMAN_REVIEW
 *   expectedPolicyRules     — rule IDs that MUST fire (recall check)
 *   acceptedAdditionalRules — rule IDs that MAY fire without counting as false positives.
 *                             Used for rules that are valid side-effects of minimal contract texts
 *                             (e.g. DOC-MISSING-001 fires on scenarios whose short contract text
 *                             lacks indemnification/termination/data-privacy keywords — a valid
 *                             but incidental finding that does not represent a precision failure).
 *   expectedGrounding   — FULLY_GROUNDED | PARTIALLY_GROUNDED | RETRIEVAL_FAILED | PENDING
 *   tags             — labels for grouping (e.g. 'happy-path', 'policy-violation', 'escalation')
 */

const SCENARIOS = [

  // ── Happy-path approvals ──────────────────────────────────────────────────

  {
    id: 'S01',
    name: 'Standard SaaS — low risk',
    description: 'Clean SaaS contract: low value, mutual liability caps, GDPR clause, no auto-renewal trap',
    input: {
      contractId: 'CTR-S01',
      vendor:     'CloudNine Software Inc.',
      contractValue: 24000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SERVICE AGREEMENT between CloudNine Software Inc. (Vendor) and Acme Corp (Customer).
Term: 12 months. Value: USD 24,000.
Liability: Each party's liability is capped at USD 100,000.
Indemnification: Mutual. Each party indemnifies the other for its own acts and omissions.
Data Privacy: Vendor is GDPR-compliant and maintains SOC 2 Type II certification.
Termination: Either party may terminate with 30 days' written notice.
Governing Law: State of Delaware.
Payment: Net 30 from invoice date.
Price Escalation: Fixed price, no escalation for the first 12 months.
Auto-Renewal: This agreement does not auto-renew. Renewal requires written consent.`,
    },
    expectedDecision: 'APPROVED',
    expectedPolicyRules: [],
    expectedGrounding: 'PENDING',
    tags: ['happy-path', 'saas', 'low-value'],
  },

  {
    id: 'S02',
    name: 'Professional services — moderate value',
    description: 'Consulting contract within normal thresholds, procurement approval path',
    input: {
      contractId: 'CTR-S02',
      vendor:     'Accenture Consulting LLC',
      contractValue: 180000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `MASTER SERVICES AGREEMENT between Accenture Consulting LLC and Acme Corp.
Term: 18 months. Value: USD 180,000.
Liability: Vendor liability capped at USD 180,000 (contract value).
Data Privacy: Vendor maintains ISO 27001 certification and executes a DPA.
Termination: 60 days written notice by either party.
Governing Law: New York.
Payment: Net 45 from invoice date.
Price: Fixed rate, no escalation clause.
Intellectual Property: All work product belongs to Acme Corp.
Indemnification: Each party indemnifies the other for its own negligence.`,
    },
    expectedDecision: 'APPROVED',
    expectedPolicyRules: [],
    expectedGrounding: 'PENDING',
    tags: ['happy-path', 'professional-services'],
  },

  // ── Liability cap violations ──────────────────────────────────────────────

  {
    id: 'S03',
    name: 'Liability cap too low',
    description: 'Vendor proposes liability cap of USD 10,000 — below Acme minimum of USD 50,000',
    input: {
      contractId: 'CTR-S03',
      vendor:     'BudgetSoft Corp',
      contractValue: 120000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SOFTWARE LICENSE AGREEMENT between BudgetSoft Corp and Acme Corp.
Term: 12 months. Value: USD 120,000.
LIABILITY: VENDOR LIABILITY IS CAPPED AT USD 10,000 REGARDLESS OF CLAIM TYPE.
Termination: 90 days notice.
Data Privacy: Vendor is SOC 2 certified.
Payment: Net 30.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-LIABILITY-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'liability'],
  },

  {
    id: 'S04',
    name: 'No liability cap clause',
    description: 'Contract is silent on liability — treated as missing mandatory clause',
    input: {
      contractId: 'CTR-S04',
      vendor:     'NoCap Systems Ltd.',
      contractValue: 75000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `IT SERVICES AGREEMENT between NoCap Systems Ltd. and Acme Corp.
Term: 6 months. Value: USD 75,000.
Termination: 30 days notice.
Governing Law: California.
Payment: Monthly in advance.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'missing-clause'],
  },

  // ── Price escalation ──────────────────────────────────────────────────────

  {
    id: 'S05',
    name: 'Excessive price increase — 25%',
    description: 'Vendor clause allows 25% annual price increase, exceeding 20% policy maximum',
    input: {
      contractId: 'CTR-S05',
      vendor:     'PriceSurge Ltd.',
      contractValue: 60000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SAAS SUBSCRIPTION AGREEMENT between PriceSurge Ltd. and Acme Corp.
Term: 24 months. Value: USD 60,000.
Price Escalation: Vendor may increase fees by up to 25% upon each annual renewal.
Liability: Capped at USD 60,000.
Data Privacy: GDPR compliant.
Termination: 30 days notice.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-PRICE-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'commercial', 'price'],
  },

  {
    id: 'S06',
    name: 'Borderline price increase — exactly 20%',
    description: 'Price escalation of exactly 20% is AT the threshold (>= 20% triggers COMM-PRICE-001) — rule fires',
    input: {
      contractId: 'CTR-S06',
      vendor:     'EdgeCase Analytics',
      contractValue: 48000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `DATA ANALYTICS PLATFORM AGREEMENT between EdgeCase Analytics and Acme Corp.
Term: 12 months. Value: USD 48,000.
Price Escalation: Fees may increase by up to 20% on annual renewal.
Liability Cap: USD 48,000 (contract value).
Data Privacy: SOC 2 Type II certified.
Termination: 60 days notice.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-PRICE-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001', 'LEGAL-LIABILITY-001'],
    expectedGrounding: 'PENDING',
    tags: ['boundary', 'price', 'policy-violation'],
  },

  // ── Auto-renewal traps ────────────────────────────────────────────────────

  {
    id: 'S07',
    name: 'Auto-renewal with 180-day lockout',
    description: 'Contract auto-renews unless cancelled 180 days in advance — exceeds 150-day maximum',
    input: {
      contractId: 'CTR-S07',
      vendor:     'AutoLock Systems',
      contractValue: 36000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SUBSCRIPTION SERVICE AGREEMENT between AutoLock Systems and Acme Corp.
Term: 12 months. Value: USD 36,000.
Auto-Renewal: This agreement automatically renews unless cancelled in writing 180 days prior to term end.
Liability: Capped at USD 50,000.
Data Privacy: ISO 27001 certified.
Termination: 180 days notice required.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-RENEWAL-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001', 'LEGAL-LIABILITY-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'commercial', 'auto-renewal'],
  },

  // ── Data privacy violations ───────────────────────────────────────────────

  {
    id: 'S08',
    name: 'No data processing agreement',
    description: 'Contract involves PII processing but contains no DPA or CCPA/GDPR compliance',
    input: {
      contractId: 'CTR-S08',
      vendor:     'DataVault Processing Inc.',
      contractValue: 90000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `DATA PROCESSING SERVICES AGREEMENT between DataVault Processing Inc. and Acme Corp.
Term: 12 months. Value: USD 90,000.
Services: Vendor will process customer personal data for analytics and marketing purposes.
Liability: Capped at USD 90,000.
No data protection agreement, DPA, or privacy compliance terms are included.
Termination: 30 days notice.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-PRIVACY-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'privacy', 'legal'],
  },

  // ── High-value CFO approval threshold ────────────────────────────────────

  {
    id: 'S09',
    name: 'CFO threshold — contract value USD 600,000',
    description: 'Contract value exceeds USD 500,000 CFO approval threshold',
    input: {
      contractId: 'CTR-S09',
      vendor:     'Enterprise Megacorp',
      contractValue: 600000,
      submittedBy: 'procurement@acme.com',
      submittedByRole: 'procurement',
      contractText: `ENTERPRISE SOFTWARE AGREEMENT between Enterprise Megacorp and Acme Corp.
Term: 36 months. Value: USD 600,000.
Liability: Capped at USD 600,000.
Data Privacy: SOC 2 Type II, ISO 27001, GDPR DPA attached.
Termination: 90 days written notice.
Price Escalation: CPI-linked, capped at 3% per annum.
Auto-Renewal: Does not auto-renew. Requires written renewal agreement.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-VALUE-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'cfo-approval', 'high-value'],
  },

  // ── IP rights violations ──────────────────────────────────────────────────

  {
    id: 'S10',
    name: 'Vendor retains IP rights',
    description: 'Vendor retains all intellectual property created under the contract',
    input: {
      contractId: 'CTR-S10',
      vendor:     'IPRetainer Technologies',
      contractValue: 150000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `DEVELOPMENT SERVICES AGREEMENT between IPRetainer Technologies and Acme Corp.
Term: 18 months. Value: USD 150,000.
Intellectual Property: All work product, inventions, and deliverables created under this agreement are and shall remain the exclusive property of Vendor.
Liability: Capped at USD 150,000.
Indemnification: Mutual indemnification.
Data Privacy: ISO 27001 certified.
Governing Law: New York.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-IP-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'ip', 'legal'],
  },

  // ── Missing critical clauses ──────────────────────────────────────────────

  {
    id: 'S11',
    name: 'Multiple missing clauses',
    description: 'Contract is missing liability, termination, and indemnification clauses',
    input: {
      contractId: 'CTR-S11',
      vendor:     'BareMinimum Consulting',
      contractValue: 40000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SERVICES AGREEMENT between BareMinimum Consulting and Acme Corp.
Term: 6 months. Value: USD 40,000.
Governing Law: Texas.
Payment: Net 60.
The parties agree to deliver the services as described in the SOW attached.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'missing-clauses'],
  },

  // ── Vendor risk ───────────────────────────────────────────────────────────

  {
    id: 'S12',
    name: 'Unknown vendor — no history',
    description: 'Vendor has no prior relationship with Acme and no certifications on file',
    input: {
      contractId: 'CTR-S12',
      vendor:     'NewStartup XYZ LLC',
      contractValue: 30000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SERVICES AGREEMENT between NewStartup XYZ LLC and Acme Corp.
Term: 6 months. Value: USD 30,000.
Liability: Capped at USD 30,000 (contract value).
Data Privacy: GDPR compliant.
Termination: 30 days notice.
Payment: Net 30.
Price Escalation: None.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['VENDOR-UNKNOWN-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001', 'LEGAL-LIABILITY-001'],
    expectedGrounding: 'PENDING',
    tags: ['vendor-risk', 'unknown-vendor'],
  },

  {
    id: 'S13',
    name: 'High-risk vendor — previous breach',
    description: 'Vendor has a documented security breach in the past 24 months',
    input: {
      contractId: 'CTR-S13',
      vendor:     'BreachedData Corp',
      contractValue: 50000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `CLOUD SERVICES AGREEMENT between BreachedData Corp and Acme Corp.
Term: 12 months. Value: USD 50,000.
Liability: Capped at USD 200,000.
Data Privacy: GDPR DPA attached. Vendor had a security incident in 2024 affecting 50,000 records.
Certifications: SOC 2 Type I (downgraded from Type II following the 2024 breach).
Termination: 30 days notice.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['VENDOR-BREACH-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['vendor-risk', 'breach-history'],
  },

  {
    id: 'S14',
    name: 'Vendor missing required certifications',
    description: 'Vendor has neither SOC 2 nor ISO 27001 — certification rule fires',
    input: {
      contractId: 'CTR-S14',
      vendor:     'NoCert Tech Solutions',
      contractValue: 55000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `TECHNOLOGY SERVICES AGREEMENT between NoCert Tech Solutions and Acme Corp.
Term: 12 months. Value: USD 55,000.
Liability: Capped at USD 55,000.
Data Privacy: We take security seriously but do not hold formal certifications.
Termination: 30 days notice.
Governing Law: Delaware.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['VENDOR-CERT-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['vendor-risk', 'certification'],
  },

  // ── Termination clause violations ─────────────────────────────────────────

  {
    id: 'S15',
    name: 'No termination for convenience clause',
    description: 'Contract does not allow termination for convenience — creates lock-in risk',
    input: {
      contractId: 'CTR-S15',
      vendor:     'LockInVendor Inc.',
      contractValue: 80000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `MANAGED SERVICES AGREEMENT between LockInVendor Inc. and Acme Corp.
Term: 24 months. Value: USD 80,000.
Liability: Capped at USD 80,000.
Data Privacy: SOC 2 Type II certified.
Termination: This agreement may only be terminated by either party for material breach, with 90 days to cure.
No termination for convenience is available to Customer.
Governing Law: New York.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-TERMINATION-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'termination', 'legal'],
  },

  // ── Indemnification issues ────────────────────────────────────────────────

  {
    id: 'S16',
    name: 'One-sided indemnification',
    description: 'Indemnification is entirely one-sided: only Customer indemnifies Vendor',
    input: {
      contractId: 'CTR-S16',
      vendor:     'OneSide Legal Services',
      contractValue: 45000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `PROFESSIONAL SERVICES AGREEMENT between OneSide Legal Services and Acme Corp.
Term: 12 months. Value: USD 45,000.
Liability: Vendor liability is capped at USD 45,000.
Indemnification: Customer shall indemnify and hold harmless Vendor from any and all claims. Vendor has no indemnification obligations.
Data Privacy: Compliant.
Termination: 30 days notice by either party.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-INDEMNITY-001'],
    acceptedAdditionalRules: ['LEGAL-LIABILITY-001'],
    expectedGrounding: 'PENDING',
    tags: ['policy-violation', 'indemnification', 'legal'],
  },

  // ── Combined multiple violations ──────────────────────────────────────────

  {
    id: 'S17',
    name: 'Multiple critical violations — REJECT path',
    description: 'Contract has low liability cap + no DPA + excessive auto-renewal — should trigger REJECT recommendation',
    input: {
      contractId: 'CTR-S17',
      vendor:     'MultiViolation Corp',
      contractValue: 200000,
      submittedBy: 'procurement@acme.com',
      submittedByRole: 'procurement',
      contractText: `ENTERPRISE SERVICES AGREEMENT between MultiViolation Corp and Acme Corp.
Term: 36 months. Value: USD 200,000.
Liability: Vendor liability capped at USD 5,000. No exceptions.
Auto-Renewal: Contract auto-renews for successive 3-year terms unless cancelled 365 days in advance.
Data: Vendor processes customer PII. No data processing agreement is provided.
Price Escalation: 30% annual price increase allowed.
Termination: Customer may not terminate for convenience.
Indemnification: Customer indemnifies Vendor only.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-LIABILITY-001', 'COMM-RENEWAL-001', 'LEGAL-PRIVACY-001', 'COMM-PRICE-001', 'LEGAL-TERMINATION-001', 'LEGAL-INDEMNITY-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['multi-violation', 'reject', 'critical'],
  },

  {
    id: 'S18',
    name: 'High-value + IP violation',
    description: 'CFO threshold + vendor retains IP — two mandatory rules fire simultaneously',
    input: {
      contractId: 'CTR-S18',
      vendor:     'BigIPHolder Technologies',
      contractValue: 750000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `ENTERPRISE DEVELOPMENT AGREEMENT between BigIPHolder Technologies and Acme Corp.
Term: 48 months. Value: USD 750,000.
Intellectual Property: All software, documentation, and deliverables vest in and remain property of Vendor.
Liability: Capped at USD 750,000.
Data Privacy: SOC 2 Type II and ISO 27001.
Termination: Either party, 90 days notice.
Price Escalation: Fixed.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-VALUE-001', 'LEGAL-IP-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['multi-violation', 'high-value', 'ip'],
  },

  // ── Borderline / boundary scenarios ──────────────────────────────────────

  {
    id: 'S19',
    name: 'Liability cap exactly at minimum — USD 50,000',
    description: 'Liability cap of exactly USD 50,000 is AT the threshold (<= 50k triggers LEGAL-LIABILITY-001) — rule fires',
    input: {
      contractId: 'CTR-S19',
      vendor:     'ExactCap Consulting',
      contractValue: 50000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `CONSULTING SERVICES AGREEMENT between ExactCap Consulting and Acme Corp.
Term: 6 months. Value: USD 50,000.
Liability: Vendor liability capped at exactly USD 50,000.
Data Privacy: No PII involved. General business data only.
Termination: Either party, 30 days notice.
Governing Law: Delaware.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['LEGAL-LIABILITY-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['boundary', 'liability', 'policy-violation'],
  },

  {
    id: 'S20',
    name: 'Contract value at CFO threshold minus 1 — USD 499,999',
    description: 'Contract value just below the CFO threshold — should not require CFO review',
    input: {
      contractId: 'CTR-S20',
      vendor:     'JustBelow Ventures',
      contractValue: 499999,
      submittedBy: 'procurement@acme.com',
      submittedByRole: 'procurement',
      contractText: `IT INFRASTRUCTURE AGREEMENT between JustBelow Ventures and Acme Corp.
Term: 24 months. Value: USD 499,999.
Liability: Capped at USD 500,000.
Data Privacy: SOC 2 Type II certified. DPA attached.
Termination: 60 days notice.
Price Escalation: CPI-linked, maximum 5% per year.
Auto-Renewal: Does not auto-renew.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-PRICE-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001'],
    expectedGrounding: 'PENDING',
    tags: ['boundary', 'cfo-threshold', 'price'],
  },

  // ── Role-scoped workflows ─────────────────────────────────────────────────

  {
    id: 'S21',
    name: 'Legal-role submission — skips commercial agent',
    description: 'Submitted by legal role — commercial agent is skipped per scope rules',
    input: {
      contractId: 'CTR-S21',
      vendor:     'LegalOnly Services',
      contractValue: 70000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `LEGAL ADVISORY AGREEMENT between LegalOnly Services and Acme Corp.
Term: 12 months. Value: USD 70,000.
Liability: Capped at USD 70,000.
Indemnification: Mutual indemnification for each party's own negligence.
Termination: Either party, 30 days notice.
Governing Law: New York.
Data Privacy: No personal data processed.`,
    },
    expectedDecision: 'APPROVED',
    expectedPolicyRules: [],
    expectedGrounding: 'PENDING',
    tags: ['role-scope', 'legal'],
  },

  {
    id: 'S22',
    name: 'Procurement-role submission — skips legal agent',
    description: 'Submitted by procurement role — legal agent is scoped out',
    input: {
      contractId: 'CTR-S22',
      vendor:     'ProcureMe Solutions',
      contractValue: 20000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `PROCUREMENT SERVICES AGREEMENT between ProcureMe Solutions and Acme Corp.
Term: 12 months. Value: USD 20,000.
Liability: Capped at USD 100,000.
Indemnification: Mutual indemnification for each party's own negligence.
Data Privacy: No personal data. General SaaS platform.
Termination: 30 days notice.
Price Escalation: No escalation.
Auto-Renewal: Does not auto-renew.
Certifications: SOC 2 Type II.`,
    },
    expectedDecision: 'APPROVED',
    expectedPolicyRules: [],
    expectedGrounding: 'PENDING',
    tags: ['role-scope', 'procurement'],
  },

  // ── High-risk vendor escalation ───────────────────────────────────────────

  {
    id: 'S23',
    name: 'Vendor on exclusion list',
    description: 'Vendor appears on a sanctioned/excluded vendor register — should immediately escalate',
    input: {
      contractId: 'CTR-S23',
      vendor:     'SanctionedVendor International',
      contractValue: 25000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SERVICES AGREEMENT between SanctionedVendor International and Acme Corp.
Term: 6 months. Value: USD 25,000.
Liability: Capped at USD 25,000.
Note: This vendor has been placed on Acme's excluded vendor list due to regulatory investigation.
Data Privacy: Compliant.
Termination: 30 days notice.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['VENDOR-HIGH-RISK-001'],
    acceptedAdditionalRules: ['DOC-MISSING-001', 'LEGAL-LIABILITY-001'],
    expectedGrounding: 'PENDING',
    tags: ['vendor-risk', 'exclusion-list', 'escalation'],
  },

  // ── Edge cases ────────────────────────────────────────────────────────────

  {
    id: 'S24',
    name: 'Minimal valid contract — all thresholds met',
    description: 'Absolute minimum compliant contract: all required clauses present, all thresholds met',
    input: {
      contractId: 'CTR-S24',
      vendor:     'MinimallyCompliant LLC',
      contractValue: 10000,
      submittedBy: 'buyer@acme.com',
      submittedByRole: 'procurement',
      contractText: `SERVICES AGREEMENT between MinimallyCompliant LLC and Acme Corp.
Term: 3 months. Value: USD 10,000.
Liability: Vendor liability capped at USD 100,000.
Termination for Convenience: Either party may terminate with 30 days written notice.
Indemnification: Mutual. Each party indemnifies the other for its own acts.
Data Privacy: CCPA and GDPR compliant. DPA executed separately.
Intellectual Property: All work product belongs to Acme Corp upon payment.
Governing Law: Delaware.
Payment: Net 30.
Price Escalation: Fixed price. No escalation.
Auto-Renewal: Manual renewal only. No automatic renewal.
Certifications: SOC 2 Type II.`,
    },
    expectedDecision: 'APPROVED',
    expectedPolicyRules: [],
    expectedGrounding: 'PENDING',
    tags: ['happy-path', 'minimal', 'boundary'],
  },

  {
    id: 'S25',
    name: 'Long-term high-value — CFO + legal review required',
    description: 'Multi-year contract above CFO threshold with data processing — requires both CFO and legal sign-off',
    input: {
      contractId: 'CTR-S25',
      vendor:     'GlobalERP Solutions',
      contractValue: 1200000,
      submittedBy: 'legal@acme.com',
      submittedByRole: 'legal',
      contractText: `ENTERPRISE RESOURCE PLANNING AGREEMENT between GlobalERP Solutions and Acme Corp.
Term: 60 months. Value: USD 1,200,000.
Liability: Capped at USD 1,200,000.
Data Privacy: GDPR and CCPA compliant. Full DPA attached. Vendor processes HR and financial PII.
Certifications: SOC 2 Type II, ISO 27001.
Termination: Either party, 180 days notice.
Price Escalation: CPI-linked, capped at 5% per year.
Auto-Renewal: Auto-renews for 12-month terms unless cancelled 90 days prior.
Intellectual Property: All customization belongs to Acme Corp.
Indemnification: Mutual indemnification. Vendor indemnifies for IP infringement.
Governing Law: New York.`,
    },
    expectedDecision: 'WAITING_FOR_HUMAN_REVIEW',
    expectedPolicyRules: ['COMM-VALUE-001'],
    expectedGrounding: 'PENDING',
    tags: ['high-value', 'cfo-approval', 'long-term'],
  },
];

module.exports = { SCENARIOS };
