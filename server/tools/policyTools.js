'use strict';

const retrievalService = require('../retrieval/retrievalService');
const { config }       = require('../config/config');

/**
 * retrieve_company_policy
 * Semantic search over Acme policy documents via ChromaDB RAG.
 */
async function retrieveCompanyPolicy({ query, category = null, topK }) {
  // Guard: LLM sometimes omits the query field — fall back to a broad search.
  const safeQuery = (typeof query === 'string' && query.trim().length > 0)
    ? query.trim()
    : 'contract compliance policy liability payment termination data privacy';

  const k       = topK || config.chroma.topK;
  const results = await retrievalService.searchPolicies(safeQuery, category, k);

  if (results.length === 0) {
    return {
      found:   false,
      message: 'No relevant policy sections found. ChromaDB may be unavailable or no matches above threshold.',
      results: [],
    };
  }

  return {
    found:   true,
    count:   results.length,
    results: results.map(r => ({
      policyId:       r.policyId,
      title:          r.title,
      category:       r.category,
      sectionId:      r.sectionId,
      sectionHeading: r.sectionHeading,
      content:        r.content,
      relevanceScore: r.score,
      version:        r.version,
      effectiveDate:  r.effectiveDate,
    })),
  };
}

/**
 * retrieve_approved_clause
 * Returns pre-approved standard contract clause language from the clause library.
 */
async function retrieveApprovedClause({ clauseType, topK }) {
  const safeType = (typeof clauseType === 'string' && clauseType.trim().length > 0)
    ? clauseType.trim()
    : 'standard clause';

  const k       = topK || 2;
  const results = await retrievalService.searchApprovedClauses(safeType, k);

  if (results.length === 0) {
    return {
      found:      false,
      clauseType,
      message:    'No approved clause found for this type. ChromaDB may be unavailable.',
      clauses:    [],
    };
  }

  return {
    found:      true,
    clauseType,
    count:      results.length,
    clauses:    results.map(r => ({
      sectionId:      r.sectionId,
      sectionHeading: r.sectionHeading,
      content:        r.content,
      relevanceScore: r.score,
      policyId:       r.policyId,
      version:        r.version,
    })),
  };
}

module.exports = { retrieveCompanyPolicy, retrieveApprovedClause };
