// Cloudflare Worker: NSE + Yahoo proxy (deployed from GitHub)
const API = "https://www.nseindia.com/api/equity-stockIndices?index=SECURITIES%20IN%20F%26O";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const BASE = { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" };
const REF = "https://www.nseindia.com/market-data/live-equity-market";
let cookie = "", cookieAt = 0;

async function warm() {                       // visit two normal pages first so NSE hands out session cookies
  const jar = {}, str = () => Object.entries(jar).map(([k, v]) => k + "=" + v).join("; ");
  for (const u of ["https://www.nseindia.com/", REF]) {
    const r = await fetch(u, { headers: { ...BASE, Accept: "text/html,application/xhtml+xml", Cookie: str() } });
    for (const c of r.headers.getSetCookie()) { const kv = c.split(";")[0], i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
  }
  cookie = str(); cookieAt = Date.now();
}
const call = () => fetch(API, { headers: { ...BASE, Accept: "application/json, text/plain, */*", Referer: REF, Cookie: cookie, "X-Requested-With": "XMLHttpRequest" } });
const isJson = (r, t) => r.ok && t.trim()[0] === "{";

export default {
  async fetch(req) {
    const h = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
    const u = new URL(req.url);
    try {
      if (u.pathname === "/yahoo") {                       // Yahoo 5-min history for the Backtest tab
        const s = u.searchParams.get("s") || "";
        if (!/^[A-Z0-9&.\-]{1,20}$/.test(s)) return new Response("bad symbol", { status: 400, headers: h });
        const y = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=5m&range=60d`,
          { headers: { "User-Agent": UA }, cf: { cacheTtl: 1800, cacheEverything: true } });
        return new Response(y.body, { status: y.status, headers: h });
      }
      if (!cookie || Date.now() - cookieAt > 240000) await warm();
      let r = await call(), t = await r.text();
      if (!isJson(r, t)) { await warm(); r = await call(); t = await r.text(); }
      if (!isJson(r, t)) {
        const title = ((t.match(/<title>\s*([^<]*)/i) || [])[1] || "").trim();
        return new Response(JSON.stringify({ error: "NSE returned HTTP " + r.status, title, body: t.replace(/\s+/g, " ").slice(0, 120) }), { status: 502, headers: h });
      }
      return new Response(t, { status: 200, headers: h });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e) }), { status: 502, headers: h });
    }
  }
};
