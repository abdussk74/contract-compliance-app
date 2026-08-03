'use strict';

const path = require('path');
const fs   = require('fs');

const CONTRACTS_DIR  = path.join(__dirname, '../../storage/workflows');
const MOCK_CONTRACTS = path.join(__dirname, '../data/vendors/vendor-profiles.json');

/**
 * get_contract_sections
 * Returns extracted sections and key clauses from the current workflow's
 * document agent findings. Falls back to the raw contract text if the
 * document agent has not yet run.
 */
async function getContractSections({ workflowState }) {
  if (!workflowState) return { error: 'workflowState is required', sections: [] };

  const findings = workflowState.agentFindings?.['document-intelligence-agent'];
  if (!findings) {
    return {
      available: false,
      message: 'Document Intelligence Agent has not run yet.',
      sections: [],
    };
  }

  return {
    available:   true,
    contractType:   findings.contractType,
    parties:        findings.parties,
    contractDate:   findings.contractDate,
    termMonths:     findings.termMonths,
    contractValueUSD: findings.contractValueUSD,
    jurisdiction:   findings.jurisdiction,
    sections:       findings.sections || [],
    keyClauses:     findings.keyClauses || [],
    missingClauses: findings.missingClauses || [],
    extractionStatus: findings.extractionStatus,
  };
}

/**
 * find_previous_contracts
 * Returns prior contract metadata for the given vendor from the mock
 * vendor-profiles store (in production this would hit the contract management system).
 */
async function findPreviousContracts({ vendorId, vendorName }) {
  let profiles;
  try {
    const raw = fs.readFileSync(MOCK_CONTRACTS, 'utf8');
    profiles = JSON.parse(raw);
  } catch (err) {
    return { error: 'Could not load vendor profiles: ' + err.message, contracts: [] };
  }

  const allVendors  = Object.values(profiles.vendors || {});
  const search      = (vendorName || '').toLowerCase();
  const searchWords = search.split(/\s+/)
    .map(w => w.replace(/[^a-z]/g, ''))
    .filter(w => w.length >= 5);

  const entry = allVendors.find(v => {
    if (vendorId && v.vendorId === vendorId) return true;
    if (!vendorName) return false;
    if (v.name.toLowerCase().includes(search) || search.includes(v.name.toLowerCase())) return true;
    if (searchWords.some(w => v.name.toLowerCase().includes(w))) return true;
    return (v.aliases || []).some(a => {
      const al = a.toLowerCase();
      return al.includes(search) || search.includes(al);
    });
  });

  if (!entry) {
    return { found: false, message: `No vendor record found for "${vendorId || vendorName}"`, contracts: [] };
  }

  return {
    found:      true,
    vendorId:   entry.vendorId,
    vendorName: entry.name,
    contracts:  (entry.priorContracts || []).map(c =>
      typeof c === 'string' ? { contractId: c, status: 'CLOSED' } : c
    ),
    totalCount: (entry.priorContracts || []).length,
    riskTier:   entry.riskRating || 'UNKNOWN',       // JSON uses riskRating
  };
}

module.exports = { getContractSections, findPreviousContracts };
