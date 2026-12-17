// Regime matrix. Every input is a number for the same window, USD where it is money.
export const DEFAULT_THRESHOLDS = {
  blockUsd: 250_000, retailUsd: 150_000, oiPct: 0.05, oiFastPct: 0.25,
  basisPct: 0.08, fundingPct: 0.01, spikePct: 0.4
};

export const REGIMES = {
  whale_longs: 'Whales adding leveraged longs',
  retail_fomo: 'Retail FOMO leverage',
  basis_arb: 'Cash-and-carry basis trade',
  short_squeeze: 'Short squeeze, forced covering',
  neutral: 'No clear side'
};

export function classify({ blockCvd = 0, retailCvd = 0, oiPct = 0, spotCvd = 0, basisPct = 0, fundingPct = 0, pricePct = 0 }, t = DEFAULT_THRESHOLDS) {
  const why = [];
  const sign = v => (v >= 0 ? 'up ' : 'down ') + Math.round(Math.abs(v) / 1000) + 'k';

  if (blockCvd > t.blockUsd && retailCvd > 0 && oiPct < -t.oiPct && pricePct > t.spikePct) {
    why.push('block buying ' + sign(blockCvd), 'open interest falling', 'price spiking ' + pricePct.toFixed(1) + '%');
    return { regime: 'short_squeeze', label: REGIMES.short_squeeze, confidence: 0.75, why };
  }
  if (blockCvd > t.blockUsd && retailCvd <= 0 && oiPct > t.oiPct) {
    why.push('block buying ' + sign(blockCvd), 'retail not following', 'open interest rising ' + (oiPct * 100).toFixed(1) + '%');
    if (spotCvd > 0) why.push('spot buying too');
    return { regime: 'whale_longs', label: REGIMES.whale_longs, confidence: spotCvd > 0 ? 0.8 : 0.6, why };
  }
  if (blockCvd <= 0 && retailCvd > t.retailUsd && oiPct > t.oiFastPct) {
    why.push('retail buying ' + sign(retailCvd), 'block not buying', 'open interest jumping ' + (oiPct * 100).toFixed(1) + '%');
    if (fundingPct > t.fundingPct) why.push('funding spiking ' + (fundingPct * 100).toFixed(2) + '%');
    return { regime: 'retail_fomo', label: REGIMES.retail_fomo, confidence: fundingPct > t.fundingPct ? 0.8 : 0.6, why };
  }
  if (blockCvd < -t.blockUsd && oiPct > 0 && basisPct > t.basisPct) {
    why.push('block selling perps ' + sign(blockCvd), 'open interest rising', 'basis ' + (basisPct * 100).toFixed(2) + '%');
    return { regime: 'basis_arb', label: REGIMES.basis_arb, confidence: 0.7, why };
  }
  why.push('block ' + sign(blockCvd), 'retail ' + sign(retailCvd), 'open interest ' + (oiPct * 100).toFixed(1) + '%');
  return { regime: 'neutral', label: REGIMES.neutral, confidence: 0.2, why };
}
