'use strict';

// Tool registry definition — each entry is the authoritative specification for a tool.
// Agents may propose these tools; application code authorizes and executes them.
const TOOL_DEFINITIONS = {
  get_contract_sections: {
    name:        'get_contract_sections',
    description: 'Returns the structured sections and key clauses extracted by the Document Intelligence Agent from the current contract.',
    readOnly:    true,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor', 'commercial-risk-agent', 'legal-risk-agent'],
    timeoutMs:   5_000,
    maxRetries:  1,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        clauseTypes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional filter — specific clause types to return (e.g. ["LIABILITY", "TERMINATION"]).',
        },
      },
      required: [],
    },
  },

  retrieve_company_policy: {
    name:        'retrieve_company_policy',
    description: 'Performs a semantic search (RAG) over Acme Corporation policy documents and returns the most relevant policy sections for a given topic or category.',
    readOnly:    true,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor', 'commercial-risk-agent', 'legal-risk-agent', 'document-intelligence-agent'],
    timeoutMs:   10_000,
    maxRetries:  2,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language query describing the policy topic to retrieve.',
        },
        category: {
          type: 'string',
          enum: ['liability', 'termination', 'payment', 'auto-renewal', 'privacy', 'indemnification', 'price-increases', 'information-security', 'approved-clauses'],
          description: 'Optional category filter to narrow results.',
        },
        topK: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          description: 'Number of policy sections to return (default: 3).',
        },
      },
      required: ['query'],
    },
  },

  retrieve_approved_clause: {
    name:        'retrieve_approved_clause',
    description: 'Returns pre-approved standard contract clause language from Acme\'s approved clause library.',
    readOnly:    true,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor', 'legal-risk-agent'],
    timeoutMs:   10_000,
    maxRetries:  2,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        clauseType: {
          type: 'string',
          description: 'The type of clause to retrieve (e.g. "liability cap", "termination for convenience", "data protection").',
        },
      },
      required: ['clauseType'],
    },
  },

  get_vendor_risk_profile: {
    name:        'get_vendor_risk_profile',
    description: 'Returns the vendor risk profile including security assessment status, known incidents, financial health, and prior contract history.',
    readOnly:    true,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor', 'vendor-risk-agent'],
    timeoutMs:   5_000,
    maxRetries:  1,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        vendorName: {
          type: 'string',
          description: 'The vendor name as extracted from the contract.',
        },
      },
      required: ['vendorName'],
    },
  },

  find_previous_contracts: {
    name:        'find_previous_contracts',
    description: 'Searches for prior contracts with the same vendor and returns a summary of terms, exceptions granted, and performance history.',
    readOnly:    true,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor', 'commercial-risk-agent'],
    timeoutMs:   5_000,
    maxRetries:  1,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        vendorName: { type: 'string' },
      },
      required: ['vendorName'],
    },
  },

  calculate_financial_exposure: {
    name:        'calculate_financial_exposure',
    description: 'Calculates Acme\'s maximum financial exposure given contract value, liability cap, termination fees, and minimum spend commitments.',
    readOnly:    true,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor', 'commercial-risk-agent'],
    timeoutMs:   2_000,
    maxRetries:  1,
    auditRequired: false,
    inputSchema: {
      type: 'object',
      properties: {
        contractValueUSD:   { type: 'number' },
        liabilityCapPct:    { type: 'number', description: 'Liability cap as % of annual fees (null if fixed).' },
        liabilityCapFixedUSD: { type: 'number', description: 'Fixed liability cap in USD (null if percentage).' },
        terminationFeePct:  { type: 'number', description: 'Early termination fee as % of remaining value.' },
        minSpendPct:        { type: 'number', description: 'Minimum spend commitment as % of contracted volume.' },
        termMonths:         { type: 'number' },
      },
      required: ['contractValueUSD', 'termMonths'],
    },
  },

  request_human_approval: {
    name:        'request_human_approval',
    description: 'Escalates the current review to a human reviewer. Sets workflow status to WAITING_FOR_HUMAN_REVIEW.',
    readOnly:    false,
    requiresHumanApproval: true,
    allowedAgents: ['supervisor'],
    timeoutMs:   5_000,
    maxRetries:  0,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        reason:        { type: 'string', description: 'Why human approval is required.' },
        escalationLevel: { type: 'string', enum: ['STANDARD', 'URGENT', 'CRITICAL'], description: 'Urgency level for the review queue.' },
        requiredReviewerRole: { type: 'string', description: 'Role that must approve (e.g. "legal", "cfo", "ciso").' },
      },
      required: ['reason', 'escalationLevel'],
    },
  },

  update_review_status: {
    name:        'update_review_status',
    description: 'Updates the workflow status and records the AI recommendation.',
    readOnly:    false,
    requiresHumanApproval: false,
    allowedAgents: ['supervisor'],
    timeoutMs:   3_000,
    maxRetries:  0,
    auditRequired: true,
    inputSchema: {
      type: 'object',
      properties: {
        recommendation: { type: 'string', enum: ['APPROVE', 'REJECT', 'NEEDS_REVIEW'] },
        rationale:      { type: 'string' },
        keyFindings:    { type: 'array', items: { type: 'string' } },
      },
      required: ['recommendation', 'rationale'],
    },
  },
};

const VALID_TOOL_NAMES = new Set(Object.keys(TOOL_DEFINITIONS));

module.exports = { TOOL_DEFINITIONS, VALID_TOOL_NAMES };
