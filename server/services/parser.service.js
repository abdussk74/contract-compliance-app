function parseAndValidate(rawJson) {
  let parsed;

  try {
    parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  } catch {
    throw new Error('AI returned invalid JSON that could not be parsed');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('AI response is not a JSON object');
  }

  // Normalise types
  parsed.riskScore        = Math.min(10, Math.max(1, parseInt(parsed.riskScore, 10) || 5));
  parsed.confidence       = Math.min(100, Math.max(0, parseInt(parsed.confidence, 10) || 50));
  parsed.paymentTermsDays = parseInt(parsed.paymentTermsDays, 10) || null;
  if (!Array.isArray(parsed.violations)) parsed.violations = [];

  // ── Apply decision rules deterministically ────────────────────────────────
  const rejectionReasons = [];

  // Rule 1: Liability cap is a fixed GBP amount ≤ 10,000
  const fixedCap = parsed.liabilityCapFixedGBP;
  if (fixedCap !== null && fixedCap !== undefined && !isNaN(Number(fixedCap)) && Number(fixedCap) <= 10000) {
    rejectionReasons.push(`Supplier liability cap is USD ${Number(fixedCap).toLocaleString()} — critically below acceptable threshold`);
  }

  // Rule 2: Buyer has no right to terminate while supplier can
  if (parsed.buyerHasTerminationRight === false && parsed.supplierHasTerminationRight === true) {
    rejectionReasons.push('Buyer cannot terminate the contract; supplier retains unilateral termination right');
  }

  // Rule 3: Price increases uncapped or above 20%
  const priceCap = parsed.priceIncreasePctCap;
  if (priceCap !== null && priceCap !== undefined && !isNaN(Number(priceCap)) && Number(priceCap) >= 20) {
    rejectionReasons.push(`Price increases are ${priceCap >= 9999 ? 'unlimited and uncapped' : `capped at ${priceCap}% annually — exceeds 20% threshold`}`);
  }

  // Rule 4: Buyer data sold to third parties
  if (parsed.buyerDataSoldToThirdParties === true) {
    rejectionReasons.push('Buyer call records and traffic data may be sold to third parties including competitors');
  }

  // Rule 5: Buyer indemnifies supplier's own negligence
  if (parsed.buyerIndemnifiesSupplierNeg === true) {
    rejectionReasons.push('Buyer is required to indemnify supplier for supplier\'s own negligence or misconduct');
  }

  // Rule 6: Auto-renewal notice period exceeds 150 days
  const arDays = parsed.autoRenewalNoticeDays;
  if (parsed.autoRenewal === true && arDays !== null && arDays !== undefined && Number(arDays) > 150) {
    rejectionReasons.push(`Auto-renewal notice period is ${arDays} days — exceeds 150-day threshold`);
  }

  // ── Apply decision ────────────────────────────────────────────────────────
  if (rejectionReasons.length > 0) {
    parsed.decision  = 'REJECTED';
    // Merge detected reasons into violations, avoiding duplicates
    for (const r of rejectionReasons) {
      if (!parsed.violations.includes(r)) parsed.violations.push(r);
    }
  } else if (parsed.riskScore <= 4) {
    parsed.decision = 'APPROVED';
  } else {
    parsed.decision = 'REVIEW';
  }

  return parsed;
}

module.exports = { parseAndValidate };
