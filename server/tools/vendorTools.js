'use strict';

const path = require('path');
const fs   = require('fs');

const VENDOR_FILE = path.join(__dirname, '../data/vendors/vendor-profiles.json');

/**
 * get_vendor_risk_profile
 * Looks up the vendor's risk profile from the enterprise vendor database mock.
 */
async function getVendorRiskProfile({ vendorId, vendorName }) {
  let profiles;
  try {
    const raw = fs.readFileSync(VENDOR_FILE, 'utf8');
    profiles  = JSON.parse(raw);
  } catch (err) {
    return { error: 'Cannot load vendor database: ' + err.message, found: false };
  }

  // vendors is a keyed object — convert to array for searching
  const allVendors = Object.values(profiles.vendors || {});

  const search = (vendorName || '').toLowerCase();
  // Split into meaningful words; strip punctuation and require ≥5 chars to
  // avoid false positives from common suffixes like "corp", "inc", "llc".
  const searchWords = search.split(/\s+/)
    .map(w => w.replace(/[^a-z]/g, ''))
    .filter(w => w.length >= 5);

  const entry = allVendors.find(v => {
    if (vendorId && v.vendorId === vendorId) return true;
    if (!vendorName) return false;
    // Exact or substring match on name
    if (v.name.toLowerCase().includes(search) || search.includes(v.name.toLowerCase())) return true;
    // Any search word appears in the vendor name (catches "ClearPath IT Services" → "ClearPath Communications Inc.")
    if (searchWords.some(w => v.name.toLowerCase().includes(w))) return true;
    // Alias matching
    return (v.aliases || []).some(a => {
      const al = a.toLowerCase();
      return al.includes(search) || search.includes(al);
    });
  });

  if (!entry) {
    return {
      found:    false,
      message:  `Vendor not found: "${vendorId || vendorName}". Treat as unvetted — escalate for due diligence.`,
      riskTier: 'UNKNOWN',
    };
  }

  // Map JSON field names → canonical tool response shape
  const sec         = entry.securityAssessment || {};
  const certExpired = sec.status === 'EXPIRED';

  return {
    found:      true,
    vendorId:   entry.vendorId,
    vendorName: entry.name,
    category:   entry.category || null,
    riskTier:   entry.riskRating || 'UNKNOWN',       // JSON uses riskRating
    certifications: {
      soc2TypeII: {
        status:   sec.status,
        expiry:   sec.expiryDate,
        expired:  certExpired,
        assessor: sec.assessorFirm || null,
        findings: sec.findings    || null,
      },
    },
    securityFindings: {
      highSeverityCount: 0,                          // no numeric field in JSON; scoring via expired cert + incidents
      lastAuditDate:     sec.completedDate || null,
      openItems:         [],
    },
    incidents:       entry.knownIncidents || [],     // JSON uses knownIncidents
    financialHealth: (entry.financialHealth || {}).rating || null,  // agent compares === 'WATCH'
    priorContracts:  (entry.priorContracts || []).map(c =>
      typeof c === 'string' ? { contractId: c, status: 'CLOSED' } : c
    ),
    riskNotes: entry.notes ? [entry.notes] : [],
    riskSummary: buildRiskSummary(entry, certExpired),
  };
}

function buildRiskSummary(entry, certExpired) {
  const issues = [];
  const tier   = entry.riskRating;
  if (tier === 'HIGH')   issues.push('HIGH risk tier vendor');
  if (tier === 'MEDIUM') issues.push('MEDIUM risk tier vendor');
  if (certExpired)       issues.push('SOC 2 Type II certification EXPIRED');
  const breaches = (entry.knownIncidents || []).filter(i => i.type === 'DATA_BREACH');
  if (breaches.length > 0) issues.push(`${breaches.length} prior data breach incident(s)`);
  if ((entry.financialHealth || {}).rating === 'WATCH') issues.push('Financial health: WATCH status');

  return issues.length === 0
    ? 'No significant risk factors identified.'
    : issues.join('; ') + '.';
}

module.exports = { getVendorRiskProfile };
