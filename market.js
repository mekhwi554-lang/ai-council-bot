// BTC options market snapshot from public Deribit + OKX endpoints (no API keys).
// Pure helpers are exported for tests; fetchMarket() does the network calls.

const MON = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

// Deribit "BTC-25DEC26-60000-C" -> { exp: '261225', strike: 60000, type: 'C', oi }
export function parseDeribit(result) {
  return result.map(r => {
    const [, e, k, t] = r.instrument_name.split('-');
    const m = e.match(/^(\d{1,2})([A-Z]{3})(\d{2})$/);
    return { exp: m[3] + MON[m[2]] + m[1].padStart(2, '0'), strike: +k, type: t, oi: +r.open_interest || 0 };
  });
}

// OKX "BTC-USD-261225-60000-C", oiCcy is in BTC
export function parseOkx(data) {
  return data.map(r => {
    const [, , exp, k, t] = r.instId.split('-');
    return { exp, strike: +k, type: t, oi: +r.oiCcy || 0 };
  });
}

// Strike where option buyers in total get paid the least at expiry.
export function maxPain(rows) {
  const strikes = [...new Set(rows.map(r => r.strike))];
  const pain = s => rows.reduce((a, r) => a + r.oi * (r.type === 'C' ? Math.max(0, s - r.strike) : Math.max(0, r.strike - s)), 0);
  return strikes.reduce((best, s) => (pain(s) < pain(best) ? s : best), strikes[0]);
}

const top = (rows, type, n) => {
  const by = {};
  for (const r of rows) if (r.type === type) by[r.strike] = (by[r.strike] || 0) + r.oi;
  return Object.entries(by).map(([k, oi]) => ({ strike: +k, oi })).sort((a, b) => b.oi - a.oi).slice(0, n);
};

// today: 'YYMMDD' string; expiries before it are ignored.
export function summarize(rows, spot, today) {
  rows = rows.filter(r => r.oi > 0 && r.exp >= today);
  const sum = t => rows.filter(r => r.type === t).reduce((a, r) => a + r.oi, 0);
  const byExp = {};
  for (const r of rows) (byExp[r.exp] ||= []).push(r);
  const exps = Object.entries(byExp).map(([exp, rs]) => ({ exp, oi: rs.reduce((a, r) => a + r.oi, 0), maxPain: maxPain(rs) }))
    .sort((a, b) => a.exp.localeCompare(b.exp));
  const total = exps.reduce((a, e) => a + e.oi, 0);
  const nextBig = exps.find(e => e.oi >= total * 0.05); // skip tiny daily expiries
  const largest = exps.reduce((a, e) => (e.oi > a.oi ? e : a), exps[0]);
  return {
    spot, totalOi: total, putCall: sum('P') / sum('C'),
    calls: top(rows, 'C', 5), puts: top(rows, 'P', 5),
    expiries: [...new Set([nextBig, largest])].filter(Boolean),
  };
}

const k = n => `$${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k`;
const pct = (s, spot) => `${s >= spot ? '+' : ''}${((s / spot - 1) * 100).toFixed(1)}%`;
const fmtExp = e => `20${e.slice(0, 2)}-${e.slice(2, 4)}-${e.slice(4)}`;

export function formatSnapshot(s) {
  const wall = w => `${k(w.strike)} ${Math.round(w.oi).toLocaleString('en-US')} BTC (${pct(w.strike, s.spot)})`;
  return [
    `BTC index $${Math.round(s.spot).toLocaleString('en-US')} | options OI ${Math.round(s.totalOi).toLocaleString('en-US')} BTC (Deribit+OKX) | put/call ${s.putCall.toFixed(2)}`,
    `Call walls: ${s.calls.map(wall).join(', ')}`,
    `Put walls: ${s.puts.map(wall).join(', ')}`,
    ...s.expiries.map(e => `Expiry ${fmtExp(e.exp)}: OI ${Math.round(e.oi).toLocaleString('en-US')} BTC, max pain ${k(e.maxPain)} (${pct(e.maxPain, s.spot)})`),
  ].join('\n');
}

export async function fetchMarket(fetchFn = fetch, now = new Date()) {
  const get = async u => { const r = await fetchFn(u); if (!r.ok) throw new Error(`${new URL(u).host} ${r.status}`); return r.json(); };
  const [d, o, idx] = await Promise.all([
    get('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option'),
    get('https://www.okx.com/api/v5/public/open-interest?instType=OPTION&instFamily=BTC-USD'),
    get('https://www.deribit.com/api/v2/public/get_index_price?index_name=btc_usd'),
  ]);
  const today = now.toISOString().slice(2, 10).replace(/-/g, '');
  return summarize([...parseDeribit(d.result), ...parseOkx(o.data)], idx.result.index_price, today);
}
