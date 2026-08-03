'use strict';

/**
 * Retrieval service interface.
 * All callers use this module — the underlying implementation (ChromaDB, keyword,
 * future vector DB) is swapped here without touching agent or tool code.
 */

const chromaRetriever = require('./chromaRetriever');

/**
 * Search the policy knowledge base.
 * @param {string} query  - Natural-language search query
 * @param {string} [category] - Optional category filter
 * @param {number} [topK=3]   - Max results to return
 * @returns {Promise<RetrievalResult[]>}
 */
async function searchPolicies(query, category = null, topK = 3) {
  return chromaRetriever.searchPolicies(query, category, topK);
}

/**
 * Search the approved-clause library.
 * @param {string} clauseType - Type of clause to retrieve
 * @param {number} [topK=2]
 * @returns {Promise<RetrievalResult[]>}
 */
async function searchApprovedClauses(clauseType, topK = 2) {
  return chromaRetriever.searchApprovedClauses(clauseType, topK);
}

/**
 * Checks whether the retrieval backend is reachable.
 * @returns {Promise<boolean>}
 */
async function isAvailable() {
  return chromaRetriever.isAvailable();
}

/**
 * @typedef {Object} RetrievalResult
 * @property {string} documentId
 * @property {string} policyId
 * @property {string} title
 * @property {string} category
 * @property {string} sectionId
 * @property {string} sectionHeading
 * @property {string} content
 * @property {number} score        - Similarity score 0-1 (higher = more relevant)
 * @property {string} version
 * @property {string} effectiveDate
 * @property {string} source       - always 'chromadb'
 */

module.exports = { searchPolicies, searchApprovedClauses, isAvailable };
