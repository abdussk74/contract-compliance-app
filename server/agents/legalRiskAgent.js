'use strict';

const { callModel }    = require('../services/modelGateway');
const { getPrompt }    = require('../services/promptRegistry');
const retrievalService = require('../retrieval/retrievalService');

const AGENT_ID = 'legal-risk-agent';

/**
 * Legal Risk Agent
 *
 * Evaluates liability, indemnification, data privacy (CCPA/CPRA), governing law,
 * arbitration, and legal enforceability under US law.
 * Augments analysis with relevant legal policy excerpts from ChromaDB (RAG).
 *
 * Depends on: document-intelligence-agent findings.
 *
 * @param {object} workflowState
 * @returns {Promise<AgentResult>}
 */
async function run(workflowState) {
  const docFindings = workflowState.agentFindings?.['document-intelligence-agent'];
  if (!docFindings) {
    return failure('document-intelligence-agent findings are required but absent');
  }

  // Retrieve relevant legal policies from ChromaDB.
  // Retrieval failure must NOT silently fall back to model memory.
  let policyResults = [];
  let policyRetrievalStatus = 'SUCCESS';
  let policyRetrievalError  = null;

  try {
    policyResults = await retrievalService.searchPolicies(
      'liability indemnification data privacy CCPA CPRA governing law arbitration intellectual property',
      null,
      5
    );
    policyRetrievalStatus = policyResults.length > 0 ? 'SUCCESS' : 'EMPTY';
  } catch (err) {
    policyRetrievalStatus = 'FAILED';
    policyRetrievalError  = err.message;
  }

  const prompt = getPrompt('legal-risk-v1');

  const userContent = buildUserContent(
    workflowState.contractText || '',
    docFindings,
    policyResults,
    workflowState,
    policyRetrievalStatus
  );

  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user',   content: userContent },
  ];

  let modelResponse;
  try {
    modelResponse = await callModel({
      agentName:  AGENT_ID,
      promptName: prompt.name,
      messages,
      temperature: 0.1,
    });
  } catch (err) {
    return failure(`Model call failed: ${err.message}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(modelResponse.content);
  } catch {
    return failure('Model returned invalid JSON');
  }

  if (typeof parsed.riskScore === 'undefined') {
    return failure('Model response missing riskScore');
  }

  return {
    agentId:               AGENT_ID,
    success:               true,
    findings:              parsed,
    policiesUsed:          policyResults.length,
    policyRetrievalStatus,
    policyRetrievalError,
    groundingStatus:       policyRetrievalStatus === 'SUCCESS' ? 'FULLY_GROUNDED'
                         : policyRetrievalStatus === 'EMPTY'   ? 'PARTIALLY_GROUNDED'
                         :                                        'RETRIEVAL_FAILED',
    usage:                 modelResponse.usage,
    cost:                  modelResponse.cost,
    latency:               modelResponse.latency,
    promptName:            prompt.name,
    completedAt:           new Date().toISOString(),
  };
}

function buildUserContent(contractText, docFindings, policyResults, workflowState, policyRetrievalStatus = 'SUCCESS') {
  let policySection;
  if (policyRetrievalStatus === 'FAILED') {
    // Explicitly label ungrounded analysis — model must not invent policy content
    policySection = [
      'POLICY RETRIEVAL STATUS: FAILED',
      'Policy documents are unavailable. This analysis is PRELIMINARY_UNGROUNDED_ANALYSIS.',
      'Do NOT rely on general knowledge as a substitute for retrieved policy content.',
      'Recommendation must be MANDATORY_REVIEW when policy retrieval has failed.',
    ].join('\n');
  } else if (policyResults.length === 0) {
    policySection = [
      'POLICY RETRIEVAL STATUS: EMPTY',
      'No matching policy sections were retrieved. Analysis may be partially grounded.',
      'Do NOT substitute general knowledge for policy content. Use APPROVE_WITH_REVIEW at most.',
    ].join('\n');
  } else {
    policySection = policyResults.map(p =>
      `[${p.policyId} §${p.sectionId} — ${p.sectionHeading} (relevance: ${p.score})]:\n${p.content}`
    ).join('\n\n');
  }

  return [
    'CONTRACT METADATA (from Document Intelligence Agent):',
    JSON.stringify({
      contractType:   docFindings.contractType,
      parties:        docFindings.parties,
      jurisdiction:   docFindings.jurisdiction,
      termMonths:     docFindings.termMonths,
      keyClauses:     docFindings.keyClauses,
      missingClauses: docFindings.missingClauses,
    }, null, 2),
    '',
    'SUBMITTER ROLE:',
    workflowState.submittedByRole || 'Not specified',
    '',
    'RETRIEVED ACME LEGAL POLICIES:',
    policySection,
    '',
    'CONTRACT TEXT:',
    '<CONTRACT_CONTENT>',
    contractText,
    '</CONTRACT_CONTENT>',
  ].join('\n');
}

function failure(message) {
  return {
    agentId:     AGENT_ID,
    success:     false,
    error:       message,
    findings:    null,
    completedAt: new Date().toISOString(),
  };
}

module.exports = { run, AGENT_ID };
