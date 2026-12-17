// CFTC Traders in Financial Futures, weekly, free, no key. CME Bitcoin is 133741.
// Asset managers long + leveraged funds short = the cash-and-carry footprint.
const API = 'https://publicreporting.cftc.gov/resource/gpe5-46if.json';
export const CME_BTC = '133741';

export async function weekly({ weeks = 8, fetchImpl = fetch } = {}) {
  const url = `${API}?$where=cftc_contract_market_code='${CME_BTC}'&$order=report_date_as_yyyy_mm_dd DESC&$limit=${weeks}`;
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('cftc ' + r.status);
  return parse(await r.json());
}

export function parse(rows) {
  return (rows || []).map(r => ({
    date: String(r.report_date_as_yyyy_mm_dd || '').slice(0, 10),
    openInterest: Number(r.open_interest_all) || 0,
    assetMgrLong: Number(r.asset_mgr_positions_long) || 0,
    assetMgrShort: Number(r.asset_mgr_positions_short) || 0,
    levLong: Number(r.lev_money_positions_long) || 0,
    levShort: Number(r.lev_money_positions_short) || 0,
    dealerLong: Number(r.dealer_positions_long_all) || 0,
    dealerShort: Number(r.dealer_positions_short_all) || 0
  }));
}

export function summarise(rows) {
  if (!rows || !rows.length) return null;
  const now = rows[0], prev = rows[1] || now;
  const d = (a, b) => a - b;
  const assetMgrNet = now.assetMgrLong - now.assetMgrShort;
  const levNet = now.levLong - now.levShort;
  const carry = now.assetMgrLong > now.assetMgrShort && now.levShort > now.levLong;
  let read = 'mixed positioning';
  if (carry && d(now.assetMgrLong, prev.assetMgrLong) > 0 && d(now.levShort, prev.levShort) > 0) read = 'carry being added';
  else if (assetMgrNet > 0 && levNet > 0) read = 'both adding length';
  else if (assetMgrNet < 0 && levNet < 0) read = 'both cutting';
  return {
    date: now.date,
    assetMgrNet, levNet, carry, read,
    assetMgrLongChg: d(now.assetMgrLong, prev.assetMgrLong),
    levShortChg: d(now.levShort, prev.levShort),
    openInterest: now.openInterest
  };
}
