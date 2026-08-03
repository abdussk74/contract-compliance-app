'use strict';

const nodemailer = require('nodemailer');
const { config } = require('../config/config');
const { buildEmail } = require('../utils/emailTemplates');

const DECISION_LABELS = {
  APPROVED: 'APPROVED',
  REVIEW:   'NEEDS REVIEW',
  REJECTED: 'REJECTED',
};

// Singleton transport — created once on first use so credentials are not
// re-read and the connection pool is reused across requests.
let _transport = null;

function getTransport() {
  if (!_transport) {
    _transport = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: config.email.gmailUser,
        pass: config.email.gmailPassword,
      },
    });
  }
  return _transport;
}

async function sendComplianceEmail(analysis, contractId, recipientEmail) {
  const transport = getTransport();
  const label     = DECISION_LABELS[analysis.decision] || analysis.decision;
  const html      = buildEmail(analysis, contractId);

  const subjectEmoji = { APPROVED: '✅', REVIEW: '⚠️', REJECTED: '🚨' }[analysis.decision] || '📋';

  await transport.sendMail({
    from:    `"Acme Contract Compliance AI" <${config.email.gmailUser}>`,
    to:      recipientEmail,
    subject: `${subjectEmoji} Contract ${label} — ${contractId} | ${analysis.vendor || 'Unknown Vendor'}`,
    html,
  });
}

module.exports = { sendComplianceEmail };
