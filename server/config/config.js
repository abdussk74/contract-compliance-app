'use strict';

const REQUIRED_VARS = ['OPENAI_API_KEY'];

function validateConfig() {
  const missing = REQUIRED_VARS.filter(key => !process.env[key] || process.env[key].trim() === '');
  if (missing.length > 0) {
    console.error('\n[CONFIG ERROR] Missing required environment variables:');
    missing.forEach(k => console.error(`  - ${k}`));
    console.error('\nCopy .env.example to .env and fill in your values.\n');
    process.exit(1);
  }
}

const config = {
  port: parseInt(process.env.PORT, 10) || 3000,

  openai: {
    apiKey:         process.env.OPENAI_API_KEY,
    model:          process.env.OPENAI_MODEL || 'gpt-4o-mini',
    embeddingModel: process.env.EMBEDDING_MODEL || 'text-embedding-3-small',
    timeoutMs:      parseInt(process.env.OPENAI_TIMEOUT_MS, 10) || 60_000,
    maxRetries:     parseInt(process.env.OPENAI_MAX_RETRIES, 10) || 3,
    retryDelayMs:   parseInt(process.env.OPENAI_RETRY_DELAY_MS, 10) || 1_000,
  },

  email: {
    gmailUser:        process.env.GMAIL_USER        || null,
    gmailPassword:    process.env.GMAIL_APP_PASSWORD || null,
    defaultRecipient: process.env.COMPLIANCE_EMAIL  || null,
  },

  cors: {
    allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000')
      .split(',').map(s => s.trim()).filter(Boolean),
  },

  rateLimit: {
    windowMs:    parseInt(process.env.RATE_LIMIT_WINDOW_MS,    10) || 15 * 60 * 1000,
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 10,
  },

  chroma: {
    url:               process.env.CHROMA_URL                || 'http://localhost:8000',
    policiesCollection: process.env.CHROMA_POLICIES_COLLECTION || 'acme_policies',
    clausesCollection:  process.env.CHROMA_CLAUSES_COLLECTION  || 'acme_approved_clauses',
    topK:              parseInt(process.env.CHROMA_TOP_K, 10)  || 3,
  },

  workflow: {
    maxSteps:      parseInt(process.env.WORKFLOW_MAX_STEPS,       10) || 30,
    maxModelCalls: parseInt(process.env.WORKFLOW_MAX_MODEL_CALLS, 10) || 25,
    maxToolCalls:  parseInt(process.env.WORKFLOW_MAX_TOOL_CALLS,  10) || 30,
    timeoutMs:     parseInt(process.env.WORKFLOW_TIMEOUT_MS,      10) || 300_000,
  },
};

module.exports = { config, validateConfig };
