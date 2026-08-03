'use strict';

require('dotenv').config();

const { validateConfig, config } = require('./config/config');
validateConfig(); // Fail fast — exits if OPENAI_API_KEY is absent

const express   = require('express');
const cors      = require('cors');
const path      = require('path');
const rateLimit = require('express-rate-limit');

const complianceRouter = require('./routes/compliance');
const reviewsRouter    = require('./routes/reviews');
const metrics          = require('./observability/metricsCollector');

const app = express();

// ── CORS ──────────────────────────────────────────────────────────────────────
// Restricted to configured origins; defaults to http://localhost:3000.
// Set ALLOWED_ORIGINS in .env for additional or production domains.
app.use(cors({
  origin:         config.cors.allowedOrigins,
  methods:        ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));

// ── Body parsing ──────────────────────────────────────────────────────────────
// 1 MB: enough for the largest realistic contract text (~50 pages).
app.use(express.json({ limit: '1mb' }));

// ── Rate limiting on the analysis endpoint ────────────────────────────────────
// Prevents runaway OpenAI cost from automated callers.
// Defaults: 10 requests per 15 minutes per IP (configurable via .env).
const analyseLimiter = rateLimit({
  windowMs:        config.rateLimit.windowMs,
  max:             config.rateLimit.maxRequests,
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { success: false, error: 'Too many requests. Please try again later.' },
});
app.use('/api/analyse', analyseLimiter);

// ── Static files ──────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../client'), { index: false }));

// ── API routes ────────────────────────────────────────────────────────────────
app.use('/api', complianceRouter);
app.use('/api/reviews', reviewsRouter);

// ── Observability ─────────────────────────────────────────────────────────────
app.get('/api/metrics', (_req, res) => res.json(metrics.getReport()));
app.get('/api/metrics/summary', (_req, res) => res.json(metrics.getSummary()));

// ── UI ────────────────────────────────────────────────────────────────────────
app.get('/',  (_req, res) => res.sendFile(path.join(__dirname, '../client/demo.html')));
app.get('*',  (_req, res) => res.sendFile(path.join(__dirname, '../client/demo.html')));

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(config.port, () => {
  console.log(`\n  Contract Compliance App  →  http://localhost:${config.port}`);
  console.log(`  OpenAI model :  ${config.openai.model}`);
  console.log(`  Gmail user   :  ${config.email.gmailUser || '(not configured)'}`);
  console.log(`  CORS origins :  ${config.cors.allowedOrigins.join(', ')}\n`);
});
