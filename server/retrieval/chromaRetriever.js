'use strict';

// Suppress the benign "OpenTelemetry is not enabled" info log from the chromadb
// npm client — it fires when @opentelemetry/sdk-node is absent, which is intentional.
const _origInfo = console.info.bind(console);
console.info = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('OpenTelemetry')) return;
  _origInfo(...args);
};

const { ChromaClient } = require('chromadb');

// Restore console.info after the chromadb module has loaded.
console.info = _origInfo;

const OpenAI     = require('openai');
const { config } = require('../config/config');

// Use our own OpenAI client for embeddings — avoids the chromadb
// OpenAIEmbeddingFunction compatibility issues with newer openai SDK versions.
let _openai = null;
function getOpenAI() {
  if (!_openai) _openai = new OpenAI({ apiKey: config.openai.apiKey });
  return _openai;
}

let _client    = null;
let _available = null;

function getClient() {
  if (!_client) _client = new ChromaClient({ path: config.chroma.url });
  return _client;
}

// Generate a single embedding vector via the openai SDK directly.
async function embed(text) {
  const safe = typeof text === 'string' ? text.trim() : '';
  if (!safe) throw new Error('embed() called with empty or non-string input');
  const response = await getOpenAI().embeddings.create({
    model: config.openai.embeddingModel,
    input: safe,
  });
  return response.data[0].embedding;
}

async function isAvailable() {
  if (_available !== null) return _available;
  try {
    await getClient().heartbeat();
    _available = true;
  } catch {
    _available = false;
    console.warn('[ChromaDB] Not reachable at', config.chroma.url,
      '— policy retrieval will return empty results. Run: chroma run --path ./chroma-data --port 8000');
  }
  setTimeout(() => { _available = null; }, 30_000);
  return _available;
}

// Get a collection without an embedding function — we supply embeddings ourselves.
async function getCollection(name) {
  return getClient().getCollection({ name });
}

// ── searchPolicies ────────────────────────────────────────────────────────────
async function searchPolicies(query, category = null, topK = 3) {
  if (!(await isAvailable())) return [];

  try {
    const embedding  = await embed(query);
    const collection = await getCollection(config.chroma.policiesCollection);

    const queryOpts = {
      queryEmbeddings: [embedding],
      nResults:        topK,
      include:         ['documents', 'metadatas', 'distances'],
    };
    if (category) queryOpts.where = { category };

    const results = await collection.query(queryOpts);
    return formatResults(results);
  } catch (err) {
    console.error('[ChromaDB] searchPolicies error:', err.message);
    return [];
  }
}

// ── searchApprovedClauses ─────────────────────────────────────────────────────
async function searchApprovedClauses(clauseType, topK = 2) {
  if (!(await isAvailable())) return [];

  try {
    const embedding  = await embed(clauseType);
    const collection = await getCollection(config.chroma.clausesCollection);

    const results = await collection.query({
      queryEmbeddings: [embedding],
      nResults:        topK,
      include:         ['documents', 'metadatas', 'distances'],
    });
    return formatResults(results);
  } catch (err) {
    console.error('[ChromaDB] searchApprovedClauses error:', err.message);
    return [];
  }
}

// ── Format raw ChromaDB results ───────────────────────────────────────────────
function formatResults(raw) {
  const docs      = raw.documents?.[0] || [];
  const metas     = raw.metadatas?.[0] || [];
  const distances = raw.distances?.[0] || [];

  return docs.map((doc, i) => {
    const meta  = metas[i] || {};
    const dist  = distances[i] !== undefined ? distances[i] : 1;
    // Cosine distance → similarity: score = 1 - distance (already 0-1 for cosine)
    const score = Math.max(0, Math.min(1, 1 - dist));

    return {
      documentId:     meta.documentId     || `doc-${i}`,
      policyId:       meta.policyId       || null,
      title:          meta.title          || null,
      category:       meta.category       || null,
      sectionId:      meta.sectionId      || null,
      sectionHeading: meta.sectionHeading || null,
      content:        doc,
      score:          Math.round(score * 1000) / 1000,
      version:        meta.version        || null,
      effectiveDate:  meta.effectiveDate  || null,
      source:         'chromadb',
    };
  });
}

module.exports = { searchPolicies, searchApprovedClauses, isAvailable };
