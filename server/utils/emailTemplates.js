const COLORS = {
  APPROVED: { badge: '#16A34A', light: '#F0FDF4', border: '#BBF7D0', text: '#15803D' },
  REVIEW:   { badge: '#D97706', light: '#FFFBEB', border: '#FDE68A', text: '#B45309' },
  REJECTED: { badge: '#DC2626', light: '#FEF2F2', border: '#FECACA', text: '#B91C1C' }
};

const DECISION_LABELS = {
  APPROVED: 'APPROVED',
  REVIEW:   'NEEDS REVIEW',
  REJECTED: 'REJECTED'
};

function buildEmail(analysis, contractId) {
  const c = COLORS[analysis.decision] || COLORS.REVIEW;
  const label = DECISION_LABELS[analysis.decision] || analysis.decision;

  const violationsHtml = analysis.violations && analysis.violations.length > 0
    ? `
      <div style="margin-top:24px;">
        <h3 style="margin:0 0 12px;font-size:15px;color:#111827;">Violations Detected</h3>
        <ul style="margin:0;padding:0;list-style:none;">
          ${analysis.violations.map(v => `
            <li style="display:flex;align-items:flex-start;gap:8px;padding:8px 0;border-bottom:1px solid #F3F4F6;">
              <span style="color:#DC2626;font-size:16px;line-height:1.4;">&#9888;</span>
              <span style="color:#374151;font-size:14px;">${escapeHtml(v)}</span>
            </li>`).join('')}
        </ul>
      </div>`
    : `<p style="color:#16A34A;font-size:14px;margin-top:16px;">&#10003; No compliance violations detected.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Contract Compliance Decision — ${contractId}</title>
</head>
<body style="margin:0;padding:0;background:#F9FAFB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F9FAFB;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border-radius:12px;border:1px solid #E5E7EB;overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="background:${c.badge};padding:28px 32px;">
              <p style="margin:0;color:rgba(255,255,255,0.85);font-size:12px;letter-spacing:1px;text-transform:uppercase;">Acme Corporation</p>
              <h1 style="margin:8px 0 0;color:#FFFFFF;font-size:28px;font-weight:700;">Contract Compliance Decision</h1>
            </td>
          </tr>

          <!-- Decision badge -->
          <tr>
            <td style="padding:28px 32px 0;">
              <div style="display:inline-block;background:${c.light};border:2px solid ${c.badge};border-radius:8px;padding:12px 24px;">
                <span style="color:${c.badge};font-size:22px;font-weight:800;letter-spacing:1px;">${label}</span>
              </div>
            </td>
          </tr>

          <!-- Core details -->
          <tr>
            <td style="padding:24px 32px;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Contract ID</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:#111827;">${escapeHtml(contractId)}</p>
                  </td>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Vendor</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:#111827;">${escapeHtml(analysis.vendor || 'Unknown')}</p>
                  </td>
                </tr>
                <tr>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Risk Score</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:${c.badge};">${analysis.riskScore}/10</p>
                  </td>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">AI Confidence</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:#111827;">${analysis.confidence}%</p>
                  </td>
                </tr>
                <tr>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Payment Terms</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:#111827;">${analysis.paymentTermsDays ? `Net ${analysis.paymentTermsDays}` : 'N/A'}</p>
                  </td>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Expiry Date</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:#111827;">${analysis.expiryDate || 'Not specified'}</p>
                  </td>
                </tr>
                <tr>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Auto-Renewal</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:${analysis.autoRenewal ? '#D97706' : '#16A34A'};">
                      ${analysis.autoRenewal ? `Yes (${analysis.autoRenewalNoticeDays ? analysis.autoRenewalNoticeDays + ' days notice' : 'notice required'})` : 'No'}
                    </p>
                  </td>
                  <td width="50%" style="padding-bottom:16px;vertical-align:top;">
                    <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Penalty Clause</p>
                    <p style="margin:4px 0 0;font-size:15px;font-weight:600;color:${analysis.penaltyClause ? '#D97706' : '#16A34A'};">
                      ${analysis.penaltyClause ? 'Yes' : 'No'}
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Liability cap -->
              <div style="background:#F9FAFB;border-radius:8px;padding:14px 16px;margin-bottom:16px;">
                <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;">Liability Cap</p>
                <p style="margin:6px 0 0;font-size:14px;color:#374151;">${escapeHtml(analysis.liabilityCap || 'Not specified')}</p>
              </div>

              ${violationsHtml}

              <!-- Summary -->
              <div style="background:${c.light};border-left:4px solid ${c.badge};border-radius:4px;padding:16px;margin-top:24px;">
                <p style="margin:0;font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">AI Summary</p>
                <p style="margin:0;font-size:15px;color:#111827;line-height:1.6;font-style:italic;">"${escapeHtml(analysis.summary || '')}"</p>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 32px;text-align:center;">
              <p style="margin:0;font-size:12px;color:#9CA3AF;">Processed by <strong>Acme Contract Compliance AI</strong> &mdash; ${new Date().toUTCString()}</p>
              <p style="margin:6px 0 0;font-size:11px;color:#D1D5DB;">This is an automated analysis. Always verify with your legal team before signing.</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function escapeHtml(str) {
  if (typeof str !== 'string') return String(str ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = { buildEmail };
