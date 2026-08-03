#!/usr/bin/env node
'use strict';

/**
 * Seed script — populates ChromaDB with Acme Corporation policy documents.
 *
 * Prerequisites:
 *   pip install chromadb
 *   chroma run --path ./chroma-data --port 8000
 *
 * Usage:
 *   npm run seed
 */

require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const path   = require('path');
const fs     = require('fs');
const { ChromaClient } = require('chromadb');
const OpenAI = require('openai');
const { config } = require('../config/config');

const POLICIES_DIR = path.join(__dirname, '../data/policies');

const POLICY_FILES = [
  'liability.json',
  'termination.json',
  'payment-terms.json',
  'auto-renewal.json',
  'privacy-data.json',
  'indemnification.json',
  'price-increases.json',
  'information-security.json',
  'governing-law.json',
  'intellectual-property.json',
  'confidentiality.json',
  'dispute-resolution.json',
  'insurance.json',
];

const CLAUSE_FILES = ['approved-clauses.json'];

const openai = new OpenAI({ apiKey: config.openai.apiKey });

// Embed an array of strings in one API call (max 2048 inputs per request).
async function embedBatch(texts) {
  const response = await openai.embeddings.create({
    model: config.openai.embeddingModel,
    input: texts,
  });
  // response.data is sorted by index
  return response.data.map(d => d.embedding);
}

async function seed() {
  console.log('\n══════════════════════════════════════════════');
  console.log('  Acme Contract Compliance — Policy Seeder');
  console.log('══════════════════════════════════════════════');
  console.log(`  ChromaDB  : ${config.chroma.url}`);
  console.log(`  Embedding : ${config.openai.embeddingModel}`);
  console.log('');

  const client = new ChromaClient({ path: config.chroma.url });

  try {
    await client.heartbeat();
    console.log('  ✓ ChromaDB connection OK');
  } catch (err) {
    console.error('\n  ✗ Cannot connect to ChromaDB at', config.chroma.url);
    console.error('  Start it with: chroma run --path ./chroma-data --port 8000\n');
    process.exit(1);
  }

  await seedCollection(client, config.chroma.policiesCollection, POLICY_FILES);
  await seedCollection(client, config.chroma.clausesCollection,  CLAUSE_FILES);

  console.log('\n  ✓ Seeding complete\n');
}

async function seedCollection(client, collectionName, files) {
  console.log(`\n  Seeding collection: "${collectionName}"`);

  try {
    await client.deleteCollection({ name: collectionName });
    console.log(`    Deleted existing collection "${collectionName}"`);
  } catch {
    // Collection didn't exist — fine
  }

  // No embeddingFunction — we supply embeddings ourselves.
  const collection = await client.createCollection({
    name:     collectionName,
    metadata: { 'hnsw:space': 'cosine' },
  });

  const ids       = [];
  const documents = [];
  const metadatas = [];

  for (const filename of files) {
    const filePath = path.join(POLICIES_DIR, filename);
    if (!fs.existsSync(filePath)) {
      console.warn(`    ⚠ File not found, skipping: ${filename}`);
      continue;
    }

    const policy = JSON.parse(fs.readFileSync(filePath, 'utf8'));

    for (const section of policy.sections) {
      ids.push(`${policy.policyId}-${section.sectionId}`);
      documents.push(section.content);
      metadatas.push({
        documentId:     `${policy.policyId}-${section.sectionId}`,
        policyId:       policy.policyId,
        title:          policy.title,
        category:       policy.category,
        sectionId:      section.sectionId,
        sectionHeading: section.heading,
        version:        policy.version,
        effectiveDate:  policy.effectiveDate,
        owner:          policy.owner,
      });
    }

    console.log(`    ✓ Loaded ${policy.sections.length} sections from ${filename}`);
  }

  if (ids.length === 0) {
    console.warn('    ⚠ No documents to embed — skipping upsert');
    return;
  }

  console.log(`    Embedding ${ids.length} sections via OpenAI (${config.openai.embeddingModel})…`);
  const embeddings = await embedBatch(documents);

  await collection.upsert({ ids, documents, metadatas, embeddings });
  console.log(`    ✓ ${ids.length} sections embedded and stored`);
}

seed().catch(err => {
  console.error('\n  Seed failed:', err.message);
  process.exit(1);
});
