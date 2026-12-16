// Cloudflare Worker: NSE F&O snapshot + Yahoo 5-min proxy. Uses the same NSE endpoint as the working Intraday-analysis worker.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const CORS = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
const MW = "/api/NextApi/apiClient/marketWatchApi?functionName=getIndicesData&symbol=";
const REF = "https://www.nseindia.com/market-data/live-equity-market";
const SYMKEYS = ["symbol", "cmSymbol", "symbolName", "identifier"];
let cookie = "", cookieAt = 0;

const jarStr = (j) => Object.entries(j).map(([k, v]) => k + "=" + v).join("; ");
const num = (v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(/,/g, "")); return isFinite(n) ? n : null; };
const pick = (r, keys) => { for (const k of keys) if (r[k] != null && r[k] !== "") return r[k]; return null; };
function findRows(j) {
  if (Array.isArray(j)) return j;
  if (!j || typeof j !== "object") return [];
  for (const k of ["data", "dataList", "rows", "stocks"]) {
    const v = j[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === "object") { const r = findRows(v); if (r.length) return r; }
  }
  return [];
}
async function warm() {
  const jar = {};
  for (const u of ["https://www.nseindia.com/", REF]) {
    try {
      const r = await fetch(u, { headers: { "User-Agent": UA, "Accept": "text/html,*/*", "Accept-Language": "en-US,en;q=0.9", "Cookie": jarStr(jar) } });
      (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach((c) => {
        const kv = c.split(";")[0], i = kv.indexOf("="); if (i > 0) jar[kv.slice(0, i)] = kv.slice(i + 1);
      });
    } catch (e) {}
  }
  cookie = jarStr(jar); cookieAt = Date.now();
}
const call = () => fetch("https://www.nseindia.com" + MW + encodeURIComponent("SECURITIES IN F&O"), {
  headers: { "User-Agent": UA, "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9", "Referer": REF, "Cookie": cookie,
    "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin" } });

async function snapshot(debug) {
  let last = "";
  for (let a = 0; a < 2; a++) {
    if (!cookie || a > 0 || Date.now() - cookieAt > 240000) await warm();
    const r = await call(), t = await r.text();
    last = "NSE HTTP " + r.status + " " + t.replace(/\s+/g, " ").slice(0, 100);
    if (r.ok) {
      try {
        const rows = findRows(JSON.parse(t));
        if (debug) return { status: r.status, count: rows.length, sample: rows.slice(0, 2) };
        const data = rows.filter((x) => x.priority !== 1).map((x) => {
          const symbol = pick(x, SYMKEYS), lastPrice = num(pick(x, ["lastPrice", "ltp", "lastTradedPrice", "last", "price"]));
          let pc = num(pick(x, ["previousClose", "prevClose", "pClose", "previousClosePrice", "prevClosePrice"]));
          let pch = num(pick(x, ["pChange", "pchange", "perChange", "percentChange"]));
          if (pch == null && pc && lastPrice) pch = (lastPrice / pc - 1) * 100;
          return { symbol, lastPrice, open: num(pick(x, ["open", "openPrice", "dayOpen"])), pChange: pch, previousClose: pc,
            dayHigh: num(pick(x, ["dayHigh", "highPrice", "high"])), dayLow: num(pick(x, ["dayLow", "lowPrice", "low"])),
            totalTradedVolume: num(pick(x, ["totalTradedVolume", "tradedQuantity", "volume", "totalTradedQty", "tradedVolume"])) || 0 };
        }).filter((x) => x.symbol && x.lastPrice > 0 && x.pChange != null && !/^NIFTY|^SECURITIES|^INDIA VIX/.test(x.symbol));
        if (data.length) return { data };
      } catch (e) { last += " (not JSON)"; }
    }
  }
  throw new Error(last);
}

export default {
  async fetch(req) {
    if (req.method === "OPTIONS") return new Response(null, { headers: { ...CORS, "Access-Control-Allow-Methods": "GET" } });
    const u = new URL(req.url);
    try {
      if (u.pathname === "/yahoo") {                       // Yahoo 5-min history for the Backtest tab
        const s = u.searchParams.get("s") || "";
        if (!/^[A-Z0-9&.\-]{1,20}$/.test(s)) return new Response("bad symbol", { status: 400, headers: CORS });
        const y = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=5m&range=60d`,
          { headers: { "User-Agent": UA, "Accept": "application/json" }, cf: { cacheTtl: 1800, cacheEverything: true } });
        return new Response(y.body, { status: y.status, headers: CORS });
      }
      return new Response(JSON.stringify(await snapshot(u.searchParams.get("debug"))), { headers: CORS });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: CORS });
    }
  }
};
