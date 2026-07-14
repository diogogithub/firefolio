/* Firefolio v3.1 final — a calm, browser-first portfolio control room.
 *
 * Architecture (build-free, single file, copy to any PHP host):
 *   1. Constants + classification data
 *   2. Pure utilities (formatting, dates, maths)
 *   3. Pure engine (portfolio, timeline, allocation, behaviour, recommendations,
 *      cash reconciliation, FIRE export) — no DOM / IndexedDB, so it is unit-testable in Node.
 *   4. Browser IO (IndexedDB, settings, PHP finance API)
 *   5. Parsers (XTB xlsx/zip + closed positions, IBKR csv)
 *   6. Charts + UI rendering
 *   7. Bootstrap (guarded so the file can be required in Node)
 *
 * Data stays in the browser (IndexedDB). The PHP API only ever receives public
 * market symbols / FX pairs, never portfolio rows or personal data.
 */
(function (global) {
  "use strict";

  // ===========================================================================
  // 1. CONSTANTS + CLASSIFICATION
  // ===========================================================================
  const DB_NAME = "firefolio-static";
  const DB_VERSION = 2; // unchanged: existing browser data is preserved.
  const STORES = ["transactions", "prices", "aliases", "settings", "fx_rates"];

  const DEFAULT_SETTINGS = {
    base_currency: "EUR",
    annual_spending: "12000",
    safe_withdrawal_rate: "0.04",
    monthly_contribution: "500",
    expected_real_return: "0.05",
    show_closed_positions: "false",
    finance_api_url: "./api/finance.php",
  };

  // XTB comment grammar. "OPEN BUY 68/69.0339 @ 7.9500" -> qty 68 @ 7.95.
  const BUY_RE = /OPEN\s+BUY\s+([-+]?\d+(?:[.,]\d+)?)(?:\/[-+]?\d+(?:[.,]\d+)?)?\s+@\s+([-+]?\d+(?:[.,]\d+)?)/i;
  const SELL_RE = /CLOSE\s+BUY\s+([-+]?\d+(?:[.,]\d+)?)(?:\/[-+]?\d+(?:[.,]\d+)?)?\s+@\s+([-+]?\d+(?:[.,]\d+)?)/i;

  // Explicit core ETFs. Core is *never* inferred fuzzily from "MSCI World" in a name.
  const CORE_ETF_TICKERS = new Set(["VWCE.DE", "FWIA.DE", "AVWS.DE", "V80A.DE"]);

  // Curated alias library (price symbol + asset class) for the user's known universe.
  const DEFAULT_ALIAS_LIBRARY = {
    "VWCE.DE": { price_symbol: "VWCE.DE", asset_class: "Core global equity ETF" },
    "FWIA.DE": { price_symbol: "FWIA.DE", asset_class: "Core global equity ETF" },
    "V80A.DE": { price_symbol: "V80A.DE", asset_class: "Core multi-asset ETF" },
    "AVWS.DE": { price_symbol: "AVWS.DE", asset_class: "Factor equity ETF — small cap value" },
    "XDWH.DE": { price_symbol: "XDWH.DE", asset_class: "Sector ETF — healthcare" },
    "EGLN.UK": { price_symbol: "EGLN.L", asset_class: "Commodity ETC — gold" },
    "XAIX.DE": { price_symbol: "XAIX.DE", asset_class: "Theme ETF — AI and big data" },
    "QDVF.DE": { price_symbol: "QDVF.DE", asset_class: "Sector ETF — energy" },
    "2B76.DE": { price_symbol: "2B76.DE", asset_class: "Theme ETF — automation and robotics" },
    "CBRS.DE": { price_symbol: "CBRS.DE", asset_class: "Theme ETF — cybersecurity" },
    "VVSM.DE": { price_symbol: "VVSM.DE", asset_class: "Sector ETF — semiconductors" },
    "NESN.CH": { price_symbol: "NESN.SW", asset_class: "Stock — consumer staples" },
    "DFNC.DE": { price_symbol: "DFNC.DE", asset_class: "Theme ETF — Europe defence" },
    "NUKL.DE": { price_symbol: "NUKL.DE", asset_class: "Theme ETF — uranium and nuclear" },
    "SXAPEX.DE": { price_symbol: "SXAPEX.DE", asset_class: "Sector ETF — European autos" },
    "SHELL.NL": { price_symbol: "SHELL.AS", asset_class: "Stock — energy" },
    "XMBR.DE": { price_symbol: "XMBR.DE", asset_class: "Country ETF — Brazil" },
    "TTE.FR": { price_symbol: "TTE.PA", asset_class: "Stock — energy" },
    "QUTM.DE": { price_symbol: "QUTM.DE", asset_class: "Theme ETF — quantum computing" },
    "LQQ.FR": { price_symbol: "LQQ.PA", asset_class: "Leveraged ETF — Nasdaq 100 2x" },
    "FLPE.DE": { price_symbol: "FLPE.DE", asset_class: "Theme ETF — listed private equity" },
    "AAPL.US": { price_symbol: "AAPL", asset_class: "Stock — technology" },
    "NVDA.US": { price_symbol: "NVDA", asset_class: "Stock — semiconductors" },
    "CBUH.DE": { price_symbol: "CBUH.DE", asset_class: "Factor equity ETF — momentum ESG" },
    "XAD6.DE": { price_symbol: "XAD6.DE", asset_class: "Commodity ETC — silver" },
    "IS3R.DE": { price_symbol: "IS3R.DE", asset_class: "Factor equity ETF — momentum" },
    "2PP.DE": { price_symbol: "2PP.DE", asset_class: "Stock — fintech" },
    "KKR.US": { price_symbol: "KKR", asset_class: "Stock — financials / alternatives" },
    "PLTR.US": { price_symbol: "PLTR", asset_class: "Stock — software / data" },
    "SOFI.US": { price_symbol: "SOFI", asset_class: "Stock — fintech" },
    "FCX.US": { price_symbol: "FCX", asset_class: "Stock — materials / copper" },
    "JOBY.US": { price_symbol: "JOBY", asset_class: "Stock — eVTOL / aerospace" },
    "ACHR.US": { price_symbol: "ACHR", asset_class: "Stock — eVTOL / aerospace" },
    "DFND.FR": { price_symbol: "DFND.PA", asset_class: "Theme ETF — global defence" },
    "IS3Q.DE": { price_symbol: "IS3Q.DE", asset_class: "Factor equity ETF — quality" },
    "HOND.US": { price_symbol: "IMSR", asset_class: "Stock — nuclear energy" },
    "ETN.US": { price_symbol: "ETN", asset_class: "Stock — industrials / electrification" },
    "URNU.DE": { price_symbol: "URNU.DE", asset_class: "Theme ETF — uranium" },
    "PHIA.NL": { price_symbol: "PHIA.AS", asset_class: "Stock — healthcare technology" },
    "JMT.PT": { price_symbol: "JMT.LS", asset_class: "Stock — consumer staples / retail" },
    "SU.FR": { price_symbol: "SU.PA", asset_class: "Stock — industrials / automation" },
    "SAP.DE": { price_symbol: "SAP.DE", asset_class: "Stock — software" },
    "SNDK.US": { price_symbol: "SNDK", asset_class: "Stock — semiconductors / storage" },
    "OD7F.DE": { price_symbol: "OD7F.MU", asset_class: "Commodity ETC — WTI crude oil" },
    "KO.US": { price_symbol: "KO", asset_class: "Stock — consumer staples" },
    "MU.US": { price_symbol: "MU", asset_class: "Stock — semiconductors / memory" },
    "ERNA.UK": { price_symbol: "ERNA.L", asset_class: "Bond / cash-like ETF — ultrashort USD" },
    "STX.US": { price_symbol: "STX", asset_class: "Stock — semiconductors / storage" },
    "PG.US": { price_symbol: "PG", asset_class: "Stock — consumer staples" },
    "KTOS.US": { price_symbol: "KTOS", asset_class: "Stock — defence / aerospace" },
    "MPC.US": { price_symbol: "MPC", asset_class: "Stock — energy" },
    "TM.US": { price_symbol: "TM", asset_class: "Stock — automobiles" },
    "RKLB.US": { price_symbol: "RKLB", asset_class: "Stock — space / aerospace" },
    "LENZ.US": { price_symbol: "LENZ", asset_class: "Stock — biotechnology" },
    "FIG.US": { price_symbol: "FIG", asset_class: "Stock — software / design" },
    "ISLN.UK": { price_symbol: "ISLN.L", asset_class: "Commodity ETC — silver" },
    "PYPL.US": { price_symbol: "PYPL", asset_class: "Stock — fintech" },
    "WDC.US": { price_symbol: "WDC", asset_class: "Stock — semiconductors / storage" },
    "WISE.UK": { price_symbol: "WISE.L", asset_class: "Stock — fintech" },
    "GALP.PT": { price_symbol: "GALP.LS", asset_class: "Stock — energy" },
  };

  // Opinionated core/satellite starter weights (decimal). Tactical/legacy stay at 0%.
  const STARTER_TARGET_WEIGHTS = {
    "VWCE.DE": 0.53, "FWIA.DE": 0.12, "AVWS.DE": 0.10, "ERNA.UK": 0.00, "EGLN.UK": 0.05,
    "ISLN.UK": 0.015, "XDWH.DE": 0.02, "VVSM.DE": 0.02, "XAIX.DE": 0.02, "CBRS.DE": 0.02,
    "DFNC.DE": 0.015, "NUKL.DE": 0.015, "QDVF.DE": 0.01, "2B76.DE": 0.01, "QUTM.DE": 0.01,
    "LQQ.FR": 0.01, "XMBR.DE": 0.01, "NESN.CH": 0.005, "SHELL.NL": 0.005, "TTE.FR": 0.005,
    "PG.US": 0.005, "KO.US": 0.005,
  };

  const ROLE_LABELS = { core: "Core", satellite: "Satellite", speculative: "Speculative", cashlike: "Cash-like", legacy: "Legacy / no target", unclassified: "Unclassified" };

  // XTB -> Yahoo exchange suffix mapping (kept in sync with api/finance.php).
  const YAHOO_SUFFIX = [[".US", ""], [".UK", ".L"], [".GB", ".L"], [".FR", ".PA"], [".NL", ".AS"], [".CH", ".SW"], [".ES", ".MC"], [".PT", ".LS"], [".IT", ".MI"], [".BE", ".BR"], [".AT", ".VI"], [".DE", ".DE"], [".DK", ".CO"], [".SE", ".ST"], [".NO", ".OL"], [".FI", ".HE"], [".PL", ".WA"], [".IE", ".IR"]];
  const YAHOO_EXACT = { "HOND.US": "IMSR", "OD7F.DE": "OD7F.MU" };

  // ===========================================================================
  // 2. PURE UTILITIES
  // ===========================================================================
  function num(v, d = 0) {
    if (v == null || v === "") return d;
    if (typeof v === "number") return Number.isFinite(v) ? v : d;
    let t = String(v).trim().replace(/\u00a0/g, "");
    if (!t) return d;
    if (t.includes(",") && !t.includes(".")) t = t.replace(",", ".");
    t = t.replace(/[^0-9+\-.eE]/g, "");
    const n = Number(t);
    return Number.isFinite(n) ? n : d;
  }
  function round2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function todayISO() { return new Date().toISOString().slice(0, 10); }
  function dateKey(v) { return String(v == null ? "" : v).slice(0, 10); }
  function parseDateUTC(s) { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1)); }
  function daysBetween(a, b) { return Math.round((parseDateUTC(b) - parseDateUTC(a)) / 86400000); }
  function shiftDate(date, { days = 0, months = 0 } = {}) { const d = parseDateUTC(date); if (months) d.setUTCMonth(d.getUTCMonth() + months); if (days) d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
  function* eachDay(start, end) { let cur = parseDateUTC(start); const last = parseDateUTC(end); while (cur <= last) { yield cur.toISOString().slice(0, 10); cur.setUTCDate(cur.getUTCDate() + 1); } }
  function monthLabel(key) { const [y, m] = String(key).split("-"); const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]; return `${names[(Number(m) || 1) - 1]} ${y}`; }
  function shortDateLabel(v) { const s = dateKey(v); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const d = parseDateUTC(s); return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "2-digit" }); } if (/^\d{4}-\d{2}$/.test(String(v))) return monthLabel(v); return String(v || ""); }

  function fmtMoney(v, cur) { const n = Number(v || 0); return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? " " + cur : ""}`; }
  function fmtMoney0(v, cur) { const n = Number(v || 0); return `${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}${cur ? " " + cur : ""}`; }
  function fmtNumber(v) { return Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 6 }); }
  function fmtPct(v, digits = 1) { if (v == null || !Number.isFinite(Number(v))) return "—"; return `${(Number(v) * 100).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`; }
  function fmtSignedPct(v) { if (v == null || !Number.isFinite(Number(v))) return "—"; return `${v >= 0 ? "+" : ""}${fmtPct(v)}`; }
  function fmtSignedMoney(v, cur) { const n = Number(v || 0); return `${n >= 0 ? "+" : ""}${fmtMoney(n, cur)}`; }
  function compactNumber(v) { const n = Number(v) || 0; const a = Math.abs(n); if (a >= 1e9) return (n / 1e9).toFixed(1) + "B"; if (a >= 1e6) return (n / 1e6).toFixed(1) + "M"; if (a >= 1e3) return (n / 1e3).toFixed(1) + "k"; if (a >= 1 || a === 0) return n.toFixed(0); return n.toFixed(2); }

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])); }

  function inferYahooSymbol(ticker) {
    const s = String(ticker || "").trim().toUpperCase();
    if (!s) return "";
    if (YAHOO_EXACT[s]) return YAHOO_EXACT[s];
    if (DEFAULT_ALIAS_LIBRARY[s] && DEFAULT_ALIAS_LIBRARY[s].price_symbol) return DEFAULT_ALIAS_LIBRARY[s].price_symbol;
    for (const [from, to] of YAHOO_SUFFIX) if (s.endsWith(from)) return s.slice(0, -from.length).replace(/\./g, "-") + to;
    return s;
  }
  function normaliseCurrency(c) { const r = String(c || "").trim(); if (!r) return ""; if (r === "GBp" || r.toUpperCase() === "GBX") return "GBP"; return r.toUpperCase(); }

  function normalizeTargetWeight(value) {
    const raw = String(value == null ? "" : value).trim().replace("%", "");
    if (!raw) return null;
    let x = num(raw, NaN);
    if (!Number.isFinite(x)) return null;
    if (x > 1.5) x = x / 100; // accept "48" as 48%
    return clamp(x, 0, 1);
  }

  // ---- classification helpers ----
  function normalizeRole(role) {
    const r = String(role || "").toLowerCase().trim();
    if (["core", "satellite", "speculative", "cashlike", "legacy"].includes(r)) return r;
    if (r === "cash-like" || r === "cash_like" || r === "bond") return "cashlike";
    return "";
  }
  function inferRole(ticker, assetClass) {
    const t = String(ticker || "").toUpperCase();
    const ac = String(assetClass || "").toLowerCase();
    if (CORE_ETF_TICKERS.has(t)) return "core";
    if (/bond|cash|ultrashort|money market/.test(ac)) return "cashlike";
    if (/leveraged|quantum|evt?ol|biotech|space|nuclear energy/.test(ac)) return "speculative";
    if (/theme|sector|country|commodity|stock|factor|listed private equity|uranium|defence|cyber|semiconductor|gold|silver|momentum|quality/.test(ac)) return "satellite";
    return "";
  }
  function inferTheme(ticker, assetClass) {
    const ac = String(assetClass || "").toLowerCase();
    const t = String(ticker || "").toUpperCase();
    if (CORE_ETF_TICKERS.has(t) || /global equity|all-world|all world/.test(ac)) return "Global equity";
    if (/small cap value/.test(ac)) return "Small cap value";
    if (/cash|bond|ultrashort/.test(ac)) return "Cash-like bonds";
    if (/gold/.test(ac)) return "Gold";
    if (/silver/.test(ac)) return "Silver";
    if (/semiconductor|memory|storage/.test(ac)) return "Semiconductors";
    if (/energy|crude|wti|oil/.test(ac)) return "Energy";
    if (/defence|defense|aerospace|space|evt?ol/.test(ac)) return "Aerospace & defence";
    if (/cyber/.test(ac)) return "Cybersecurity";
    if (/health|biotech/.test(ac)) return "Healthcare";
    if (/fintech|financial|alternatives|private equity/.test(ac)) return "Financials / alternatives";
    if (/automation|robot/.test(ac)) return "Automation";
    if (/uranium|nuclear/.test(ac)) return "Uranium / nuclear";
    if (/brazil/.test(ac)) return "Brazil";
    if (/software|data|design/.test(ac)) return "Software";
    if (/consumer staples/.test(ac)) return "Consumer staples";
    if (/automobile|autos/.test(ac)) return "Automobiles";
    return "Other";
  }
  function inferRegion(ticker, assetClass) {
    const t = String(ticker || "").toUpperCase();
    const ac = String(assetClass || "").toLowerCase();
    if (/global|all-world|msci world|ftse all/.test(ac)) return "Global";
    if (/brazil/.test(ac)) return "Brazil";
    if (t.endsWith(".US")) return "US";
    if (t.endsWith(".PT")) return "Portugal";
    if (/\.(DE|FR|NL|CH|UK|GB|ES|IT|BE|AT)$/.test(t)) return "Europe / listed Europe";
    return "Unknown";
  }
  function suggestedAliasForTicker(ticker, context = {}) {
    const s = String(ticker || "").trim().toUpperCase();
    if (!s) return null;
    const known = DEFAULT_ALIAS_LIBRARY[s];
    if (known) return { ticker: s, ...known, target_weight: STARTER_TARGET_WEIGHTS[s] ?? null };
    const name = String(context.name || "").toLowerCase();
    let asset_class = String(context.asset_class || "").trim();
    if (!asset_class) {
      if (/all[-\s]?world|ftse all world|msci world|lifestrategy/.test(name)) asset_class = "Core global equity ETF";
      else if (/gold|silver|crude|wti|commodity/.test(name)) asset_class = "Commodity ETC";
      else if (/bond|treasury|ultrashort|money market|cash/.test(name)) asset_class = "Bond / cash-like ETF";
      else if (/cyber|semiconductor|uranium|nuclear|defence|defense|health|robot|quantum|energy|brazil|private equity/.test(name)) asset_class = "Sector/thematic ETF";
      else if (/\.(US|CH|NL|FR|PT|DE)$/.test(s)) asset_class = "Stock / individual equity";
    }
    return { price_symbol: inferYahooSymbol(s), asset_class };
  }
  function normalizeAliasRow(row) {
    const ticker = String(row.ticker || "").trim().toUpperCase();
    const assetClass = String(row.asset_class || "").trim();
    return {
      ticker,
      price_symbol: String(row.price_symbol || "").trim().toUpperCase(),
      price_currency: normaliseCurrency(row.price_currency || ""),
      price_scale: row.price_scale != null && num(row.price_scale) > 0 ? num(row.price_scale) : null,
      asset_class: assetClass,
      role: normalizeRole(row.role) || inferRole(ticker, assetClass),
      theme: String(row.theme || row.sector || "").trim() || inferTheme(ticker, assetClass),
      region: String(row.region || "").trim() || inferRegion(ticker, assetClass),
      target_weight: row.target_weight != null && row.target_weight !== "" ? normalizeTargetWeight(row.target_weight) : null,
      source: row.source || "curated-default-v3",
    };
  }
  function isCoreTicker(t) { return CORE_ETF_TICKERS.has(String(t || "").toUpperCase()); }
  function isCoreRole(role, ticker) { return String(role || "").toLowerCase() === "core" || isCoreTicker(ticker); }

  // ===========================================================================
  // 3. PURE ENGINE
  // ===========================================================================

  // FX lookup builder from stored fx_rates rows (latest snapshot).
  function makeFxLookup(fxRows, base) {
    const map = new Map((fxRows || []).map(r => [`${String(r.from).toUpperCase()}|${String(r.to).toUpperCase()}`, num(r.rate)]));
    return function fxRate(from, to) {
      from = String(from || base).toUpperCase(); to = String(to || base).toUpperCase();
      if (!from || !to) return null; if (from === to) return 1;
      const direct = map.get(`${from}|${to}`); if (direct && direct > 0) return direct;
      const inv = map.get(`${to}|${from}`); if (inv && inv > 0) return 1 / inv;
      return null;
    };
  }

  // Build current portfolio snapshot from transactions + prices + aliases + fx.
  // Pure: takes plain arrays, returns a plain object. Tested in Node.
  function computePortfolio(transactions, priceRows, aliasRowsRaw, fxRows, settings) {
    settings = settings || DEFAULT_SETTINGS;
    const base = String(settings.base_currency || "EUR").toUpperCase();
    const aliasRows = (aliasRowsRaw || []).map(normalizeAliasRow);
    const aliases = new Map(aliasRows.map(r => [r.ticker, r]));
    const prices = new Map((priceRows || []).map(r => [`${r.ticker}|${r.currency}`, r]));
    const priceByTicker = new Map();
    for (const r of priceRows || []) if (!priceByTicker.has(r.ticker)) priceByTicker.set(r.ticker, r);
    const fxRate = makeFxLookup(fxRows, base);
    const missingFx = new Set();

    const txsSorted = (transactions || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const states = new Map(), meta = new Map();
    let realizedReportedBase = 0; const realizedReportedByTicker = new Map();

    for (const r of txsSorted) {
      // Broker-reported realized P/L from XTB Closed Positions (exact, tax-grade).
      if (r.action === "CLOSE_LOT") {
        const rate = fxRate(r.currency, base);
        if (rate != null) {
          const v = num(r.realized_native) * rate;
          realizedReportedBase += v;
          realizedReportedByTicker.set(r.ticker, (realizedReportedByTicker.get(r.ticker) || 0) + v);
        }
        continue;
      }
      if (r.action !== "BUY" && r.action !== "SELL") continue;
      if (!r.ticker) continue;
      const key = [r.broker, r.account || "", r.ticker, r.currency || ""].join("|");
      if (!states.has(key)) states.set(key, { qty: 0, cost: 0, realized: 0 });
      const st = states.get(key);
      const alias = aliases.get(r.ticker) || normalizeAliasRow({ ticker: r.ticker, ...suggestedAliasForTicker(r.ticker, r) });
      meta.set(key, {
        broker: r.broker, account: r.account || "", ticker: r.ticker, name: r.name || "",
        asset_class: alias.asset_class || r.asset_class || "",
        role: alias.role || inferRole(r.ticker, alias.asset_class), theme: alias.theme, region: alias.region,
        price_symbol: alias.price_symbol || "", price_currency: alias.price_currency || "", currency: r.currency || "",
        target_weight: alias.target_weight,
      });
      let qty = Math.abs(num(r.quantity));
      if (!qty && num(r.price) > 0) qty = Math.abs(num(r.gross_amount)) / num(r.price);
      if (r.action === "BUY") {
        const cost = Math.abs(num(r.cash_delta)) || Math.abs(qty * num(r.price));
        st.qty += qty; st.cost += cost;
      } else if (r.action === "SELL" && qty > 0) {
        const avg = st.qty ? st.cost / st.qty : 0;
        const sold = Math.min(qty, Math.max(st.qty, 0));
        const soldCost = sold * avg;
        st.realized += num(r.cash_delta) - soldCost;
        st.qty -= qty; st.cost -= soldCost;
        if (Math.abs(st.qty) < 1e-9) { st.qty = 0; st.cost = 0; }
      }
    }

    const holdings = [];
    for (const [key, st] of states.entries()) {
      if (Math.abs(st.qty) < 1e-8 && Math.abs(st.realized) < 0.005) continue;
      const m = meta.get(key);
      const price = prices.get(`${m.ticker}|${m.currency}`) || priceByTicker.get(m.ticker) || null;
      const lastPrice = price ? num(price.price) : null;
      const priceCur = price ? String(price.currency || m.currency).toUpperCase() : m.currency;
      const rateToHolding = price && priceCur !== m.currency ? fxRate(priceCur, m.currency) : 1;
      const convertedPrice = lastPrice == null ? null : (rateToHolding == null ? null : lastPrice * rateToHolding);
      if (lastPrice != null && convertedPrice == null) missingFx.add(`${priceCur}->${m.currency}`);
      const marketValue = convertedPrice == null ? null : st.qty * convertedPrice;
      const unrealized = marketValue == null ? null : marketValue - st.cost;
      const valueForBase = marketValue == null ? st.cost : marketValue;
      const rateToBase = fxRate(m.currency, base);
      if (rateToBase == null) missingFx.add(`${m.currency}->${base}`);
      const marketValueBase = rateToBase == null ? null : valueForBase * rateToBase;
      holdings.push({
        ...m, quantity: st.qty, cost_basis: st.cost, avg_cost: st.qty ? st.cost / st.qty : 0,
        last_price: convertedPrice, raw_last_price: lastPrice, raw_price_currency: priceCur,
        price_as_of: price ? price.as_of : "", price_source: price ? price.source : "",
        market_value: marketValue, market_value_base: marketValueBase,
        unrealized_pl: unrealized, unrealized_pct: unrealized != null && st.cost ? unrealized / st.cost : null,
        realized_pl: st.realized,
        realized_pl_reported: realizedReportedByTicker.has(m.ticker) ? realizedReportedByTicker.get(m.ticker) : null,
        missing_price: !price && st.qty > 1e-8,
        is_core: isCoreRole(m.role, m.ticker),
      });
    }
    holdings.sort((a, b) => (b.market_value_base || b.market_value || b.cost_basis || 0) - (a.market_value_base || a.market_value || a.cost_basis || 0));

    // Cash ledger by broker/account/currency (sum of all cash deltas; CLOSE_LOT has 0).
    const cashMap = new Map();
    for (const r of transactions || []) {
      if (!r.currency) continue;
      const key = [r.broker, r.account || "", r.currency].join("|");
      cashMap.set(key, (cashMap.get(key) || 0) + num(r.cash_delta));
    }
    const cash = Array.from(cashMap.entries()).map(([key, balance]) => {
      const [broker, account, currency] = key.split("|");
      const rateToBase = fxRate(currency, base);
      if (rateToBase == null) missingFx.add(`${currency}->${base}`);
      return { broker, account, currency, balance, balance_base: rateToBase == null ? null : balance * rateToBase };
    }).filter(r => Math.abs(r.balance) > 0.005).sort((a, b) => `${a.broker}${a.account}${a.currency}`.localeCompare(`${b.broker}${b.account}${b.currency}`));

    const openHoldings = holdings.filter(h => Math.abs(num(h.quantity)) > 1e-8);
    const baseHoldingsValue = openHoldings.reduce((s, h) => s + (h.market_value_base == null ? 0 : num(h.market_value_base)), 0);
    const baseCash = cash.reduce((s, c) => s + (c.balance_base == null ? 0 : num(c.balance_base)), 0);
    const netWorth = baseHoldingsValue + baseCash;

    // Allocation buckets (open holdings only, base currency).
    const byAssetClass = {}, byRole = {}, byCurrency = {}, byTheme = {}, byRegion = {};
    for (const h of openHoldings) {
      const v = h.market_value_base == null ? 0 : num(h.market_value_base);
      byAssetClass[h.asset_class || "Unclassified"] = (byAssetClass[h.asset_class || "Unclassified"] || 0) + v;
      byRole[h.role || "unclassified"] = (byRole[h.role || "unclassified"] || 0) + v;
      byCurrency[h.currency || "Unknown"] = (byCurrency[h.currency || "Unknown"] || 0) + v;
      byTheme[h.theme || "Other"] = (byTheme[h.theme || "Other"] || 0) + v;
      byRegion[h.region || "Unknown"] = (byRegion[h.region || "Unknown"] || 0) + v;
    }

    // Income totals (base).
    const income = { dividends: 0, taxes: 0, interest: 0, fees: 0 };
    for (const r of transactions || []) {
      const rate = fxRate(r.currency, base); if (rate == null) continue;
      const v = num(r.cash_delta) * rate;
      if (r.action === "DIVIDEND") income.dividends += v;
      else if (r.action === "TAX") income.taxes += v;
      else if (r.action === "INTEREST") income.interest += v;
      income.fees += num(r.fees) * rate;
    }

    // FIRE math.
    const annualSpending = num(settings.annual_spending, 12000);
    const swr = Math.max(num(settings.safe_withdrawal_rate, 0.04), 0.0001);
    const monthly = num(settings.monthly_contribution, 500);
    const expected = num(settings.expected_real_return, 0.05);
    const fireTarget = annualSpending / swr;
    const fireProgress = fireTarget ? clamp(netWorth / fireTarget, 0, 1) : 0;
    const gap = Math.max(fireTarget - netWorth, 0);
    let monthsToFire = null;
    if (gap <= 0) monthsToFire = 0;
    else if (monthly > 0) {
      const r = expected / 12;
      if (r > 0) { const denom = netWorth * r + monthly; if (denom > 0) { const m = Math.ceil(Math.log((fireTarget * r + monthly) / denom) / Math.log(1 + r)); monthsToFire = Number.isFinite(m) && m >= 0 ? m : null; } }
      else monthsToFire = Math.ceil(gap / monthly);
    }

    return {
      settings, base_currency: base, holdings, open_holdings: openHoldings, cash,
      base_holdings_value: round2(baseHoldingsValue), base_cash: round2(baseCash), net_worth_base: round2(netWorth),
      allocation: byAssetClass, role_allocation: byRole, currency_allocation: byCurrency, theme_allocation: byTheme, region_allocation: byRegion,
      income, realized_reported_base: round2(realizedReportedBase),
      has_reported_realized: realizedReportedByTicker.size > 0,
      fire_target: round2(fireTarget), fire_progress: fireProgress, fire_gap: round2(gap), months_to_fire: monthsToFire,
      transaction_count: (transactions || []).filter(t => t.action !== "CLOSE_LOT").length,
      missing_fx: Array.from(missingFx), aliases: aliasRows, fx_rates: fxRows || [],
    };
  }

  // ---- timeline reconstruction (needs price + FX history maps) ----
  function makeCursor(bars) { return { bars: (bars || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))), index: 0, last: null }; }
  function closeAt(cursor, date) {
    if (!cursor || !cursor.bars.length) return null;
    while (cursor.index < cursor.bars.length && cursor.bars[cursor.index].date <= date) { cursor.last = cursor.bars[cursor.index].close; cursor.index++; }
    return cursor.last;
  }

  function reconstructTimeline(ctx) {
    const { txs, histories, fxHistories, base, settings, earliest, end, warnings } = ctx;
    const txsByDate = new Map();
    for (const r of txs) { const d = dateKey(r.date); if (!txsByDate.has(d)) txsByDate.set(d, []); txsByDate.get(d).push(r); }
    const states = new Map(), cash = new Map(), series = [], saleEvents = [], dividendEvents = [];
    let cumulativeExternal = 0, prevValue = null, twrIndex = 1;

    const fxAt = (from, to, date) => {
      from = String(from || base).toUpperCase(); to = String(to || base).toUpperCase();
      if (!from || !to || from === to) return 1;
      const direct = fxHistories.get(`${from}|${to}`); if (direct) return closeAt(direct.cursor, date);
      const inv = fxHistories.get(`${to}|${from}`); if (inv) { const r = closeAt(inv.cursor, date); return r ? 1 / r : null; }
      return null;
    };

    for (const day of eachDay(earliest, end)) {
      let externalFlowBase = 0, boughtBase = 0, soldBase = 0, realizedBase = 0, dividendsBase = 0, taxesBase = 0, interestBase = 0;
      for (const r of (txsByDate.get(day) || [])) {
        if (r.action === "CLOSE_LOT") continue;
        const cur = String(r.currency || base).toUpperCase();
        const rate = fxAt(cur, base, day);
        const amountBase = rate == null ? 0 : num(r.cash_delta) * rate;
        cash.set([r.broker || "", r.account || "", cur].join("|"), (cash.get([r.broker || "", r.account || "", cur].join("|")) || 0) + num(r.cash_delta));
        if (r.action === "DEPOSIT" || r.action === "WITHDRAWAL") { externalFlowBase += amountBase; cumulativeExternal += amountBase; continue; }
        if (r.action === "DIVIDEND") { dividendsBase += amountBase; dividendEvents.push({ date: day, ticker: r.ticker || "", amount_base: amountBase }); continue; }
        if (r.action === "TAX") { taxesBase += amountBase; continue; }
        if (r.action === "INTEREST") { interestBase += amountBase; continue; }
        if (r.action !== "BUY" && r.action !== "SELL") continue;
        if (!r.ticker) continue;
        const key = [r.broker || "", r.account || "", r.ticker, cur].join("|");
        if (!states.has(key)) states.set(key, { qty: 0, cost: 0, currency: cur, ticker: r.ticker });
        const st = states.get(key);
        let qty = Math.abs(num(r.quantity));
        if (!qty && num(r.price) > 0) qty = Math.abs(num(r.gross_amount)) / num(r.price);
        if (r.action === "BUY") { const cost = Math.abs(num(r.cash_delta)) || Math.abs(qty * num(r.price)); st.qty += qty; st.cost += cost; boughtBase += rate == null ? 0 : cost * rate; }
        else if (qty > 0) {
          const avg = st.qty ? st.cost / st.qty : 0; const sold = Math.min(qty, Math.max(st.qty, 0)); const soldCost = sold * avg;
          const realized = num(r.cash_delta) - soldCost; st.qty -= qty; st.cost -= soldCost; if (Math.abs(st.qty) < 1e-9) { st.qty = 0; st.cost = 0; }
          const proceedsBase = rate == null ? 0 : num(r.cash_delta) * rate, realizedBaseEv = rate == null ? 0 : realized * rate;
          soldBase += proceedsBase; realizedBase += realizedBaseEv;
          saleEvents.push({ date: day, ticker: r.ticker, proceeds_base: proceedsBase, realized_base: realizedBaseEv, quantity: qty });
        }
      }
      let holdingsBase = 0;
      for (const st of states.values()) {
        if (Math.abs(st.qty) < 1e-9) continue;
        const hist = histories.get(st.ticker); let valueBase = null;
        if (hist) { const px = closeAt(hist.cursor, day); const rate = fxAt(hist.currency || st.currency, base, day); if (px != null && rate != null) valueBase = st.qty * px * rate; }
        if (valueBase == null) { const rate = fxAt(st.currency, base, day); valueBase = rate == null ? 0 : st.cost * rate; }
        holdingsBase += valueBase;
      }
      let cashBase = 0;
      for (const [key, amount] of cash.entries()) { const cur = key.split("|")[2] || base; const rate = fxAt(cur, base, day); if (rate != null) cashBase += amount * rate; }
      const value = holdingsBase + cashBase;
      let dailyReturn = null, returnSkipped = false;
      if (prevValue != null && prevValue > 0) {
        const flowAbs = Math.abs(externalFlowBase);
        if (flowAbs > Math.max(500, prevValue * 0.25) || prevValue < 500) returnSkipped = true;
        else { dailyReturn = (value - prevValue - externalFlowBase) / prevValue; if (Number.isFinite(dailyReturn) && dailyReturn > -0.9999) twrIndex *= (1 + dailyReturn); }
      }
      const fireTarget = num(settings.annual_spending, 12000) / Math.max(num(settings.safe_withdrawal_rate, 0.04), 0.0001);
      series.push({ date: day, value: round2(value), holdings: round2(holdingsBase), cash: round2(cashBase), net_invested: round2(cumulativeExternal), invested_gain: round2(value - cumulativeExternal), external_flow: round2(externalFlowBase), bought: round2(boughtBase), sold: round2(soldBase), realized: round2(realizedBase), dividends: round2(dividendsBase), taxes: round2(taxesBase), interest: round2(interestBase), daily_return: dailyReturn, return_skipped: returnSkipped, twr_index: twrIndex, fire_progress: fireTarget ? value / fireTarget : 0 });
      prevValue = value;
    }
    return { base, settings, series, sale_events: saleEvents, dividend_events: dividendEvents, warnings: warnings || [], generated_at: new Date().toISOString() };
  }

  // ---- return maths ----
  function compoundReturns(returns) { let acc = 1, any = false; for (const r of returns) if (r != null && Number.isFinite(r)) { acc *= 1 + r; any = true; } return any ? acc - 1 : null; }
  function annualizeReturn(cum, days) { if (cum == null || days <= 0) return null; const yrs = days / 365.25; if (yrs <= 0) return null; const v = Math.pow(1 + cum, 1 / yrs) - 1; return Number.isFinite(v) ? v : null; }
  function annualToCumulative(annual, days) { if (annual == null) return null; const yrs = days / 365.25; const v = Math.pow(1 + annual, yrs) - 1; return Number.isFinite(v) ? v : null; }
  function modifiedDietz(rows) {
    if (!rows || rows.length < 2) return null;
    const start = rows[0], end = rows[rows.length - 1];
    const v0 = start.value - start.external_flow, v1 = end.value;
    const totalDays = Math.max(1, daysBetween(start.date, end.date));
    let flows = 0, weighted = 0;
    for (let i = 1; i < rows.length; i++) { const f = rows[i].external_flow; if (!f) continue; const w = (totalDays - daysBetween(start.date, rows[i].date)) / totalDays; flows += f; weighted += f * w; }
    const denom = v0 + weighted; if (Math.abs(denom) < 1e-9) return null; const v = (v1 - v0 - flows) / denom; return Number.isFinite(v) ? v : null;
  }
  function xirr(rows) {
    const cf = [];
    if (!rows || rows.length < 2) return null;
    const start = rows[0]; const v0 = start.value - start.external_flow;
    if (v0 > 0) cf.push({ date: start.date, amount: -v0 });
    for (const r of rows) { if (r.external_flow) cf.push({ date: r.date, amount: -r.external_flow }); }
    const end = rows[rows.length - 1]; cf.push({ date: end.date, amount: end.value });
    if (cf.length < 2) return null;
    const t0 = parseDateUTC(cf[0].date);
    const yearFrac = d => (parseDateUTC(d) - t0) / (365.25 * 86400000);
    const npv = r => cf.reduce((s, c) => s + c.amount / Math.pow(1 + r, yearFrac(c.date)), 0);
    let lo = -0.99, hi = 10, f_lo = npv(lo), f_hi = npv(hi);
    if (!Number.isFinite(f_lo) || !Number.isFinite(f_hi) || f_lo * f_hi > 0) return null;
    for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2, f = npv(mid); if (Math.abs(f) < 1e-6) return mid; if (f_lo * f < 0) { hi = mid; f_hi = f; } else { lo = mid; f_lo = f; } }
    return (lo + hi) / 2;
  }
  function computeMonthlyReturns(rows) {
    const by = new Map();
    for (const r of rows || []) { const k = r.date.slice(0, 7); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    return Array.from(by.entries()).map(([key, list]) => ({ month: key, label: monthLabel(key), return: compoundReturns(list.map(r => r.daily_return)) || 0, value: list[list.length - 1].value, bought: list.reduce((s, r) => s + num(r.bought), 0), sold: list.reduce((s, r) => s + num(r.sold), 0) })).sort((a, b) => a.month.localeCompare(b.month));
  }
  function computeDrawdown(rows) { let peak = -Infinity; return (rows || []).map(r => { peak = Math.max(peak, num(r.value)); return { ...r, drawdown: peak > 0 ? num(r.value) / peak - 1 : 0 }; }); }
  function rollingReturn(rows, days) { if (!rows || rows.length < 2) return null; const end = rows[rows.length - 1]; const startDate = shiftDate(end.date, { days: -days }); const start = rows.find(r => r.date >= startDate) || rows[0]; if (!start || start.twr_index <= 0) return null; return end.twr_index / start.twr_index - 1; }
  function filterSeriesByPeriod(series, period) {
    if (!series || !series.length || period === "all") return series || [];
    const end = series[series.length - 1].date;
    let startDate;
    if (period === "ytd") startDate = `${end.slice(0, 4)}-01-01`;
    else if (period === "1y") startDate = shiftDate(end, { months: -12 });
    else if (period === "3m") startDate = shiftDate(end, { months: -3 });
    else if (period === "1m") startDate = shiftDate(end, { months: -1 });
    else return series;
    return series.filter(r => r.date >= startDate);
  }

  // ---- cash reconciliation ----
  function cashReconciliation(transactions, fxRows, base, brokerCashByKey) {
    const fxRate = makeFxLookup(fxRows, base);
    const led = new Map();
    for (const r of transactions || []) {
      if (!r.currency) continue;
      const key = [r.broker, r.account || "", r.currency].join("|");
      if (!led.has(key)) led.set(key, { broker: r.broker, account: r.account || "", currency: r.currency, deposits: 0, withdrawals: 0, buys: 0, sells: 0, dividends: 0, taxes: 0, interest: 0, fees: 0, sub_in: 0, sub_out: 0, fx_in: 0, fx_out: 0, other: 0, balance: 0 });
      const b = led.get(key); const a = num(r.cash_delta);
      if (r.action === "CLOSE_LOT") continue;
      b.balance += a; b.fees += num(r.fees);
      switch (r.action) {
        case "DEPOSIT": b.deposits += a; break;
        case "WITHDRAWAL": b.withdrawals += a; break;
        case "BUY": b.buys += a; break;
        case "SELL": b.sells += a; break;
        case "DIVIDEND": b.dividends += a; break;
        case "TAX": b.taxes += a; break;
        case "INTEREST": b.interest += a; break;
        case "TRANSFER": if (r.transfer_kind === "subaccount") { if (a >= 0) b.sub_in += a; else b.sub_out += a; } else { if (a >= 0) b.fx_in += a; else b.fx_out += a; } break;
        default: b.other += a;
      }
    }
    const rows = Array.from(led.values()).map(b => {
      const rate = fxRate(b.currency, base);
      const expected = brokerCashByKey ? brokerCashByKey[`${b.broker}|${b.account}|${b.currency}`] : undefined;
      const mismatch = expected != null && expected !== "" ? num(expected) - b.balance : null;
      return { ...b, balance: round2(b.balance), balance_base: rate == null ? null : round2(b.balance * rate), expected_cash: expected == null || expected === "" ? null : num(expected), mismatch: mismatch == null ? null : round2(mismatch), has_subaccount: Math.abs(b.sub_in) > 0.01 || Math.abs(b.sub_out) > 0.01, has_fx: Math.abs(b.fx_in) > 0.01 || Math.abs(b.fx_out) > 0.01 };
    }).sort((a, b) => `${a.broker}${a.account}${a.currency}`.localeCompare(`${b.broker}${b.account}${b.currency}`));
    const negative = rows.filter(r => num(r.balance_base) < -10);
    const mismatched = rows.filter(r => r.mismatch != null && Math.abs(r.mismatch) > 1);
    let status = "ok", message = "Cash looks reconciled.";
    if (mismatched.length) { status = "mismatch"; const worst = mismatched.slice().sort((a, b) => Math.abs(b.mismatch) - Math.abs(a.mismatch))[0]; message = `Cash mismatch: ${fmtMoney(Math.abs(worst.mismatch), worst.currency)} unexplained in ${worst.account || worst.broker}.`; }
    else if (negative.length) { status = "negative"; message = `A cash balance is negative (${negative.map(r => `${r.account || r.broker} ${fmtMoney(r.balance, r.currency)}`).join(", ")}).`; }
    return { rows, status, message, negative_count: negative.length, mismatch_count: mismatched.length };
  }

  // ---- trading behaviour: restructuring vs churn ----
  function estimateRestructuringSaleBase(transactions, base, fxRows, startDate, endDate) {
    const fxRate = makeFxLookup(fxRows || [], base);
    const within = (transactions || []).filter(t => t.date && dateKey(t.date) >= startDate && dateKey(t.date) <= endDate && t.action !== "CLOSE_LOT");
    const toBaseAbs = t => { const r = fxRate(t.currency, base); return r == null ? 0 : Math.abs(num(t.cash_delta) * r); };
    const byDay = new Map();
    for (const t of within) {
      const d = dateKey(t.date);
      if (!byDay.has(d)) byDay.set(d, { sold: 0, bought: 0 });
      const row = byDay.get(d);
      if (t.action === "SELL") row.sold += toBaseAbs(t);
      if (t.action === "BUY") row.bought += toBaseAbs(t);
    }
    let matched = 0;
    const days = Array.from(byDay.keys()).sort();
    for (const d of days) {
      const row = byDay.get(d);
      if (!row || row.sold <= 0) continue;
      // Same-day or very near next-day buy-back is usually a restructuring / subaccount cleanup pattern.
      const windowBuy = days.filter(x => { const dx = daysBetween(d, x); return dx >= 0 && dx <= 3; }).reduce((s, x) => s + (byDay.get(x).bought || 0), 0);
      matched += Math.min(row.sold, windowBuy);
    }
    return round2(matched);
  }

  // Pure. Examines transactions inside [startDate, endDate]; uses subaccount-transfer
  // activity, sell->buy clustering, withdrawals and realized P/L to classify.
  function classifyTradingBehaviour(transactions, base, fxRows, startDate, endDate, portfolioValue) {
    const fxRate = makeFxLookup(fxRows, base);
    const within = (transactions || []).filter(t => t.date && dateKey(t.date) >= startDate && dateKey(t.date) <= endDate && t.action !== "CLOSE_LOT");
    const toBase = t => { const r = fxRate(t.currency, base); return r == null ? 0 : num(t.cash_delta) * r; };
    const sells = within.filter(t => t.action === "SELL");
    const buys = within.filter(t => t.action === "BUY");
    const grossSold = sells.reduce((s, t) => s + Math.abs(toBase(t)), 0);
    const grossBought = buys.reduce((s, t) => s + Math.abs(toBase(t)), 0);
    const deposits = within.filter(t => t.action === "DEPOSIT").reduce((s, t) => s + Math.abs(toBase(t)), 0);
    const withdrawals = within.filter(t => t.action === "WITHDRAWAL").reduce((s, t) => s + Math.abs(toBase(t)), 0);
    const netWithdrawals = withdrawals - deposits;
    const subXfer = within.filter(t => t.action === "TRANSFER" && t.transfer_kind === "subaccount");
    const subXferValue = subXfer.reduce((s, t) => s + Math.abs(toBase(t)), 0);

    // Sell -> buy clustering within 0..7 days.
    const sellDays = sells.map(t => dateKey(t.date));
    let sellFollowedByBuy = 0;
    const buyDays = buys.map(t => dateKey(t.date));
    for (const sd of sellDays) { if (buyDays.some(bd => { const d = daysBetween(sd, bd); return d >= 0 && d <= 7; })) sellFollowedByBuy++; }
    const reinvestRatio = sells.length ? sellFollowedByBuy / sells.length : 0;
    const buyToSell = grossSold > 0 ? grossBought / grossSold : (grossBought > 0 ? Infinity : 0);

    const pv = Math.max(1, num(portfolioValue));
    const matchedRestructuringSold = estimateRestructuringSaleBase(transactions, base, fxRows, startDate, endDate);
    const effectiveSold = Math.max(0, grossSold - matchedRestructuringSold);
    const highSelling = grossSold > Math.max(2000, pv * 0.25);

    // Decide.
    let kind = "normal", confidence = 0.5, reasons = [];
    if (!highSelling) {
      kind = "normal";
      reasons.push(`Selling was modest (${fmtMoney0(grossSold, base)}) versus a portfolio around ${fmtMoney0(pv, base)}.`);
      confidence = 0.7;
    } else {
      const lowWithdrawals = netWithdrawals <= Math.max(500, grossSold * 0.2);
      const reinvested = buyToSell >= 0.75 || reinvestRatio >= 0.5;
      const subaccountSignal = subXfer.length >= 5 || subXferValue >= grossSold * 0.5;
      const withdrawalPhrase = netWithdrawals <= 0
        ? `you added more than you took out over this period (net ${fmtMoney0(-netWithdrawals, base)} in)`
        : `net withdrawals stayed low (${fmtMoney0(netWithdrawals, base)})`;
      if (subaccountSignal && lowWithdrawals) {
        kind = "subaccount-cleanup"; confidence = 0.85;
        reasons.push(`${subXfer.length} subaccount-transfer movements (≈ ${fmtMoney0(subXferValue, base)}) point to consolidating XTB subaccounts rather than exiting the market.`);
        reasons.push(`Also, ${withdrawalPhrase}, so the money stayed invested.`);
      } else if (reinvested && lowWithdrawals) {
        kind = "restructuring"; confidence = 0.8;
        reasons.push(`Large sells were largely re-bought (bought ${fmtMoney0(grossBought, base)} against sold ${fmtMoney0(grossSold, base)}).`);
        reasons.push(`Because ${withdrawalPhrase}, this looks like internal restructuring, not cashing out.`);
      } else if (!reinvested && netWithdrawals > grossSold * 0.5) {
        kind = "cashing-out"; confidence = 0.7;
        reasons.push(`Most of the sale proceeds left the account as withdrawals (${fmtMoney0(netWithdrawals, base)}).`);
      } else {
        kind = "churn"; confidence = 0.6;
        reasons.push(`Sells were not clearly re-bought and proceeds mostly stayed as cash, which can indicate tactical churn.`);
      }
    }
    return { kind, confidence, highSelling, grossSold: round2(grossSold), grossBought: round2(grossBought), effectiveSold: round2(effectiveSold), matchedRestructuringSold: round2(matchedRestructuringSold), deposits: round2(deposits), withdrawals: round2(withdrawals), netWithdrawals: round2(netWithdrawals), subXferCount: subXfer.length, subXferValue: round2(subXferValue), reinvestRatio, buyToSell, reasons, startDate, endDate };
  }

  // ---- rebalancing planner ----
  function computeRebalancePlan(portfolio, aliasRowsRaw, contribution) {
    const base = portfolio.base_currency;
    const allTargets = (aliasRowsRaw || []).map(normalizeAliasRow).filter(a => num(a.target_weight, 0) > 0);
    const cashlikeTargets = allTargets.filter(a => normalizeRole(a.role) === "cashlike");
    // ERNA/cash-like instruments are tracked for allocation, but they are not treated as normal
    // "buy more" investments. This prevents the planner from telling the user to buy ERNA just
    // because it is below an old cash-buffer target.
    const targets = allTargets.filter(a => normalizeRole(a.role) !== "cashlike");
    const sumTargets = targets.reduce((s, a) => s + num(a.target_weight), 0);
    const rawTargetSum = allTargets.reduce((s, a) => s + num(a.target_weight), 0);
    const result = { rows: [], avoid: [], contribution: num(contribution), base, sumTargets: rawTargetSum, investableTargetSum: sumTargets, targetCount: allTargets.length, cashlikeExcluded: cashlikeTargets.length, valid: false };
    if (!targets.length || result.contribution <= 0 || sumTargets <= 0) return result;
    const norm = targets.map(a => ({ ...a, w: num(a.target_weight) / sumTargets }));
    const currentByTicker = new Map();
    for (const h of portfolio.open_holdings || []) currentByTicker.set(h.ticker, (currentByTicker.get(h.ticker) || 0) + num(h.market_value_base));
    const totalNow = Math.max(0, num(portfolio.base_holdings_value));
    const cashlikeCurrent = cashlikeTargets.reduce((s, a) => s + (currentByTicker.get(a.ticker) || 0), 0);
    const investableNow = Math.max(0, totalNow - cashlikeCurrent);
    const totalAfter = investableNow + result.contribution;
    const gaps = norm.map(t => { const cur = currentByTicker.get(t.ticker) || 0; const desired = totalAfter * t.w; return { ticker: t.ticker, role: t.role, theme: t.theme, target_weight: t.w, current_weight: investableNow ? cur / investableNow : 0, current_value: cur, desired_value: desired, deficit: desired - cur }; });
    const positive = gaps.filter(g => g.deficit > 1);
    const totalDeficit = positive.reduce((s, g) => s + g.deficit, 0);
    result.rows = positive.map(g => ({ ...g, suggested_buy: totalDeficit > 0 ? result.contribution * g.deficit / totalDeficit : 0, gap_closed: g.deficit > 0 ? Math.min(1, (totalDeficit > 0 ? result.contribution * g.deficit / totalDeficit : 0) / g.deficit) : 0 })).filter(g => g.suggested_buy > 0.5).sort((a, b) => b.suggested_buy - a.suggested_buy);
    // Things that are already at/above target (avoid adding for now): overweight open holdings without a deficit.
    const overweight = gaps.filter(g => g.deficit <= 1 && g.current_value > 0).map(g => g.theme || g.ticker);
    result.avoid = Array.from(new Set(overweight));
    result.valid = true;
    result.all_gaps = gaps.concat(cashlikeTargets.map(t => ({ ticker: t.ticker, role: t.role, theme: t.theme, target_weight: num(t.target_weight), current_weight: totalNow ? (currentByTicker.get(t.ticker) || 0) / totalNow : 0, current_value: currentByTicker.get(t.ticker) || 0, desired_value: null, deficit: null, cashlike: true })));
    return result;
  }

  // ===========================================================================
  // 3b. Data quality + recommendations (pure)
  // ===========================================================================
  function computeDataQuality(portfolio, transactions, priceRows, aliasRowsRaw, fxRows, recon) {
    const base = portfolio.base_currency;
    const issues = [];
    const add = (severity, action_needed, area, title, detail, fix, key) => issues.push({ severity, action_needed, area, title, detail, fix, key });
    const open = portfolio.open_holdings;
    const todayKey = todayISO();
    const aliasRows = (aliasRowsRaw || []).map(normalizeAliasRow);

    for (const h of open) {
      const vb = num(h.market_value_base, 0);
      if (h.missing_price || h.last_price == null) add("critical", true, "Prices", `Missing price for ${h.ticker}`, `${h.ticker} has an open quantity but no usable latest price, so its value falls back to cost.`, "Set a manual price, or add/fix its price symbol in the ticker table, then update prices.", `missing-price:${h.ticker}`);
      if (h.price_as_of) { const age = daysBetween(dateKey(h.price_as_of), todayKey); if (age > 7) add("warning", true, "Prices", `Stale price for ${h.ticker}`, `Its last price is ${age} day(s) old.`, "Update prices through the finance API, or set a manual price.", `stale-price:${h.ticker}`); }
      if (!h.asset_class) add("warning", true, "Classification", `${h.ticker} is unclassified`, "Allocation and coaching are more useful when every open holding has an asset class and role.", "Set asset class and role for it in the ticker table.", `unclassified:${h.ticker}`);
      if (num(h.cost_basis) > 50 && h.unrealized_pct != null && (num(h.unrealized_pct) > 5 || num(h.unrealized_pct) < -0.85)) add("critical", true, "Price scale", `Suspicious return for ${h.ticker}`, `${h.ticker} shows ${fmtPct(h.unrealized_pct)} unrealized P/L. This usually means the stored price is 10×/100× too high or low, often because a London quote was reported in pence (GBp/GBX) or because a split/ticker mapping changed.`, "Run Prices → Update holding prices. If it persists, check price symbol and clear any manual Price scale unless you intentionally need it.", `scale:${h.ticker}`);
    }
    for (const pair of portfolio.missing_fx || []) add("critical", true, "FX", `Missing exchange rate ${pair}`, `Some value cannot be converted into ${base} yet.`, "Run “Update FX rates”, or add the missing pair manually.", `fx:${pair}`);

    if (recon) {
      for (const c of recon.rows) {
        if (num(c.balance_base) < -10) add("warning", true, "Cash", `Negative cash in ${c.account || c.broker} ${c.currency}`, `Ledger cash balance is ${fmtMoney(c.balance, c.currency)}.`, "Check whether deposits, FX conversions or subaccount transfers are missing from the import.", `cash-neg:${c.broker}:${c.account}:${c.currency}`);
        if (c.mismatch != null && Math.abs(c.mismatch) > 1) add("warning", true, "Cash", `Cash mismatch in ${c.account || c.broker} ${c.currency}`, `Your broker balance differs from the imported ledger by ${fmtMoney(c.mismatch, c.currency)}.`, "Re-export a complete XTB report or check for missing transfer/FX rows.", `cash-mismatch:${c.broker}:${c.account}:${c.currency}`);
      }
    }

    const unknown = (transactions || []).filter(r => String(r.action || "").toUpperCase() === "OTHER");
    const transferRows = (transactions || []).filter(r => String(r.action || "").toUpperCase() === "TRANSFER");
    if (unknown.length) add("warning", true, "Importer", `${unknown.length} unmapped transaction row(s)`, "These rows are kept in the ledger but may not affect holdings or analytics yet.", "Open Data → Transactions and check whether they materially affect balances.", "unknown-actions");
    if (transferRows.length) add("info", false, "Importer", `${transferRows.length} transfer / admin row(s)`, "These are normally internal broker movements (subaccount transfers, FX conversions). They are kept for audit and are usually harmless.", "No action needed unless cash reconciliation looks off.", "transfer-actions");

    for (const fx of fxRows || []) { if (fx.as_of) { const age = daysBetween(dateKey(fx.as_of), todayKey); if (age > 14) add("info", false, "FX", `Stale rate ${fx.from}→${fx.to}`, `This FX rate is ${age} day(s) old.`, "Run “Update FX rates”.", `stale-fx:${fx.from}:${fx.to}`); } }

    const targetRows = aliasRows.filter(a => num(a.target_weight, 0) > 0);
    const targetSum = targetRows.reduce((s, a) => s + num(a.target_weight), 0);
    if (targetRows.length && Math.abs(targetSum - 1) > 0.03) add("warning", true, "Targets", `Target weights total ${fmtPct(targetSum)}`, "The rebalancing planner reads target weights as a full plan; totals far from 100% make the plan harder to read.", "Adjust target weights in the ticker table so they total about 100%.", "target-sum");
    if (open.length && !aliasRows.length) add("info", true, "Setup", "No saved ticker classifications", "Firefolio is using its built-in library for now, but saving your own choices makes them explicit and editable.", "Open Data → Ticker table → “Auto-fill from holdings”.", "no-aliases");

    // Duplicate import heuristic: same external_id appearing many times.
    const idCounts = new Map();
    for (const r of transactions || []) { if (!r.external_id) continue; idCounts.set(r.external_id, (idCounts.get(r.external_id) || 0) + 1); }
    const dups = Array.from(idCounts.values()).filter(c => c > 1).length;
    if (dups > 3) add("info", false, "Importer", `${dups} broker IDs seen more than once`, "This is normal for XTB exports where one trade can split into several rows; duplicates are de-duplicated on import.", "No action needed unless transaction counts look inflated.", "dup-ids");

    const counts = { critical: 0, warning: 0, info: 0 };
    for (const i of issues) counts[i.severity] = (counts[i.severity] || 0) + 1;
    const actionNeeded = issues.filter(i => i.action_needed);
    const score = Math.max(0, Math.round(100 - counts.critical * 22 - counts.warning * 7 - counts.info * 1));
    const order = { critical: 0, warning: 1, info: 2 };
    issues.sort((a, b) => (a.action_needed === b.action_needed ? 0 : a.action_needed ? -1 : 1) || (order[a.severity] - order[b.severity]) || a.area.localeCompare(b.area));
    return { score, counts, issues, action_needed: actionNeeded.length, open_holdings: open.length, transaction_count: portfolio.transaction_count, price_count: (priceRows || []).length, fx_count: (fxRows || []).length };
  }

  // Recommendations: calm, de-duplicated, each with confidence + drilldown.
  function buildRecommendations(portfolio, quality, aliasRowsRaw, behaviour, plan) {
    const recs = [];
    const base = portfolio.base_currency;
    const add = (r) => recs.push(Object.assign({ severity: "info", confidence: "medium", tab: "dashboard" }, r));
    const open = portfolio.open_holdings.filter(h => num(h.market_value_base, 0) > 0);
    const total = open.reduce((s, h) => s + num(h.market_value_base), 0);

    // Surface the few most actionable data-quality issues as recommendations.
    for (const issue of quality.issues.filter(i => i.severity === "critical" && i.action_needed).slice(0, 4)) {
      add({ id: `quality:${issue.key || issue.title}`, severity: "critical", confidence: "high", category: "Data quality", title: issue.title, why: issue.detail, support: "", action: issue.fix, ignore: "Advanced analytics may be wrong until this is fixed.", tab: "doctor" });
    }

    if (total > 0) {
      const coreVal = open.filter(h => h.is_core).reduce((s, h) => s + num(h.market_value_base), 0);
      const coreRatio = coreVal / total;
      const coreNames = open.filter(h => h.is_core).map(h => h.ticker).join(", ") || "none";
      if (coreRatio < 0.65) add({ id: "core-low", severity: "warning", confidence: coreRatio < 0.4 ? "high" : "medium", category: "Allocation", title: "Core ETF exposure is below your target", why: `Your explicit core ETFs are about ${fmtPct(coreRatio)} of open holdings.`, support: `Core: ${coreNames}. ${fmtMoney0(coreVal, base)} of ${fmtMoney0(total, base)}.`, action: "Direct the next contributions into VWCE / FWIA / AVWS before adding more satellites.", ignore: "Satellite and single-stock risk keeps rising relative to a simple global core.", tab: "allocation" });

      const top = open.slice().sort((a, b) => num(b.market_value_base) - num(a.market_value_base))[0];
      if (top && num(top.market_value_base) / total > 0.30 && !top.is_core) add({ id: "concentration", severity: "warning", confidence: "high", category: "Concentration", title: `${top.ticker} is a large single position`, why: `${top.ticker} is ${fmtPct(num(top.market_value_base) / total)} of open holdings.`, support: `${fmtMoney0(num(top.market_value_base), base)} in one non-core holding.`, action: "Set a maximum weight for it and steer new money elsewhere until it normalises.", ignore: "One holding can dominate your result, up or down.", tab: "allocation" });

      // Theme concentration.
      const themeTotals = {};
      for (const h of open) if (!h.is_core) themeTotals[h.theme || "Other"] = (themeTotals[h.theme || "Other"] || 0) + num(h.market_value_base);
      const topTheme = Object.entries(themeTotals).sort((a, b) => b[1] - a[1])[0];
      if (topTheme && topTheme[1] / total > 0.18) add({ id: `theme:${topTheme[0]}`, severity: "info", confidence: "medium", category: "Concentration", title: `Heavy tilt to ${topTheme[0]}`, why: `${topTheme[0]} is about ${fmtPct(topTheme[1] / total)} of holdings across several positions.`, support: `${fmtMoney0(topTheme[1], base)} in this theme.`, action: "Treat the theme as one bet when sizing it, and avoid stacking more of it.", ignore: "Correlated positions can move together more than they appear to.", tab: "allocation" });

      // Speculative too high.
      const specVal = open.filter(h => h.role === "speculative").reduce((s, h) => s + num(h.market_value_base), 0);
      if (specVal / total > 0.10) add({ id: "spec-high", severity: "warning", confidence: "medium", category: "Risk", title: "Speculative exposure is on the high side", why: `Holdings you marked speculative are about ${fmtPct(specVal / total)} of the portfolio.`, support: `${fmtMoney0(specVal, base)} speculative.`, action: "Keep speculative names a small, deliberate slice; avoid topping them up automatically.", ignore: "Speculative positions can lose most of their value.", tab: "allocation" });

      const tiny = open.filter(h => num(h.market_value_base) < Math.max(100, total * 0.005));
      if (tiny.length >= 6) add({ id: "tiny", severity: "info", confidence: "high", category: "Hygiene", title: `${tiny.length} tiny positions add noise`, why: "Lots of very small positions add tax lots and attention cost without changing outcomes much.", support: `Examples: ${tiny.slice(0, 6).map(h => h.ticker).join(", ")}.`, action: "Decide which tiny positions are intentional satellites; leave the rest alone or fold them into core.", ignore: "Mostly a tidiness issue, not a risk issue.", tab: "allocation" });
    }

    // Behaviour (restructuring vs churn).
    if (behaviour && behaviour.highSelling) {
      if (behaviour.kind === "subaccount-cleanup" || behaviour.kind === "restructuring") {
        add({ id: "behaviour-restructure", severity: "info", confidence: behaviour.confidence > 0.8 ? "high" : "medium", category: "Behaviour", title: "Large sales look like restructuring, not churn", why: behaviour.reasons[0] || "", support: `Estimated restructuring sales: ${fmtMoney0(behaviour.matchedRestructuringSold || 0, base)}. Effective tactical sales: ${fmtMoney0(behaviour.effectiveSold || 0, base)}. ${behaviour.reasons.slice(1).join(" ")}`, action: "No action needed if this matches your XTB subaccount migration. Firefolio will de-emphasise these sales in behavioural insights.", ignore: "", tab: "analytics" });
      } else if (behaviour.kind === "cashing-out") {
        add({ id: "behaviour-cashout", severity: "warning", confidence: "medium", category: "Behaviour", title: "A lot of value left the account", why: behaviour.reasons[0] || "", support: `Sold ${fmtMoney0(behaviour.grossSold, base)}, net withdrawals ${fmtMoney0(behaviour.netWithdrawals, base)}.`, action: "If this was planned spending, fine. If not, consider whether the money should stay invested.", ignore: "", tab: "analytics" });
      } else {
        add({ id: "behaviour-churn", severity: "warning", confidence: "medium", category: "Behaviour", title: "High selling activity this period", why: behaviour.reasons[0] || `Sold ${fmtMoney0(behaviour.grossSold, base)}.`, support: `Bought ${fmtMoney0(behaviour.grossBought, base)} over the same period.`, action: "Compare these trades with simply holding a core ETF before the next tactical sale.", ignore: "Frequent trading often costs more than it adds.", tab: "benchmarks" });
      }
    }

    // New-money rebalancing.
    if (plan && plan.valid && plan.rows.length) add({ id: "rebalance", severity: "info", confidence: "high", category: "Rebalancing", title: "Use your next contribution to rebalance", why: "Target weights are set, so Firefolio can steer new money to the biggest gaps instead of selling.", support: `Top suggestion: ${plan.rows[0].ticker} ${fmtMoney0(plan.rows[0].suggested_buy, base)}.`, action: "Open the next-contribution planner and follow the suggested buys.", ignore: "Drift slowly grows without rebalancing.", tab: "allocation" });

    // FIRE export reminder.
    if (portfolio.transaction_count > 0) add({ id: "fire-export", severity: "info", confidence: "low", category: "FIRE", title: "Send a fresh snapshot to your FIRE planner", why: "Firefolio stays focused on portfolio analytics; the FIRE app owns long-term scenarios.", support: `Current value ${fmtMoney0(portfolio.net_worth_base, base)}.`, action: "Open Data → FIRE export and export the JSON when you update your FIRE simulator.", ignore: "Your FIRE plan drifts from reality otherwise.", tab: "data" });

    const order = { critical: 0, warning: 1, info: 2 };
    return recs.sort((a, b) => (order[a.severity] - order[b.severity]) || String(a.category).localeCompare(String(b.category)));
  }

  // ---- FIRE export payload ----
  function makeTargetPolicyExport(portfolio, aliasRowsRaw, allocationSummary) {
    const base = portfolio.base_currency || "EUR";
    const aliases = (aliasRowsRaw || []).map(normalizeAliasRow).filter(r => r.ticker);
    const totalTarget = aliases.reduce((sum, r) => sum + num(r.target_weight, 0), 0);
    const openByTicker = new Map((portfolio.open_holdings || []).map(h => [h.ticker, h]));
    const target_plan = aliases.map(r => {
      const h = openByTicker.get(r.ticker) || null;
      return {
        ticker: r.ticker,
        name: h ? h.name : "",
        asset_class: r.asset_class || "",
        role: r.role || "",
        theme: r.theme || "",
        region: r.region || "",
        price_symbol: r.price_symbol || "",
        price_currency: r.price_currency || "",
        price_scale: r.price_scale == null ? null : num(r.price_scale),
        target_weight: r.target_weight == null ? null : num(r.target_weight),
        current_weight: portfolio.base_holdings_value ? num(h && h.market_value_base) / portfolio.base_holdings_value : 0,
        current_value: round2(num(h && h.market_value_base)),
        source: r.source || "firefolio",
      };
    });
    return {
      version: 1,
      source: "Firefolio",
      type: "firefolio-market-policy",
      purpose: "Bidirectional target/policy exchange with Market Watch.",
      exported_at: new Date().toISOString(),
      base_currency: base,
      portfolio_summary: {
        current_value: round2(portfolio.net_worth_base),
        holdings_value: round2(portfolio.base_holdings_value),
        cash_value: round2(portfolio.base_cash),
        monthly_contribution: round2(num(portfolio.settings && portfolio.settings.monthly_contribution)),
        transaction_count: portfolio.transaction_count,
        target_weight_sum: round2(totalTarget),
      },
      allocation_summary: allocationSummary || null,
      aliases: target_plan,
      target_plan,
    };
  }

  function makeFireExport(portfolio, timeline, allocationSummary) {
    const base = portfolio.base_currency;
    const series = timeline && timeline.series ? timeline.series.map(r => ({ date: r.date, value: round2(r.value), net_contributed: round2(r.net_invested), investment_gain: round2(r.value - r.net_invested), fire_progress: r.fire_progress })) : [];
    const last = series.length ? series[series.length - 1] : null;
    return {
      version: 2, source: "Firefolio", purpose: "Update external XTB/IBKR portfolio value in a separate FIRE planner.",
      exported_at: new Date().toISOString(), base_currency: base,
      portfolio: { current_value: round2(portfolio.net_worth_base), holdings_value: round2(portfolio.base_holdings_value), cash_value: round2(portfolio.base_cash), net_contributed: last ? last.net_contributed : null, investment_gain: last ? last.investment_gain : null, monthly_contribution: round2(num(portfolio.settings.monthly_contribution)), transaction_count: portfolio.transaction_count },
      fire_assumptions: { annual_spending: round2(num(portfolio.settings.annual_spending)), safe_withdrawal_rate: num(portfolio.settings.safe_withdrawal_rate), expected_real_return: num(portfolio.settings.expected_real_return), fire_target: round2(portfolio.fire_target), fire_progress: portfolio.fire_progress, months_to_fire: portfolio.months_to_fire },
      suggested_bucket: { name: "Core XTB / IBKR portfolio", current: round2(portfolio.net_worth_base), monthly: round2(num(portfolio.settings.monthly_contribution)), fireWeight: 1, source: "Firefolio export" },
      allocation_summary: allocationSummary || null,
      policy_summary: allocationSummary ? { core_ratio: allocationSummary.core_ratio ?? null, by_role: allocationSummary.by_role || null } : null,
      analytics: { last_point: last, daily_series: series },
    };
  }

  // Expose the pure engine for Node tests (and for the browser layer below).
  const Engine = {
    num, round2, clamp, todayISO, dateKey, daysBetween, shiftDate, monthLabel, shortDateLabel,
    fmtMoney, fmtMoney0, fmtNumber, fmtPct, fmtSignedPct, fmtSignedMoney, compactNumber, esc,
    inferYahooSymbol, normaliseCurrency, normalizeTargetWeight, normalizeRole, inferRole, inferTheme, inferRegion,
    suggestedAliasForTicker, normalizeAliasRow, isCoreTicker, isCoreRole,
    makeFxLookup, computePortfolio, makeCursor, closeAt, reconstructTimeline,
    compoundReturns, annualizeReturn, annualToCumulative, modifiedDietz, xirr,
    computeMonthlyReturns, computeDrawdown, rollingReturn, filterSeriesByPeriod,
    cashReconciliation, classifyTradingBehaviour, computeRebalancePlan,
    computeDataQuality, buildRecommendations, makeFireExport, makeTargetPolicyExport,
    CORE_ETF_TICKERS, DEFAULT_ALIAS_LIBRARY, STARTER_TARGET_WEIGHTS, DEFAULT_SETTINGS, ROLE_LABELS, BUY_RE, SELL_RE,
  };
  global.FirefolioEngine = Engine;
  if (typeof module !== "undefined" && module.exports) module.exports = Engine;

  // The browser layer is only meaningful with a DOM. Skip it cleanly in Node tests.
  if (typeof document === "undefined") return;
  // ---- BROWSER LAYER APPENDED BELOW (same closure, so it can use the engine directly) ----

  // ===========================================================================
  // 4. BROWSER STATE + DOM HELPERS
  // ===========================================================================
  let dbPromise = null;
  let analyticsCache = null;       // last reconstructed timeline
  let benchmarkCache = null;       // last benchmark comparison
  let aliasDirty = false;          // unsaved ticker-table edits
  let currentPage = "dashboard";
  let dataSubsection = "import";

  const LS_DISMISSED = "firefolio-dismissed-recs";
  const LS_SNOOZED = "firefolio-snoozed-recs";
  const LS_BROKERCASH = "firefolio-broker-cash";
  const LS_THEME = "firefolio-theme";

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const byId = id => document.getElementById(id);
  function setHTML(id, html) { const el = byId(id); if (el) el.innerHTML = html; }
  function setText(id, v) { const el = byId(id); if (el) el.textContent = v == null ? "" : v; }

  function toast(message, type = "success") {
    const box = byId("toasts"); if (!box) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.setAttribute("role", "status");
    el.textContent = message;
    box.appendChild(el);
    setTimeout(() => { el.classList.add("leaving"); }, 5200);
    setTimeout(() => el.remove(), 6000);
  }
  function downloadText(filename, text, mime = "text/plain") {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function downloadJson(payload, filename) { downloadText(filename, JSON.stringify(payload, null, 2), "application/json"); }

  function emptyState(icon, title, body, action) {
    return `<div class="empty"><div class="empty-icon">${icon}</div><h3>${esc(title)}</h3><p>${esc(body)}</p>${action ? `<div class="empty-action">${action}</div>` : ""}</div>`;
  }
  function emptyRow(cols, text) { return `<tr><td colspan="${cols}" class="muted center">${esc(text)}</td></tr>`; }
  function sv(v) { return `data-sort-value="${esc(v == null ? "" : v)}"`; } // sortable cell value
  function plClass(v) { return v == null ? "" : v >= 0 ? "pos" : "neg"; }
  function roleLabel(r) { return ROLE_LABELS[r] || r || "—"; }
  function roleTag(r) { return r ? `<span class="tag tag-${esc(r)}">${esc(roleLabel(r))}</span>` : ""; }

  // ===========================================================================
  // 5. IO LAYER (IndexedDB + settings + PHP finance API)
  // ===========================================================================
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("transactions")) {
          const t = db.createObjectStore("transactions", { keyPath: "import_hash" });
          t.createIndex("date", "date", { unique: false });
          t.createIndex("ticker", "ticker", { unique: false });
        }
        if (!db.objectStoreNames.contains("prices")) db.createObjectStore("prices", { keyPath: "key" });
        if (!db.objectStoreNames.contains("aliases")) db.createObjectStore("aliases", { keyPath: "ticker" });
        if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
        if (!db.objectStoreNames.contains("fx_rates")) db.createObjectStore("fx_rates", { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function idbGetAll(store) { const db = await openDb(); return new Promise((res, rej) => { const r = db.transaction(store, "readonly").objectStore(store).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); }); }
  async function idbPut(store, value) { const db = await openDb(); return new Promise((res, rej) => { const tx = db.transaction(store, "readwrite"); tx.objectStore(store).put(value); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }
  async function idbPutMany(store, values) {
    const db = await openDb();
    return new Promise((res, rej) => {
      let inserted = 0, skipped = 0;
      const tx = db.transaction(store, "readwrite");
      const s = tx.objectStore(store);
      for (const v of values) {
        const r = s.add(v);
        r.onsuccess = () => inserted++;
        r.onerror = ev => {
          if (r.error && r.error.name === "ConstraintError") {
            ev.preventDefault();
            ev.stopPropagation && ev.stopPropagation();
            skipped++;
          }
        };
      }
      tx.oncomplete = () => res({ inserted, skipped });
      tx.onerror = () => rej(tx.error || new Error("IndexedDB transaction failed"));
      tx.onabort = () => rej(tx.error || new Error("IndexedDB transaction aborted"));
    });
  }
  function yieldToUi() { return new Promise(resolve => setTimeout(resolve, 0)); }

  async function idbUpsertChunk(store, values) {
    // Robust import path: use put(), not add().  A previous version could stall on
    // duplicate-key handling inside a later transaction chunk. put() is idempotent:
    // re-importing the same broker export simply overwrites the same content-hash key.
    const db = await openDb();
    return new Promise((res, rej) => {
      let saved = 0;
      const tx = db.transaction(store, "readwrite");
      const s = tx.objectStore(store);
      for (const v of values) {
        try {
          const r = s.put(v);
          r.onsuccess = () => saved++;
          r.onerror = ev => {
            ev.preventDefault();
            ev.stopPropagation && ev.stopPropagation();
            console.error("IndexedDB row save failed", r.error, v);
          };
        } catch (e) {
          console.error("IndexedDB row save threw", e, v);
        }
      }
      tx.oncomplete = () => res({ saved });
      tx.onerror = () => rej(tx.error || new Error("IndexedDB transaction failed"));
      tx.onabort = () => rej(tx.error || new Error("IndexedDB transaction aborted"));
    });
  }

  function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label || "Operation"} timed out after ${Math.round(ms / 1000)}s`)), ms);
    });
    return Promise.race([promise.finally(() => clearTimeout(timer)), timeout]);
  }

  async function idbPutManyChunked(store, values, onProgress) {
    // Save in small idempotent chunks. This keeps the UI responsive and avoids the
    // 600/710-style stall caused by duplicate-key abort quirks in some browsers.
    const chunkSize = 50;
    let saved = 0;
    const list = Array.from(values || []);
    for (let i = 0; i < list.length; i += chunkSize) {
      const slice = list.slice(i, i + chunkSize);
      const r = await withTimeout(idbUpsertChunk(store, slice), 15000, `Saving rows ${i + 1}-${Math.min(i + chunkSize, list.length)}`);
      saved += r.saved || slice.length;
      if (onProgress) onProgress({ done: Math.min(i + chunkSize, list.length), total: list.length, saved, inserted: saved, skipped: 0 });
      await yieldToUi();
    }
    return { inserted: saved, skipped: 0, saved };
  }
  async function idbDelete(store, key) { const db = await openDb(); return new Promise((res, rej) => { const tx = db.transaction(store, "readwrite"); tx.objectStore(store).delete(key); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }
  async function idbClear(store) { const db = await openDb(); return new Promise((res, rej) => { const tx = db.transaction(store, "readwrite"); tx.objectStore(store).clear(); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }


  function splitXtbNote(note) {
    const s = String(note || "");
    const i = s.indexOf(": ");
    if (i === -1) return { typ: "", comment: s };
    return { typ: s.slice(0, i), comment: s.slice(i + 2) };
  }
  function sourceFreshness(tx) {
    const src = String(tx.source_file || "");
    const m = src.match(/(20\d{2})-(\d{2})-(\d{2})/g);
    const srcDate = m && m.length ? m[m.length - 1].replace(/-/g, "") : "";
    return `${srcDate}|${String(tx.imported_at || "")}|${String(tx.import_hash || "")}`;
  }
  async function stableXtbTransactionHash(tx) {
    if (tx.broker !== "XTB") return String(tx.import_hash || "");
    if (tx.action === "CLOSE_LOT" || tx.kind === "closed_lot") {
      return await hashRow("XTB-LOTv2", tx.account || "", tx.external_id || "", tx.close_time || tx.date || "", tx.ticker || "", num(tx.volume || tx.quantity), num(tx.realized_native));
    }
    const parts = splitXtbNote(tx.notes);
    const typ = parts.typ || tx.action || "";
    return await hashRow("XTBv2", tx.account || "", tx.external_id || "", tx.date || "", typ, tx.ticker || "", num(tx.cash_delta), parts.comment || "");
  }
  async function dedupeLegacyXtbTransactions(options = {}) {
    const force = !!options.force;
    const flag = "firefolio:xtb-dedupe-v2";
    if (!force && localStorage.getItem(flag) === "done") return { groups: 0, removed: 0, rewritten: 0 };
    const rows = await idbGetAll("transactions");
    const xtb = rows.filter(r => r && r.broker === "XTB");
    if (!xtb.length) { localStorage.setItem(flag, "done"); return { groups: 0, removed: 0, rewritten: 0 }; }
    const groups = new Map();
    for (const r of xtb) {
      const key = await stableXtbTransactionHash(r);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    let removed = 0, rewritten = 0, duplicateGroups = 0;
    for (const [stableKey, group] of groups.entries()) {
      if (group.length <= 1 && group[0].import_hash === stableKey) continue;
      if (group.length > 1) duplicateGroups++;
      group.sort((a, b) => sourceFreshness(b).localeCompare(sourceFreshness(a)));
      const keep = { ...group[0], import_hash: stableKey, deduped_at: new Date().toISOString() };
      await idbPut("transactions", keep);
      rewritten++;
      for (const row of group) {
        if (row.import_hash !== stableKey) { await idbDelete("transactions", row.import_hash); removed++; }
      }
    }
    localStorage.setItem(flag, "done");
    return { groups: duplicateGroups, removed, rewritten };
  }

  async function ensureDefaultSettings() { const rows = await idbGetAll("settings"); const keys = new Set(rows.map(r => r.key)); for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) if (!keys.has(k)) await idbPut("settings", { key: k, value: v }); }
  async function getSettings() { const rows = await idbGetAll("settings"); const out = { ...DEFAULT_SETTINGS }; for (const r of rows) out[r.key] = r.value; return out; }
  async function saveSetting(key, value) { await idbPut("settings", { key, value: String(value) }); }

  async function fetchJson(settings, params) {
    const api = settings.finance_api_url || "./api/finance.php";
    const url = new URL(api, window.location.href);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
    const text = await res.text();
    let payload; try { payload = JSON.parse(text); } catch (_) { throw new Error(`Finance API did not return JSON (HTTP ${res.status}). Are you serving with PHP? ${text.slice(0, 140)}`); }
    if (!res.ok || payload.ok === false) throw new Error(payload.error || `HTTP ${res.status}`);
    return payload;
  }
  async function fetchHistory(settings, symbol, years) {
    const payload = await fetchJson(settings, { action: "history", symbol, years });
    if (!payload.bars && !payload.ok) throw new Error(payload.error || `No history for ${symbol}`);
    const scale = num(payload.latest && payload.latest.price_scale, 1) || 1;
    const currency = normaliseCurrency((payload.latest && payload.latest.currency) || payload.currency || "");
    const bars = (payload.bars || []).map(b => ({ date: dateKey(b.date), close: num(b.close) * scale })).filter(b => b.date && Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
    if (!bars.length) throw new Error(`No usable daily bars for ${symbol}`);
    return { symbol: payload.provider_symbol || payload.symbol || symbol, currency, bars, scale };
  }
  async function fetchFxHistory(settings, from, to, years) {
    from = String(from).toUpperCase(); to = String(to).toUpperCase();
    if (from === to) return { from, to, bars: [{ date: todayISO(), close: 1 }] };
    const payload = await fetchJson(settings, { action: "history", symbol: `${from}${to}=X`, years });
    const bars = (payload.bars || []).map(b => ({ date: dateKey(b.date), close: num(b.close) })).filter(b => b.date && Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
    if (!bars.length) throw new Error(`No usable FX history for ${from}->${to}`);
    return { from, to, bars };
  }
  async function fetchAndStoreFx(settings, from, to) {
    from = String(from).toUpperCase(); to = String(to).toUpperCase();
    if (!from || !to || from === to) return false;
    const p = await fetchJson(settings, { action: "fx", from, to });
    if (!p.ok || !(num(p.rate) > 0)) throw new Error(p.error || "Invalid FX response");
    await idbPut("fx_rates", { key: `${from}|${to}`, from, to, rate: num(p.rate), as_of: p.as_of || todayISO(), source: p.provider || "api", cached: !!p.cached, stale: !!p.stale, updated_at: new Date().toISOString() });
    return true;
  }

  // ===========================================================================
  // 6. PARSERS (XTB xlsx/zip incl. Closed Positions, IBKR csv)
  // ===========================================================================
  function valueOf(row, ...names) { const lower = {}; Object.keys(row || {}).forEach(k => lower[String(k).toLowerCase()] = row[k]); for (const n of names) { if (Object.prototype.hasOwnProperty.call(row, n)) return row[n]; const l = String(n).toLowerCase(); if (Object.prototype.hasOwnProperty.call(lower, l)) return lower[l]; } return ""; }
  function inferCurrencyFromFilename(name) { const base = String(name || "").split(/[\\/]/).pop().toUpperCase(); const m = /^([A-Z]{3})[_-]/.exec(base); if (m) return m[1]; for (const c of ["EUR", "USD", "GBP", "CHF", "PLN"]) if (base.includes(c)) return c; return "EUR"; }
  function excelDate(v) { if (v == null || v === "") return todayISO(); if (typeof v === "number" && Number.isFinite(v)) { return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 19).replace("T", " "); } const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? String(v).slice(0, 19) : d.toISOString().slice(0, 19).replace("T", " "); }
  async function hashRow(...parts) { const raw = parts.map(p => p == null ? "" : String(p)).join("|"); const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)); return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join(""); }

  async function importXtbFile(file) {
    const bytes = await file.arrayBuffer();
    const name = file.name || "xtb-export";
    const lower = name.toLowerCase();
    const transactions = [], warnings = [];
    const readOne = async (buf, srcName) => { const parsed = await readXtbXlsx(buf, srcName); transactions.push(...parsed.transactions); warnings.push(...parsed.warnings); };
    if (lower.endsWith(".zip")) {
      const entries = await unzip(bytes);
      const xlsxNames = Object.keys(entries).filter(n => /\.xls[xm]$/i.test(n));
      if (!xlsxNames.length) throw new Error("This ZIP did not contain any .xlsx/.xlsm files. Export the XTB account statements as Excel.");
      for (const n of xlsxNames) await readOne(entries[n].buffer, n);
    } else if (/\.xls[xm]$/i.test(lower)) { await readOne(bytes, name); }
    else throw new Error("XTB import expects a .zip, .xlsx or .xlsm file from the XTB statements export.");
    return { broker: "XTB", transactions, warnings };
  }

  async function readXtbXlsx(arrayBuffer, sourceFile) {
    const workbook = await parseXlsx(arrayBuffer);
    const currency = inferCurrencyFromFilename(sourceFile);
    const transactions = [], warnings = [];
    let account = "";
    let cashFound = false;
    for (const rows of workbook.sheets) {
      const acctRow = rows.find(r => r && /account/i.test(String(r[0] || "")));
      if (acctRow && acctRow[1]) account = String(acctRow[1]);
    }
    for (const rows of workbook.sheets) {
      const cashHeader = rows.findIndex(r => { const v = (r || []).map(x => String(x || "").trim()); return v.includes("Type") && v.includes("Amount") && v.includes("Comment"); });
      const closedHeader = rows.findIndex(r => { const v = (r || []).map(x => String(x || "").trim()); return v.includes("Position ID") && v.includes("Profit/Loss"); });
      if (cashHeader !== -1) { cashFound = true; await parseXtbCashOps(rows, cashHeader, account, currency, sourceFile, transactions, warnings); }
      else if (closedHeader !== -1) { await parseXtbClosed(rows, closedHeader, account, currency, sourceFile, transactions); }
    }
    if (!cashFound) throw new Error(`Could not find an XTB “Cash Operations” sheet in ${sourceFile}.`);
    return { broker: "XTB", transactions, warnings };
  }

  async function parseXtbCashOps(rows, headerIndex, account, currency, sourceFile, transactions, warnings) {
    const headers = rows[headerIndex].map(x => String(x || "").trim());
    for (let i = headerIndex + 1; i < rows.length; i++) {
      const row = rows[i]; if (!row || !row.length) continue;
      const rec = {}; headers.forEach((h, idx) => { if (h) rec[h] = row[idx]; });
      const typ = String(valueOf(rec, "Type") || "").trim();
      if (!typ || typ.toLowerCase() === "total" || typ.toLowerCase() === "nan") continue;
      const typL = typ.toLowerCase();
      const ticker = String(valueOf(rec, "Ticker") || "").trim();
      const name = String(valueOf(rec, "Instrument") || "").trim();
      const comment = String(valueOf(rec, "Comment") || "").trim();
      const external_id = String(valueOf(rec, "ID") || "").trim();
      const amount = num(valueOf(rec, "Amount"));
      const date = excelDate(valueOf(rec, "Time"));
      let action = "OTHER", quantity = 0, price = 0, taxes = 0, transfer_kind = "";
      if (typL === "stock purchase") { action = "BUY"; const m = BUY_RE.exec(comment); if (m) { quantity = num(m[1]); price = num(m[2]); } }
      else if (typL === "stock sell" || typL === "stock sale") { action = "SELL"; const m = SELL_RE.exec(comment); if (m) { quantity = num(m[1]); price = num(m[2]); } }
      else if (typL.includes("dividend")) action = "DIVIDEND";
      else if (typL.includes("withholding") || typL.includes("tax") || typL.includes("stamp duty") || typL.includes("ftt") || typL.includes("iftt")) { action = "TAX"; taxes = amount; }
      else if (typL.includes("deposit")) action = "DEPOSIT";
      else if (typL.includes("withdraw")) action = "WITHDRAWAL";
      else if (typL.includes("interest")) action = "INTEREST";
      else if (typL.includes("subaccount transfer")) { action = "TRANSFER"; transfer_kind = "subaccount"; }
      else if (typL.includes("transfer")) { action = "TRANSFER"; transfer_kind = /currency conversion/i.test(comment) ? "fx" : "generic"; }
      else warnings.push(`Unmapped XTB row type “${typ}” in ${sourceFile}`);
      transactions.push({
        import_hash: await hashRow("XTBv2", account, external_id, date, typ, ticker, amount, comment),
        broker: "XTB", account, source_file: sourceFile, external_id, date, action, transfer_kind,
        ticker, name, asset_class: ticker && /\.(DE|FR|UK|NL|MI|PA|L)$/i.test(ticker) && name ? "ETF" : "",
        currency, quantity, price, gross_amount: action === "BUY" ? Math.abs(amount) : amount, fees: 0, taxes,
        cash_delta: amount, notes: `${typ}: ${comment}`, imported_at: new Date().toISOString(),
      });
    }
  }

  // Parse the XTB "Closed Positions" sheet for broker-exact realized P/L (tax-grade).
  async function parseXtbClosed(rows, headerIndex, account, currency, sourceFile, transactions) {
    const headers = rows[headerIndex].map(x => String(x || "").trim());
    for (let i = headerIndex + 1; i < rows.length; i++) {
      const row = rows[i]; if (!row || !row.length) continue;
      const rec = {}; headers.forEach((h, idx) => { if (h) rec[h] = row[idx]; });
      const ticker = String(valueOf(rec, "Ticker") || "").trim();
      const posId = String(valueOf(rec, "Position ID") || "").trim();
      if (!ticker || !posId) continue;
      const realized = num(valueOf(rec, "Profit/Loss"));
      const closeTime = excelDate(valueOf(rec, "Close Time (UTC)", "Close Time"));
      const openTime = excelDate(valueOf(rec, "Open Time (UTC)", "Open Time"));
      transactions.push({
        import_hash: await hashRow("XTB-LOTv2", account, posId, closeTime, ticker, num(valueOf(rec, "Volume")), realized),
        broker: "XTB", account, source_file: sourceFile, external_id: posId, date: closeTime, action: "CLOSE_LOT", kind: "closed_lot",
        ticker, name: String(valueOf(rec, "Instrument") || "").trim(), asset_class: String(valueOf(rec, "Category") || "").trim(),
        currency, quantity: 0, price: num(valueOf(rec, "Close Price")), gross_amount: 0, fees: num(valueOf(rec, "Commission")), taxes: 0,
        cash_delta: 0, realized_native: realized, conv_rate: num(valueOf(rec, "Close Conversion Rate"), 1),
        open_time: openTime, close_time: closeTime, open_price: num(valueOf(rec, "Open Price")), close_price: num(valueOf(rec, "Close Price")), volume: num(valueOf(rec, "Volume")),
        notes: `Closed lot ${ticker} P/L ${realized}`, imported_at: new Date().toISOString(),
      });
    }
  }

  async function importIbkrFile(file) {
    const text = await file.text();
    const rows = parseCsv(text);
    const warnings = [], transactions = [], account = "IBKR";
    const headersBySection = new Map();
    for (const row of rows) {
      if (row.length >= 3 && String(row[1]).trim().toLowerCase() === "header") headersBySection.set(String(row[0]).trim(), row.slice(2));
      else if (row.length >= 3 && String(row[1]).trim().toLowerCase() === "data") {
        const section = String(row[0]).trim(); const header = headersBySection.get(section); if (!header) continue;
        const rec = {}; header.forEach((h, idx) => { rec[h] = row[idx + 2] || ""; });
        const sl = section.toLowerCase();
        if (sl.includes("trade")) {
          const symbol = String(valueOf(rec, "Symbol", "Description") || "").trim();
          const qty = num(valueOf(rec, "Quantity", "Qty")); const price = num(valueOf(rec, "T. Price", "Trade Price", "Price"));
          const proceeds = num(valueOf(rec, "Proceeds", "Net Cash", "Amount")); const comm = num(valueOf(rec, "Comm/Fee", "Commission"));
          const cur = String(valueOf(rec, "Currency") || "").trim() || "USD"; const date = excelDate(valueOf(rec, "Date/Time", "Trade Date", "Date"));
          const action = qty > 0 ? "BUY" : "SELL"; const cash = proceeds ? proceeds + comm : -(qty * price) + comm;
          transactions.push({ import_hash: await hashRow("IBKR", file.name, section, date, symbol, qty, price, proceeds, comm), broker: "IBKR", account, source_file: file.name, external_id: String(valueOf(rec, "TradeID", "Transaction ID", "Order ID") || ""), date, action, transfer_kind: "", ticker: symbol, name: String(valueOf(rec, "Description") || ""), asset_class: String(valueOf(rec, "Asset Category") || ""), currency: cur, quantity: Math.abs(qty), price, gross_amount: proceeds ? Math.abs(proceeds) : Math.abs(qty * price), fees: comm, taxes: 0, cash_delta: cash, notes: `IBKR ${section}`, imported_at: new Date().toISOString() });
        } else if (sl.includes("cash")) {
          const cur = String(valueOf(rec, "Currency") || "").trim() || "USD"; const amount = num(valueOf(rec, "Amount", "Proceeds", "Net Cash"));
          const typ = String(valueOf(rec, "Type", "Transaction Type", "Code") || "").toLowerCase(); const desc = String(valueOf(rec, "Description", "Symbol") || "").trim(); const date = excelDate(valueOf(rec, "Date/Time", "Report Date", "Date"));
          let action = "OTHER";
          if (typ.includes("deposit") || typ.includes("wire") || typ.includes("cash receipt")) action = "DEPOSIT";
          else if (typ.includes("withdraw")) action = "WITHDRAWAL"; else if (typ.includes("dividend")) action = "DIVIDEND";
          else if (typ.includes("withholding") || typ.includes("tax")) action = "TAX"; else if (typ.includes("interest")) action = "INTEREST";
          transactions.push({ import_hash: await hashRow("IBKR", file.name, section, date, typ, desc, amount), broker: "IBKR", account, source_file: file.name, external_id: String(valueOf(rec, "Transaction ID", "ID") || ""), date, action, transfer_kind: "", ticker: String(valueOf(rec, "Symbol") || "").trim(), name: desc, asset_class: "", currency: cur, quantity: 0, price: 0, gross_amount: amount, fees: 0, taxes: action === "TAX" ? amount : 0, cash_delta: amount, notes: `IBKR ${section}`, imported_at: new Date().toISOString() });
        }
      }
    }
    if (!transactions.length) warnings.push("No IBKR transactions recognised. Export an Activity Flex Query CSV with Trades and Cash Transactions sections.");
    return { broker: "IBKR", transactions, warnings };
  }

  async function parseXlsx(arrayBuffer) {
    const entries = await unzip(arrayBuffer);
    const sharedStrings = entries["xl/sharedStrings.xml"] ? parseSharedStrings(new TextDecoder("utf-8").decode(entries["xl/sharedStrings.xml"])) : [];
    const names = Object.keys(entries).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) throw new Error("This XLSX file has no worksheets.");
    return { sheets: names.map(n => parseWorksheet(new TextDecoder("utf-8").decode(entries[n]), sharedStrings)) };
  }
  function parseSharedStrings(text) { const doc = new DOMParser().parseFromString(text, "application/xml"); return Array.from(doc.getElementsByTagName("si")).map(si => Array.from(si.getElementsByTagName("t")).map(t => t.textContent || "").join("")); }
  function parseWorksheet(text, sharedStrings) {
    const doc = new DOMParser().parseFromString(text, "application/xml"); const out = [];
    for (const row of Array.from(doc.getElementsByTagName("row"))) {
      const cells = [];
      for (const c of Array.from(row.getElementsByTagName("c"))) {
        const ref = c.getAttribute("r") || ""; const idx = columnIndex(ref.replace(/[0-9]/g, "")); const typ = c.getAttribute("t") || "";
        let v = "";
        if (typ === "inlineStr") { const t = c.getElementsByTagName("t")[0]; v = t ? t.textContent || "" : ""; }
        else { const ve = c.getElementsByTagName("v")[0]; v = ve ? ve.textContent || "" : ""; if (typ === "s") v = sharedStrings[Number(v)] || ""; else if (v !== "" && !Number.isNaN(Number(v))) v = Number(v); }
        cells[idx] = v;
      }
      out.push(cells);
    }
    return out;
  }
  function columnIndex(col) { let n = 0; for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return Math.max(0, n - 1); }
  async function unzip(arrayBuffer) {
    const data = new Uint8Array(arrayBuffer); const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let eocd = -1; const min = Math.max(0, view.byteLength - 0xffff - 22);
    for (let i = view.byteLength - 22; i >= min; i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("Invalid zip/xlsx file (no end-of-central-directory).");
    const total = view.getUint16(eocd + 10, true); const cdOffset = view.getUint32(eocd + 16, true);
    const entries = {}; let ptr = cdOffset;
    for (let i = 0; i < total; i++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) throw new Error("Invalid zip central directory.");
      const compression = view.getUint16(ptr + 10, true), compressedSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true), extraLen = view.getUint16(ptr + 30, true), commentLen = view.getUint16(ptr + 32, true), localOffset = view.getUint32(ptr + 42, true);
      const name = new TextDecoder("utf-8").decode(data.slice(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith("/")) continue;
      if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`Invalid local header for ${name}.`);
      const lNameLen = view.getUint16(localOffset + 26, true), lExtraLen = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + lNameLen + lExtraLen; const compressed = data.slice(start, start + compressedSize);
      entries[name] = compression === 0 ? compressed : compression === 8 ? await inflateRaw(compressed) : (() => { throw new Error(`Unsupported zip compression ${compression} for ${name}.`); })();
    }
    return entries;
  }
  async function inflateRaw(bytes) {
    // ZIP entries use raw DEFLATE streams. Some browsers expose DecompressionStream
    // but either do not support "deflate-raw" or can hang when "deflate" is fed
    // raw ZIP data. Use a small built-in inflater first so XTB/XLSX imports are
    // reliable and do not get stuck on "Reading ...".
    try { return inflateRawPure(bytes); }
    catch (pureErr) {
      if (typeof DecompressionStream === "undefined") throw pureErr;
      try {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Browser decompression timed out.")), 8000));
        return new Uint8Array(await Promise.race([new Response(stream).arrayBuffer(), timeout]));
      } catch (_) {
        throw pureErr;
      }
    }
  }

  function inflateRawPure(input) {
    const data = input instanceof Uint8Array ? input : new Uint8Array(input);
    let bitPos = 0;
    const out = [];
    const lenBase = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
    const lenExtra = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    const distBase = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
    const distExtra = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];

    function needBits(n) { if (bitPos + n > data.length * 8) throw new Error("Unexpected end of deflate stream."); }
    function readBit() { needBits(1); const b = (data[bitPos >> 3] >> (bitPos & 7)) & 1; bitPos++; return b; }
    function readBits(n) { let v = 0; for (let i = 0; i < n; i++) v |= readBit() << i; return v; }
    function alignByte() { bitPos = (bitPos + 7) & ~7; }
    function reverseBits(code, len) { let r = 0; for (let i = 0; i < len; i++) { r = (r << 1) | (code & 1); code >>= 1; } return r; }
    function makeTree(lengths) {
      let maxLen = 0; for (const l of lengths) if (l > maxLen) maxLen = l;
      const blCount = new Array(maxLen + 1).fill(0);
      for (const l of lengths) if (l) blCount[l]++;
      const nextCode = new Array(maxLen + 1).fill(0);
      let code = 0;
      for (let bits = 1; bits <= maxLen; bits++) { code = (code + (blCount[bits - 1] || 0)) << 1; nextCode[bits] = code; }
      const maps = Array.from({ length: maxLen + 1 }, () => new Map());
      for (let sym = 0; sym < lengths.length; sym++) {
        const len = lengths[sym]; if (!len) continue;
        const c = nextCode[len]++;
        maps[len].set(reverseBits(c, len), sym);
      }
      return { maps, maxLen };
    }
    function decode(tree) {
      let code = 0;
      for (let len = 1; len <= tree.maxLen; len++) {
        code |= readBit() << (len - 1);
        const sym = tree.maps[len].get(code);
        if (sym !== undefined) return sym;
      }
      throw new Error("Invalid deflate Huffman code.");
    }
    function fixedTrees() {
      const lit = new Array(288).fill(0);
      for (let i = 0; i <= 143; i++) lit[i] = 8;
      for (let i = 144; i <= 255; i++) lit[i] = 9;
      for (let i = 256; i <= 279; i++) lit[i] = 7;
      for (let i = 280; i <= 287; i++) lit[i] = 8;
      return { lit: makeTree(lit), dist: makeTree(new Array(32).fill(5)) };
    }
    function dynamicTrees() {
      const hlit = readBits(5) + 257, hdist = readBits(5) + 1, hclen = readBits(4) + 4;
      const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
      const clen = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) clen[order[i]] = readBits(3);
      const clenTree = makeTree(clen);
      const lengths = [];
      while (lengths.length < hlit + hdist) {
        const sym = decode(clenTree);
        if (sym <= 15) lengths.push(sym);
        else if (sym === 16) {
          if (!lengths.length) throw new Error("Invalid repeat in deflate code lengths.");
          const repeat = readBits(2) + 3, prev = lengths[lengths.length - 1];
          for (let i = 0; i < repeat; i++) lengths.push(prev);
        } else if (sym === 17) {
          const repeat = readBits(3) + 3;
          for (let i = 0; i < repeat; i++) lengths.push(0);
        } else if (sym === 18) {
          const repeat = readBits(7) + 11;
          for (let i = 0; i < repeat; i++) lengths.push(0);
        } else throw new Error("Invalid deflate code-length symbol.");
      }
      return { lit: makeTree(lengths.slice(0, hlit)), dist: makeTree(lengths.slice(hlit, hlit + hdist)) };
    }
    function copyStored() {
      alignByte();
      if ((bitPos >> 3) + 4 > data.length) throw new Error("Invalid stored deflate block.");
      const p = bitPos >> 3;
      const len = data[p] | (data[p + 1] << 8);
      const nlen = data[p + 2] | (data[p + 3] << 8);
      if (((len ^ nlen) & 0xffff) !== 0xffff) throw new Error("Invalid stored deflate block length.");
      bitPos += 32;
      const start = bitPos >> 3;
      if (start + len > data.length) throw new Error("Stored deflate block overruns input.");
      for (let i = 0; i < len; i++) out.push(data[start + i]);
      bitPos += len * 8;
    }
    function decodeCompressed(trees) {
      while (true) {
        const sym = decode(trees.lit);
        if (sym < 256) out.push(sym);
        else if (sym === 256) break;
        else if (sym <= 285) {
          const li = sym - 257;
          let length = lenBase[li] + (lenExtra[li] ? readBits(lenExtra[li]) : 0);
          const dsym = decode(trees.dist);
          if (dsym >= distBase.length) throw new Error("Invalid deflate distance symbol.");
          const dist = distBase[dsym] + (distExtra[dsym] ? readBits(distExtra[dsym]) : 0);
          if (dist <= 0 || dist > out.length) throw new Error("Invalid deflate back-reference distance.");
          for (let i = 0; i < length; i++) out.push(out[out.length - dist]);
        } else throw new Error("Invalid deflate literal/length symbol.");
      }
    }

    let final = 0, guard = 0;
    do {
      if (++guard > 100000) throw new Error("Deflate stream did not terminate.");
      final = readBits(1);
      const type = readBits(2);
      if (type === 0) copyStored();
      else if (type === 1) decodeCompressed(fixedTrees());
      else if (type === 2) decodeCompressed(dynamicTrees());
      else throw new Error("Unsupported reserved deflate block type.");
    } while (!final);
    return new Uint8Array(out);
  }
  function parseCsv(text) {
    const rows = []; let row = [], field = "", q = false;
    for (let i = 0; i < text.length; i++) { const ch = text[i]; if (q) { if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += ch; } else { if (ch === '"') q = true; else if (ch === ",") { row.push(field); field = ""; } else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; } else if (ch !== "\r") field += ch; } }
    row.push(field); if (row.some(x => x !== "")) rows.push(row);
    return rows;
  }
  function csvToObjects(rows) { if (!rows.length) return []; const header = rows[0].map(h => String(h || "").trim()); return rows.slice(1).filter(r => r.some(v => String(v || "").trim() !== "")).map(r => { const o = {}; header.forEach((h, i) => { if (h) o[h] = r[i] || ""; }); return o; }); }

  // ===========================================================================
  // 7. CHARTS (hand-rolled SVG, tooltips, legend colours match series, toggles)
  // ===========================================================================
  const CHART_COLORS = ["blue", "green", "amber", "purple", "teal", "red", "gray"];
  function colorClass(c, i = 0) { const x = String(c || "").toLowerCase(); return CHART_COLORS.includes(x) ? `c-${x}` : `c-${CHART_COLORS[i % CHART_COLORS.length]}`; }
  function fmtSeriesVal(v, s, opt) {
    const n = num(v, NaN); if (!Number.isFinite(n)) return "—";
    if (s.format === "percent" || s.suffix === "%") return `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
    if (s.format === "money" || s.currency || opt.currency) return fmtMoney(n, s.currency || opt.currency || "");
    return compactNumber(n);
  }
  // Track which series are hidden per chart (by chart id).
  const hiddenSeries = {};
  function chartShell(el, series, opt, kind) {
    const id = el.id;
    hiddenSeries[id] = hiddenSeries[id] || new Set();
    const legend = series.map((s, i) => `<button type="button" class="legend-item ${hiddenSeries[id].has(s.key) ? "off" : ""}" data-chart-toggle="${esc(id)}" data-series-key="${esc(s.key)}"><i class="series-dot ${colorClass(s.color, i)}"></i>${esc(s.label)}</button>`).join("");
    return `<div class="chart-legend">${legend}</div><div class="chart-help">${esc(opt.help || "Hover or tap the plot to read exact values.")}</div><div class="chart-hover-line"></div><div class="chart-tooltip" role="status"></div>`;
  }
  function positionTooltip(el, x, y, html) {
    const tip = el.querySelector(".chart-tooltip"), line = el.querySelector(".chart-hover-line"); if (!tip) return;
    tip.innerHTML = html; tip.style.display = "block"; if (line) { line.style.display = "block"; line.style.left = `${x}px`; }
    const rect = el.getBoundingClientRect(); const tipW = 230;
    tip.style.left = `${Math.min(Math.max(8, x + 14), Math.max(8, rect.width - tipW - 10))}px`;
    tip.style.top = `${Math.max(8, y + 8)}px`;
  }
  function chooseXTicks(rows, count) { if (!rows.length) return []; const out = []; const step = Math.max(1, Math.floor((rows.length - 1) / Math.max(1, count - 1))); for (let i = 0; i < rows.length; i += step) out.push({ index: i, label: shortDateLabel(rows[i].date || rows[i].label) }); if (out.length && out[out.length - 1].index !== rows.length - 1) out.push({ index: rows.length - 1, label: shortDateLabel(rows[rows.length - 1].date || rows[rows.length - 1].label) }); return out; }

  function drawLineChart(targetId, rows, allSeries, opt = {}) {
    const el = byId(targetId); if (!el) return;
    if (!rows || !rows.length) { el.innerHTML = emptyState("📈", "Nothing to plot yet", opt.empty || "Build analytics to see this chart."); return; }
    hiddenSeries[targetId] = hiddenSeries[targetId] || new Set();
    const series = allSeries.filter(s => !hiddenSeries[targetId].has(s.key));
    const W = 920, H = el.classList.contains("tall") ? 340 : 270, pad = { l: 60, r: 18, t: 18, b: 40 };
    let vals = []; for (const s of series) for (const r of rows) { const v = num(r[s.key], NaN); if (Number.isFinite(v)) vals.push(v); }
    let body = "";
    if (!vals.length) { body = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="chart-empty-text">All series hidden</text>`; }
    let minY = opt.minY != null ? opt.minY : (vals.length ? Math.min(...vals) : 0);
    let maxY = opt.maxY != null ? opt.maxY : (vals.length ? Math.max(...vals) : 1);
    if (opt.forceZero && minY > 0) minY = 0;
    if (minY === maxY) { minY -= 1; maxY += 1; }
    const span = maxY - minY; minY -= span * 0.06; maxY += span * 0.06;
    const x = i => pad.l + (rows.length === 1 ? 0 : i * (W - pad.l - pad.r) / (rows.length - 1));
    const y = v => pad.t + (maxY - v) * (H - pad.t - pad.b) / (maxY - minY);
    const yTicks = [0, .25, .5, .75, 1].map(t => minY + (maxY - minY) * t);
    const xTicks = chooseXTicks(rows, 5);
    const paths = series.map((s, si) => {
      const cls = colorClass(s.color, allSeries.indexOf(s));
      let d = "", started = false;
      rows.forEach((r, i) => { const v = num(r[s.key], NaN); if (!Number.isFinite(v)) { return; } d += `${started ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)} `; started = true; });
      return `<path class="chart-line ${cls}" d="${d}" fill="none" />`;
    }).join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(series.map(s => s.label).join(", "))}">
      <g class="chart-grid">${yTicks.map(v => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>`).join("")}</g>
      <g class="chart-axis">${yTicks.map(v => `<text x="${pad.l - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(compactNumber(v))}</text>`).join("")}${xTicks.map(t => `<text x="${x(t.index).toFixed(1)}" y="${H - 12}" text-anchor="middle">${esc(t.label)}</text>`).join("")}</g>
      ${paths}${body}
    </svg>${chartShell(el, allSeries, opt, "line")}`;
    const svg = el.querySelector("svg");
    const show = ev => {
      const r = svg.getBoundingClientRect(); const er = el.getBoundingClientRect();
      const vx = (ev.clientX - r.left) / Math.max(1, r.width) * W;
      const ratio = clamp((vx - pad.l) / Math.max(1, W - pad.l - pad.r), 0, 1);
      const idx = clamp(Math.round(ratio * (rows.length - 1)), 0, rows.length - 1);
      const row = rows[idx];
      const xCss = r.left - er.left + (x(idx) / W) * r.width;
      const lines = series.map((s, i) => `<div><i class="series-dot ${colorClass(s.color, allSeries.indexOf(s))}"></i> ${esc(s.label)}: <strong>${esc(fmtSeriesVal(row[s.key], s, opt))}</strong></div>`).join("");
      positionTooltip(el, xCss, (y(num(row[series[0] ? series[0].key : allSeries[0].key], 0)) / H) * r.height, `<strong>${esc(shortDateLabel(row.date || row.label))}</strong>${lines}`);
      if (opt.onPoint) el.dataset.hoverIndex = idx;
    };
    svg.addEventListener("mousemove", show);
    svg.addEventListener("touchstart", e => { if (e.touches[0]) show(e.touches[0]); }, { passive: true });
    svg.addEventListener("touchmove", e => { if (e.touches[0]) show(e.touches[0]); }, { passive: true });
    svg.addEventListener("mouseleave", () => { const t = el.querySelector(".chart-tooltip"), l = el.querySelector(".chart-hover-line"); if (t) t.style.display = "none"; if (l) l.style.display = "none"; });
    if (opt.onPoint) svg.addEventListener("click", () => { const i = num(el.dataset.hoverIndex, -1); if (i >= 0) opt.onPoint(rows[i]); });
  }

  function drawBarChart(targetId, rows, allSeries, opt = {}) {
    const el = byId(targetId); if (!el) return;
    if (!rows || !rows.length) { el.innerHTML = emptyState("📊", "Nothing to plot yet", opt.empty || "Build analytics to see this chart."); return; }
    hiddenSeries[targetId] = hiddenSeries[targetId] || new Set();
    const series = allSeries.filter(s => !hiddenSeries[targetId].has(s.key));
    const W = 920, H = 260, pad = { l: 60, r: 18, t: 18, b: 42 };
    const vals = []; for (const r of rows) for (const s of series) vals.push(num(r[s.key]) * (s.sign || 1));
    const maxAbs = Math.max(1, ...vals.map(v => Math.abs(v)));
    const y = v => pad.t + (maxAbs - v) * (H - pad.t - pad.b) / (maxAbs * 2);
    const zero = y(0); const groupW = (W - pad.l - pad.r) / rows.length;
    const barW = Math.max(2, Math.min(20, groupW / (Math.max(1, series.length) + 0.8)));
    const yTicks = [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs];
    const bars = rows.map((r, i) => series.map((s) => {
      const raw = num(r[s.key]); const v = raw * (s.sign || 1);
      const bx = pad.l + i * groupW + (groupW - barW * series.length) / 2 + series.indexOf(s) * barW;
      const by = Math.min(zero, y(v)); const h = Math.max(1, Math.abs(y(v) - zero));
      const cls = colorClass(s.color || (v >= 0 ? "green" : "red"), allSeries.indexOf(s));
      return `<rect class="chart-bar ${cls}" data-label="${esc(r.label || r.date || "")}" data-series="${esc(s.label)}" data-value="${esc(fmtSeriesVal(Math.abs(raw), s, opt))}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}"><title>${esc(r.label || r.date || "")} — ${esc(s.label)}: ${esc(fmtSeriesVal(Math.abs(raw), s, opt))}</title></rect>`;
    }).join("")).join("");
    const xTicks = chooseXTicks(rows.map((r, i) => ({ ...r, date: r.label, __i: i })), 6);
    const x = i => pad.l + i * groupW + groupW / 2;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Bar chart">
      <g class="chart-grid">${yTicks.map(v => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>`).join("")}</g>
      <line class="chart-zero" x1="${pad.l}" x2="${W - pad.r}" y1="${zero.toFixed(1)}" y2="${zero.toFixed(1)}"/>
      <g class="chart-axis">${yTicks.map(v => `<text x="${pad.l - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(compactNumber(v))}</text>`).join("")}${xTicks.map(t => `<text x="${x(t.index).toFixed(1)}" y="${H - 12}" text-anchor="middle">${esc(t.label)}</text>`).join("")}</g>
      ${bars}
    </svg>${chartShell(el, allSeries, opt, "bar")}`;
    el.querySelectorAll(".chart-bar").forEach(bar => {
      const show = () => { const b = bar.getBoundingClientRect(), r = el.getBoundingClientRect(); positionTooltip(el, b.left - r.left + b.width / 2, b.top - r.top, `<strong>${esc(bar.dataset.label)}</strong><div><i class="series-dot ${esc((bar.className.baseVal || "").split(" ").find(c => c.startsWith("c-")) || "c-blue")}"></i> ${esc(bar.dataset.series)}: <strong>${esc(bar.dataset.value)}</strong></div>`); };
      bar.addEventListener("mouseenter", show); bar.addEventListener("mousemove", show);
      bar.addEventListener("mouseleave", () => { const t = el.querySelector(".chart-tooltip"), l = el.querySelector(".chart-hover-line"); if (t) t.style.display = "none"; if (l) l.style.display = "none"; });
    });
  }

  function drawWaterfall(targetId, items, base) {
    const el = byId(targetId); if (!el) return;
    if (!items || !items.length) { el.innerHTML = emptyState("💧", "No breakdown yet", "Build analytics first."); return; }
    const W = 920, H = 260, pad = { l: 60, r: 18, t: 18, b: 56 };
    const maxAbs = Math.max(1, ...items.map(r => Math.abs(num(r.value))));
    const y = v => pad.t + (maxAbs - v) * (H - pad.t - pad.b) / (maxAbs * 2);
    const zero = y(0), groupW = (W - pad.l - pad.r) / items.length, barW = Math.min(80, groupW * 0.55);
    const bars = items.map((r, i) => {
      const v = num(r.value), bx = pad.l + i * groupW + (groupW - barW) / 2, by = Math.min(zero, y(v)), h = Math.max(1, Math.abs(y(v) - zero));
      const cls = colorClass(v >= 0 ? "green" : "red");
      return `<rect class="chart-bar ${cls}" data-label="${esc(r.label)}" data-series="Effect" data-value="${esc(fmtSignedMoney(v, base))}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}"><title>${esc(r.label)}: ${esc(fmtSignedMoney(v, base))}</title></rect><text class="wf-label" x="${(bx + barW / 2).toFixed(1)}" y="${H - 16}" text-anchor="middle">${esc(r.label)}</text>`;
    }).join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><g class="chart-grid"><line x1="${pad.l}" x2="${W - pad.r}" y1="${y(maxAbs).toFixed(1)}" y2="${y(maxAbs).toFixed(1)}"/><line x1="${pad.l}" x2="${W - pad.r}" y1="${y(-maxAbs).toFixed(1)}" y2="${y(-maxAbs).toFixed(1)}"/></g><line class="chart-zero" x1="${pad.l}" x2="${W - pad.r}" y1="${zero.toFixed(1)}" y2="${zero.toFixed(1)}"/>${bars}<g class="chart-axis"><text x="${pad.l - 8}" y="${(y(maxAbs) + 4).toFixed(1)}" text-anchor="end">${esc(compactNumber(maxAbs))}</text><text x="${pad.l - 8}" y="${(y(-maxAbs) + 4).toFixed(1)}" text-anchor="end">${esc(compactNumber(-maxAbs))}</text></g></svg><div class="chart-legend"><span class="legend-item"><i class="series-dot c-green"></i>Adds value</span><span class="legend-item"><i class="series-dot c-red"></i>Reduces value</span></div><div class="chart-help">How the selected period's value change splits into contributions, market/FX movement, dividends and taxes.</div><div class="chart-hover-line"></div><div class="chart-tooltip"></div>`;
    el.querySelectorAll(".chart-bar").forEach(bar => { const show = () => { const b = bar.getBoundingClientRect(), r = el.getBoundingClientRect(); positionTooltip(el, b.left - r.left + b.width / 2, b.top - r.top, `<strong>${esc(bar.dataset.label)}</strong><div>${esc(bar.dataset.value)}</div>`); }; bar.addEventListener("mouseenter", show); bar.addEventListener("mouseleave", () => { const t = el.querySelector(".chart-tooltip"); if (t) t.style.display = "none"; const l = el.querySelector(".chart-hover-line"); if (l) l.style.display = "none"; }); });
  }

  // Horizontal "actual vs target" / allocation bars.
  function allocBars(targetId, allocation, base, opt = {}) {
    const el = byId(targetId); if (!el) return;
    const entries = Object.entries(allocation || {}).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((s, [, v]) => s + num(v), 0);
    if (!entries.length) { el.innerHTML = `<p class="muted">No data yet.</p>`; return; }
    el.innerHTML = entries.map(([name, value]) => {
      const pct = total ? num(value) / total : 0;
      return `<div class="bar-row"><div class="bar-top"><span>${esc(opt.label ? opt.label(name) : name)}</span><span class="muted">${fmtMoney0(value, base)} · ${fmtPct(pct)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${(pct * 100).toFixed(1)}%"></div></div></div>`;
    }).join("");
  }
  // Actual-vs-target paired bars.
  function targetBars(targetId, rows, base) {
    const el = byId(targetId); if (!el) return;
    if (!rows.length) { el.innerHTML = `<p class="muted">No targets set yet.</p>`; return; }
    const scaleMax = Math.max(0.05, ...rows.map(r => Math.max(num(r.currentW), num(r.targetW))));
    el.innerHTML = `<div class="target-scale-note">All rows use the same scale in this card. Blue is what you own now; the black marker is your target.</div>` + rows.map(r => {
      const cur = clamp(r.currentW, 0, 1), tgt = clamp(r.targetW, 0, 1);
      const curPct = clamp(cur / scaleMax, 0, 1) * 100;
      const tgtPct = clamp(tgt / scaleMax, 0, 1) * 100;
      const status = tgt <= 0 && cur > 0.001 ? "avoid" : (cur > tgt + 0.005 ? "over" : (cur < tgt - 0.005 ? "under" : "ok"));
      const caption = status === "avoid" ? "Not in your target plan — hold/sell only if intentional"
        : status === "over" ? "Above target — do not add new money now"
        : status === "under" ? "Below target — eligible for new money"
        : "Close to target";
      return `<div class="bar-row dual target-row ${status}"><div class="bar-top"><span>${esc(r.label)} ${roleTag(r.role)}</span><span class="muted">now ${fmtPct(cur)} · target ${fmtPct(tgt)}</span></div>
        <div class="bar-track dual" aria-label="${esc(r.label)} current ${fmtPct(cur)} target ${fmtPct(tgt)}"><div class="bar-fill cur" style="width:${curPct.toFixed(1)}%"></div>${tgt > 0 ? `<div class="bar-target" style="left:${tgtPct.toFixed(1)}%" title="target ${fmtPct(tgt)}"></div>` : ""}</div>
        <div class="bar-caption ${status}">${caption}</div></div>`;
    }).join("");
  }

  // ===========================================================================
  // 8. EXPLAIN CHIPS + DATA MODAL
  // ===========================================================================
  const METRIC_EXPLAIN = {
    portfolio_value: { what: "What everything is worth today: all holdings plus cash, converted into your base currency.", why: "It is the single number that tells you the current size of your portfolio.", how: "Each holding = quantity × latest price, converted via FX. Cash is added directly. Missing prices fall back to cost." },
    net_contributed: { what: "Your own money in the portfolio: deposits minus withdrawals.", why: "Separating contributions from growth is the only way to know if investments actually worked.", how: "Sum of deposit rows minus withdrawal rows. Internal transfers and FX conversions are not counted as contributions." },
    investment_gain: { what: "How much your investments grew after removing the money you put in or took out.", why: "This is the honest headline for performance — adding money does not count as a gain.", how: "Portfolio value minus net contributed. Includes unrealized gains, realized gains, dividends and fees." },
    twr: { what: "Time-weighted return: performance that ignores the timing of your deposits and withdrawals.", why: "It is the fairest way to compare your strategy against a fund or benchmark.", how: "Daily returns are chained together (compounded). Days with very large same-day cash flows are skipped to avoid artificial spikes." },
    mwr: { what: "Money-weighted return: the return you personally experienced, accounting for when you added or removed money.", why: "It reflects your lived result, including the effect of buying more before a rise or fall.", how: "An internal rate of return (IRR) solved across all your cash flows and the current value. Annualised." },
    realized: { what: "Profit or loss from positions you have actually sold.", why: "Realized P/L is what matters for tax and for reviewing closed trades.", how: "When imported from XTB's Closed Positions sheet this is broker-exact; otherwise it is estimated with average cost." },
    unrealized: { what: "Profit or loss on positions you still hold, on paper.", why: "It shows how current holdings are doing before you sell anything.", how: "Current market value minus cost basis for each open holding." },
    drawdown: { what: "How far the portfolio has fallen from a previous high point.", why: "It is a simple gut-check of the worst dip you would have lived through.", how: "For each day, value divided by the highest value seen so far, minus one. Closer to zero is better." },
    dietz: { what: "Modified Dietz is a practical return estimate for a period with deposits and withdrawals.", why: "It is easier to compute than a perfect money-weighted return and usually good enough for a quick review.", how: "It compares gain against average capital invested, giving less weight to money that arrived late in the period." },
    rolling: { what: "Rolling returns answer: ‘how did the portfolio do over the latest 1, 3 or 12 months?’", why: "They smooth daily noise and show whether recent performance is improving or weakening.", how: "Firefolio compares today’s time-weighted index with the value 30, 91 or 365 days earlier." },
    monthly: { what: "Best/worst month shows the strongest and weakest calendar month in the available data.", why: "It makes volatility more concrete than a single annual percentage.", how: "Daily time-weighted returns are chained inside each month." },
    core: { what: "The share of your portfolio in explicit core ETFs (VWCE, FWIA, AVWS, V80A).", why: "A strong, boring core is the foundation of a calm long-term plan.", how: "Sum of core holdings ÷ total open holdings. Core is matched by ticker, never guessed from a fund name." },
    fire_progress: { what: "How close your portfolio is to the simple FIRE target in Settings.", why: "A motivating progress bar — but the real plan lives in your dedicated FIRE app.", how: "Portfolio value ÷ (annual spending ÷ safe withdrawal rate)." },
  };
  function explainChip(metricKey, dataKey) {
    const m = METRIC_EXPLAIN[metricKey]; if (!m) return "";
    const showData = dataKey ? `<button type="button" class="link-btn" data-show-data="${esc(dataKey)}">Show the data behind this →</button>` : "";
    return `<details class="explain"><summary>What this means</summary><div class="explain-body"><p><strong>What this means.</strong> ${esc(m.what)}</p><p><strong>Why it matters.</strong> ${esc(m.why)}</p><p><strong>How it is calculated.</strong> ${esc(m.how)}</p>${showData}</div></details>`;
  }

  function openModal(title, html) {
    const root = byId("modal");
    root.innerHTML = `<div class="modal-backdrop" data-close-modal></div><div class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close-modal aria-label="Close">✕</button></div><div class="modal-body">${html}</div></div>`;
    root.classList.add("open");
    const closeBtn = root.querySelector(".icon-btn"); if (closeBtn) closeBtn.focus();
  }
  function closeModal() { const root = byId("modal"); root.classList.remove("open"); root.innerHTML = ""; }

  // ===========================================================================
  // 9. SHARED STATE + DERIVED MODEL
  // ===========================================================================
  let STATE = null;            // { settings, transactions, prices, aliases, fx, portfolio, recon, behaviour, quality, recs, plan }
  let aliasWorkingRows = null; // editable copy for the ticker table

  function getBrokerCashMap() { try { return JSON.parse(localStorage.getItem(LS_BROKERCASH) || "{}"); } catch (_) { return {}; } }
  function lsSet(key) { try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch (_) { return new Set(); } }
  function lsSaveSet(key, set) { localStorage.setItem(key, JSON.stringify(Array.from(set))); }
  function isSnoozed(id) { const s = lsSet(LS_SNOOZED); for (const v of s) { const [rid, until] = String(v).split("@"); if (rid === id && Number(until) > Date.now()) return true; } return false; }
  function activeRecs() { const dismissed = lsSet(LS_DISMISSED); return (STATE.recs || []).filter(r => !dismissed.has(r.id) && !isSnoozed(r.id)); }


  async function repairKnownPriceUnitRows(priceRows) {
    let changed = false;
    const rows = (priceRows || []).map(r => ({ ...r }));
    for (const r of rows) {
      const ticker = String(r.ticker || "").toUpperCase();
      const currency = String(r.currency || "").toUpperCase();
      const price = num(r.price);
      // Older Firefolio builds could store WISE.L as GBP 900+ instead of GBP 9+.
      // WISE ordinary shares are quoted in London pence by Yahoo; the PHP API now normalises it,
      // but this self-heals old browser cache rows so the Doctor does not keep shouting.
      if (ticker === "WISE.UK" && currency === "GBP" && price > 100) {
        r.price = price * 0.01;
        r.source = String(r.source || "") + "+unit-repair";
        r.note = "Auto-repaired old WISE GBp/pence cached price by dividing by 100.";
        changed = true;
        try { await idbPut("prices", r); } catch (_) { }
      }
    }
    return changed ? rows : priceRows;
  }

  async function loadState() {
    const [settings, transactions, prices, aliasRows, fx] = await Promise.all([
      getSettings(), idbGetAll("transactions"), idbGetAll("prices"), idbGetAll("aliases"), idbGetAll("fx_rates"),
    ]);
    const aliasSource = aliasRows.length ? aliasRows : Object.entries(DEFAULT_ALIAS_LIBRARY).map(([t, v]) => ({ ticker: t, ...v, target_weight: STARTER_TARGET_WEIGHTS[t] ?? null }));
    const repairedPrices = await repairKnownPriceUnitRows(prices);
    const portfolio = computePortfolio(transactions, repairedPrices, aliasSource, fx, settings);
    const recon = cashReconciliation(transactions, fx, portfolio.base_currency, getBrokerCashMap());
    const end = todayISO();
    const dates = transactions.map(t => dateKey(t.date)).filter(Boolean).sort();
    const start = dates.length ? shiftDate(end, { months: -12 }) : end;
    const behaviour = transactions.length ? classifyTradingBehaviour(transactions, portfolio.base_currency, fx, start, end, portfolio.base_holdings_value) : null;
    const quality = computeDataQuality(portfolio, transactions, prices, aliasSource, fx, recon);
    const plan = computeRebalancePlan(portfolio, aliasSource, num(settings.monthly_contribution, 500));
    const recs = buildRecommendations(portfolio, quality, aliasSource, behaviour, plan);
    STATE = { settings, transactions, prices: repairedPrices, aliases: aliasSource, alias_rows_saved: aliasRows, fx, portfolio, recon, behaviour, quality, plan, recs };
    return STATE;
  }

  function metricCard(label, value, opts = {}) {
    return `<div class="metric ${opts.cls || ""}">
      <div class="metric-label">${esc(label)}</div>
      <div class="metric-value ${opts.valueClass || ""}">${value}</div>
      ${opts.sub ? `<div class="metric-sub">${opts.sub}</div>` : ""}
      ${opts.explain ? explainChip(opts.explain, opts.dataKey) : ""}
    </div>`;
  }
  function pctOf(part, whole) { return whole ? part / whole : 0; }
  function coreRatio(p) { const open = p.open_holdings.filter(h => num(h.market_value_base) > 0); const total = open.reduce((s, h) => s + num(h.market_value_base), 0); const core = open.filter(h => h.is_core).reduce((s, h) => s + num(h.market_value_base), 0); return { total, core, ratio: total ? core / total : 0 }; }
  function coreTargetRatio(p) { const t = (p.aliases || []).filter(a => isCoreRole(a.role, a.ticker) && num(a.target_weight) > 0).reduce((s, a) => s + num(a.target_weight), 0); const all = (p.aliases || []).reduce((s, a) => s + num(a.target_weight, 0), 0); return all ? t / all : 0; }
  function hasData() { return STATE && STATE.transaction_count !== 0 && STATE.transactions.length > 0; }

  function onboarding() {
    const haveTx = STATE.transactions.length > 0;
    const havePrices = STATE.prices.length > 0;
    const haveAliases = STATE.alias_rows_saved.length > 0;
    const haveTargets = (STATE.aliases || []).some(a => num(a.target_weight) > 0);
    const haveAnalytics = !!analyticsCache;
    const step = (done, label, action) => `<li class="${done ? "done" : ""}"><span class="check">${done ? "✓" : "○"}</span> ${esc(label)} ${!done && action ? `<button class="link-btn" data-nav="${action}">Go →</button>` : ""}</li>`;
    return `<div class="card onboarding"><h3>Getting started</h3><ol class="checklist">
      ${step(haveTx, "Import your XTB statements", "data")}
      ${step(havePrices, "Update prices through the finance API", "data")}
      ${step(haveAliases, "Review the ticker table (classes, roles, targets)", "data")}
      ${step(haveTargets, "Set target weights so rebalancing works", "data")}
      ${step(haveAnalytics, "Build analytics to unlock charts and returns", "analytics")}
    </ol></div>`;
  }

  // ===========================================================================
  // 10. PAGE — DASHBOARD
  // ===========================================================================
  const CONF_LABEL = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };
  function recCard(r) {
    return `<div class="rec sev-${esc(r.severity)}">
      <div class="rec-head"><span class="sev sev-${esc(r.severity)}">${esc(r.severity)}</span><h3>${esc(r.title)}</h3><span class="spacer"></span><span class="chip-mini">${esc(CONF_LABEL[r.confidence] || r.confidence)}</span></div>
      <div class="rec-body">
        <p><strong>Why this came up.</strong> ${esc(r.why)}</p>
        ${r.support ? `<p class="muted"><strong>What's behind it.</strong> ${esc(r.support)}</p>` : ""}
        <p><strong>Suggested action.</strong> ${esc(r.action)}</p>
        ${r.ignore ? `<p class="muted"><strong>If you ignore it.</strong> ${esc(r.ignore)}</p>` : ""}
      </div>
      <div class="rec-actions">
        <button class="btn small" data-nav="${esc(r.tab)}">Open ${esc(r.tab)} →</button>
        <button class="btn small ghost" data-snooze-rec="${esc(r.id)}">Snooze 30 days</button>
        <button class="btn small ghost" data-dismiss-rec="${esc(r.id)}">Dismiss</button>
      </div>
    </div>`;
  }
  function recommendationsSection() {
    const recs = activeRecs();
    if (!recs.length) return `<section class="card"><div class="card-head"><h3>Recommendations</h3></div><p class="muted ok">✓ Nothing needs your attention right now. Nicely done.</p></section>`;
    return `<section class="card"><div class="card-head"><h3>Recommendations <span class="count">${recs.length}</span></h3><p class="muted">A calm coach, not an alarm — dismiss or snooze anything that doesn't apply to you.</p></div>${recs.map(recCard).join("")}</section>`;
  }

  async function renderDashboard() {
    const p = STATE.portfolio, base = p.base_currency;
    if (!STATE.transactions.length) {
      return `<header class="page-head"><h1>Dashboard</h1><p class="lede">Your calm portfolio control room.</p></header>
        ${emptyState("📥", "No portfolio data yet", "Import your XTB account statements to begin. Everything stays in your browser.", `<button class="btn primary" data-nav="data">Import XTB data</button>`)}
        ${onboarding()}`;
    }
    const cr = coreRatio(p), crT = coreTargetRatio(p);
    const last = analyticsCache && analyticsCache.series.length ? analyticsCache.series[analyticsCache.series.length - 1] : null;
    const netContributed = last ? last.net_invested : null;
    const investGain = last ? last.value - last.net_invested : null;
    const simpleReturn = netContributed ? investGain / netContributed : null;
    const top3 = activeRecs().slice(0, 3);
    const valueChart = analyticsCache ? `<div class="card"><div class="card-head"><h3>Portfolio value vs the money you put in</h3><p class="muted">The gap between the two lines is your investment gain.</p></div><div id="dash-value-chart" class="chart"></div></div>` : `<div class="card prompt"><h3>Unlock charts</h3><p class="muted">Build analytics to chart value, gain and returns over time.</p><button class="btn" data-nav="analytics">Go to Analytics →</button></div>`;
    return `
      <header class="page-head"><h1>Dashboard</h1><p class="lede">A quick read on what you own and how it is doing.</p></header>
      <section class="metric-grid">
        ${metricCard("Portfolio value", fmtMoney0(p.net_worth_base, base), { explain: "portfolio_value", dataKey: "holdings", sub: `${fmtMoney0(p.base_holdings_value, base)} invested · ${fmtMoney0(p.base_cash, base)} cash` })}
        ${metricCard("Money you contributed", netContributed == null ? "Build analytics" : fmtMoney0(netContributed, base), { explain: "net_contributed", dataKey: "contributions", valueClass: netContributed == null ? "muted small" : "" })}
        ${metricCard("Investment gain", investGain == null ? "—" : fmtSignedMoney(investGain, base), { explain: "investment_gain", dataKey: "gain", valueClass: investGain == null ? "muted small" : plClass(investGain), sub: simpleReturn == null ? "" : `about ${fmtSignedPct(simpleReturn)} on the money you put in` })}
        ${metricCard("Core ETF share", fmtPct(cr.ratio), { explain: "core", dataKey: "core", valueClass: cr.ratio < crT - 0.05 ? "warn" : "", sub: crT ? `target about ${fmtPct(crT)}` : "set a target" })}
      </section>
      <section class="cols-2">
        <div class="card">
          <div class="card-head"><h3>FIRE progress</h3><p class="muted">A motivational gauge — the full plan lives in your FIRE app.</p></div>
          <div class="fire-gauge"><div class="fire-fill" style="width:${(p.fire_progress * 100).toFixed(1)}%"></div></div>
          <p class="fire-caption">${fmtPct(p.fire_progress)} of ${fmtMoney0(p.fire_target, base)}${p.months_to_fire != null ? ` · about ${Math.floor(p.months_to_fire / 12)}y ${p.months_to_fire % 12}m at current pace` : ""}</p>
          ${explainChip("fire_progress")}
        </div>
        <div class="card">
          <div class="card-head"><h3>Top 3 actions</h3><p class="muted">From your recommendations.</p></div>
          ${top3.length ? `<ol class="action-list">${top3.map(r => `<li><span class="sev sev-${r.severity}"></span><div><strong>${esc(r.title)}</strong><p class="muted">${esc(r.action)}</p><button class="link-btn" data-nav="${r.tab}">Open ${esc(r.tab)} →</button></div></li>`).join("")}</ol>` : `<p class="muted">Nothing urgent. Nicely done.</p>`}
        </div>
      </section>
      ${valueChart}
      <section class="cols-2">
        <div class="card"><div class="card-head"><h3>Where your money sits</h3></div><div id="dash-role"></div></div>
        <div class="card"><div class="card-head"><h3>Biggest holdings</h3></div><div id="dash-top"></div></div>
      </section>
      ${recommendationsSection()}`;
  }
  function afterDashboard() {
    if (!STATE.transactions.length) return;
    const p = STATE.portfolio, base = p.base_currency;
    const roleAlloc = {}; for (const [k, v] of Object.entries(p.role_allocation)) roleAlloc[roleLabel(k)] = v;
    allocBars("dash-role", roleAlloc, base);
    const top = p.open_holdings.slice(0, 6).reduce((o, h) => (o[h.ticker] = num(h.market_value_base), o), {});
    allocBars("dash-top", top, base);
    if (analyticsCache) drawValueChart("dash-value-chart");
  }
  function drawValueChart(id) {
    const s = analyticsCache.series, base = analyticsCache.base;
    drawLineChart(id, s, [
      { key: "value", label: "Portfolio value", color: "blue", format: "money", currency: base },
      { key: "net_invested", label: "Money you put in", color: "gray", format: "money", currency: base },
    ], { forceZero: true, currency: base, help: "Blue is total value; grey is your net contributions. Gap = investment gain.", onPoint: row => showDayDrilldown(row) });
  }
  function showDayDrilldown(row) {
    const base = STATE.portfolio.base_currency;
    const txs = STATE.transactions.filter(t => dateKey(t.date) === row.date && t.action !== "CLOSE_LOT");
    const rows = txs.length ? txs.map(t => `<tr><td>${esc(t.action)}</td><td>${esc(t.ticker || "—")}</td><td class="num">${t.quantity ? fmtNumber(t.quantity) : "—"}</td><td class="num">${fmtMoney(t.cash_delta, t.currency)}</td></tr>`).join("") : emptyRow(4, "No transactions on this day.");
    openModal(shortDateLabel(row.date), `<p class="muted">Value ${fmtMoney(row.value, base)} · contributions to date ${fmtMoney(row.net_invested, base)} · gain ${fmtSignedMoney(row.value - row.net_invested, base)}.</p><div class="table-wrap"><table><thead><tr><th>Action</th><th>Ticker</th><th class="num">Qty</th><th class="num">Cash</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  }

  // ===========================================================================
  // 11. PAGE — REVIEW (beginner monthly review)
  // ===========================================================================
  function reviewModel() {
    const p = STATE.portfolio, base = p.base_currency;
    const series = analyticsCache ? analyticsCache.series : null;
    let monthKey = null, monthRows = null;
    if (series && series.length) {
      monthKey = series[series.length - 1].date.slice(0, 7);
      monthRows = series.filter(r => r.date.slice(0, 7) === monthKey);
    }
    const startVal = monthRows && monthRows.length ? (monthRows[0].value - monthRows[0].external_flow) : null;
    const endVal = monthRows && monthRows.length ? monthRows[monthRows.length - 1].value : p.net_worth_base;
    const contributed = monthRows ? monthRows.reduce((s, r) => s + Math.max(0, r.external_flow), 0) : null;
    const withdrew = monthRows ? monthRows.reduce((s, r) => s + Math.max(0, -r.external_flow), 0) : null;
    const gain = startVal != null ? endVal - startVal - (contributed - withdrew) : null;
    const monthReturn = monthRows ? compoundReturns(monthRows.map(r => r.daily_return)) : null;
    const sold = monthRows ? monthRows.reduce((s, r) => s + num(r.sold), 0) : 0;
    const bought = monthRows ? monthRows.reduce((s, r) => s + num(r.bought), 0) : 0;
    return { base, monthKey, monthLabel: monthKey ? monthLabel(monthKey) : null, startVal, endVal, contributed, withdrew, gain, monthReturn, sold, bought };
  }
  async function renderReview() {
    const p = STATE.portfolio, base = p.base_currency;
    if (!STATE.transactions.length) return `<header class="page-head"><h1>Monthly review</h1></header>${emptyState("🧾", "Nothing to review yet", "Import data, then come back for a plain-English monthly summary.", `<button class="btn primary" data-nav="data">Import data</button>`)}`;
    const m = reviewModel();
    const cr = coreRatio(p), crT = coreTargetRatio(p);
    const beh = STATE.behaviour;
    const plan = computeRebalancePlan(p, STATE.aliases, num(STATE.settings.monthly_contribution, 500));
    const top3 = activeRecs().slice(0, 3);
    const needAnalytics = !analyticsCache;

    const salesNote = !beh ? "" : beh.highSelling
      ? (beh.kind === "subaccount-cleanup" || beh.kind === "restructuring"
        ? `Large sales were detected, but they look like <strong>account restructuring</strong>, not churn — ${esc(beh.reasons[0] || "")}`
        : beh.kind === "cashing-out" ? `A meaningful amount left the account this period (${fmtMoney0(beh.netWithdrawals, base)} net withdrawals).`
          : `Selling activity was high and not clearly re-invested — worth a second look before the next sale.`)
      : "No unusual selling — trading was calm.";

    const review = `This month my portfolio is worth ${fmtMoney0(p.net_worth_base, base)}.\n` +
      (m.contributed != null ? `I contributed ${fmtMoney0(m.contributed, base)}${m.withdrew ? ` and withdrew ${fmtMoney0(m.withdrew, base)}` : ""}.\n` : "") +
      (m.gain != null ? `Investment gain this month was ${fmtSignedMoney(m.gain, base)} (${fmtSignedPct(m.monthReturn)}).\n` : "") +
      `Core allocation is ${fmtPct(cr.ratio)}${crT ? ` versus a target near ${fmtPct(crT)}` : ""}.\n` +
      (beh && beh.highSelling ? `On trading: ${beh.kind === "subaccount-cleanup" || beh.kind === "restructuring" ? "the large sales look like restructuring, not churn" : "selling was high this period"}.\n` : "") +
      (plan.valid && plan.rows.length ? `Next suggested action: put the next ${fmtMoney0(plan.contribution, base)} toward ${plan.rows.slice(0, 3).map(r => r.ticker).join(", ")}.` : `Next suggested action: set target weights so rebalancing can guide new money.`);

    return `
      <header class="page-head"><h1>Monthly review</h1><p class="lede">${m.monthLabel ? `Your ${esc(m.monthLabel)} review` : "A calm summary of where things stand"} — in plain language.</p></header>
      ${needAnalytics ? `<div class="banner info">Build analytics to fill in this month's contributions, gain and return. <button class="btn small" data-nav="analytics">Build analytics →</button></div>` : ""}
      <section class="metric-grid">
        ${metricCard("Portfolio value", fmtMoney0(p.net_worth_base, base), { explain: "portfolio_value" })}
        ${metricCard("Contributed this month", m.contributed == null ? "Build analytics" : fmtMoney0(m.contributed, base), { valueClass: m.contributed == null ? "muted small" : "", sub: m.withdrew ? `withdrew ${fmtMoney0(m.withdrew, base)}` : "" })}
        ${metricCard("Investment gain this month", m.gain == null ? "—" : fmtSignedMoney(m.gain, base), { valueClass: m.gain == null ? "muted small" : plClass(m.gain), sub: m.monthReturn == null ? "" : `${fmtSignedPct(m.monthReturn)} this month`, explain: "investment_gain" })}
        ${metricCard("Core vs target", `${fmtPct(cr.ratio)}`, { valueClass: cr.ratio < crT - 0.05 ? "warn" : "ok", sub: crT ? `target ${fmtPct(crT)}` : "no target set", explain: "core" })}
      </section>
      <section class="cols-2">
        <div class="card"><div class="card-head"><h3>What this means in plain terms</h3></div>
          <p>Your investments ${m.gain == null ? "are tracked here once analytics are built" : m.gain >= 0 ? "grew" : "fell"} ${m.gain == null ? "" : `by ${fmtSignedMoney(m.gain, base)} this month, separate from any money you added`}. ${m.monthReturn != null ? `That is a ${fmtSignedPct(m.monthReturn)} move on what you held.` : ""}</p>
          <p><strong>Are you following your plan?</strong> Your explicit core ETFs (VWCE, FWIA, AVWS) are ${fmtPct(cr.ratio)} of holdings${crT ? `, versus your target near ${fmtPct(crT)}` : ""}. ${cr.ratio < crT - 0.05 ? "Core is a little light — favour it with new money." : "That is broadly in line with your plan."}</p>
          <p><strong>Recent sales.</strong> ${salesNote}</p>
        </div>
        <div class="card"><div class="card-head"><h3>Your next contribution</h3><p class="muted">Rebalance with new money instead of selling.</p></div>
          ${plan.valid && plan.rows.length ? `<p>For the next <strong>${fmtMoney0(plan.contribution, base)}</strong>:</p><ol class="buy-list">${plan.rows.slice(0, 5).map((r, i) => `<li><span>${i + 1}. ${esc(r.ticker)} ${roleTag(r.role)}</span><strong>${fmtMoney0(r.suggested_buy, base)}</strong></li>`).join("")}</ol>${plan.avoid.length ? `<p class="muted">Avoid adding to: ${esc(plan.avoid.slice(0, 6).join(", "))}.</p>` : ""}<button class="btn small" data-nav="allocation">Open full planner →</button>` : `<p class="muted">Set target weights in the ticker table to get specific buy suggestions.</p><button class="btn small" data-nav="data">Edit ticker table →</button>`}
        </div>
      </section>
      <section class="card"><div class="card-head"><h3>Top 3 actions</h3></div>
        ${top3.length ? `<ol class="action-list">${top3.map(r => `<li><span class="sev sev-${r.severity}"></span><div><strong>${esc(r.title)}</strong><p class="muted">${esc(r.why)}</p><p>${esc(r.action)}</p></div></li>`).join("")}</ol>` : `<p class="muted">Nothing pressing this month.</p>`}
      </section>
      <section class="card"><div class="card-head"><h3>Copyable review</h3><p class="muted">Paste into your journal or notes.</p></div>
        <textarea class="copy-area" id="review-text" rows="9" readonly>${esc(review)}</textarea>
        <button class="btn small" data-copy-target="review-text">Copy review</button>
      </section>`;
  }

  // ===========================================================================
  // 12. PAGE — HOLDINGS
  // ===========================================================================
  async function renderHoldings() {
    const p = STATE.portfolio, base = p.base_currency;
    if (!STATE.transactions.length) return `<header class="page-head"><h1>Holdings</h1></header>${emptyState("📦", "No holdings yet", "Import data to see what you own.", `<button class="btn primary" data-nav="data">Import data</button>`)}`;
    const showClosed = String(STATE.settings.show_closed_positions) === "true";
    const list = showClosed ? p.holdings : p.open_holdings;
    const total = p.open_holdings.reduce((s, h) => s + num(h.market_value_base), 0);
    const rows = list.map(h => {
      const w = pctOf(num(h.market_value_base), total);
      const realized = h.realized_pl_reported != null ? h.realized_pl_reported : h.realized_pl;
      return `<tr data-ticker="${esc(h.ticker)}">
        <td ${sv(h.ticker)}><button class="link-btn strong" data-holding="${esc(h.ticker)}">${esc(h.ticker)}</button><div class="sub muted">${esc(h.name || h.asset_class || "")}</div></td>
        <td ${sv(h.role)}>${roleTag(h.role)}</td>
        <td class="num" ${sv(h.quantity)}>${fmtNumber(h.quantity)}</td>
        <td class="num" ${sv(h.avg_cost)}>${h.avg_cost ? fmtMoney(h.avg_cost, h.currency) : "—"}</td>
        <td class="num" ${sv(h.last_price)}>${h.last_price == null ? `<span class="warn">no price</span>` : fmtMoney(h.last_price, h.currency)}</td>
        <td class="num" ${sv(h.market_value_base)}>${h.market_value_base == null ? "—" : fmtMoney0(h.market_value_base, base)}</td>
        <td class="num ${plClass(h.unrealized_pl)}" ${sv(h.unrealized_pct)}>${h.unrealized_pct == null ? "—" : fmtSignedPct(h.unrealized_pct)}</td>
        <td class="num ${plClass(realized)}" ${sv(realized)}>${realized ? fmtSignedMoney(realized, base) : "—"}</td>
        <td class="num" ${sv(w)}>${fmtPct(w)}</td>
      </tr>`;
    }).join("");
    return `
      <header class="page-head"><h1>Holdings</h1><p class="lede">What you own right now, largest first.</p></header>
      <div class="toolbar">
        <input type="search" id="holdings-search" class="input" placeholder="Search ticker or name…" data-filter-table="holdings-table">
        <label class="checkbox"><input type="checkbox" data-action="toggle-closed" ${showClosed ? "checked" : ""}> Show fully closed positions</label>
        <span class="spacer"></span>
        <span class="muted">${p.open_holdings.length} open holdings · ${fmtMoney0(total, base)}</span>
      </div>
      <div class="card table-card"><div class="table-wrap"><table class="sortable" id="holdings-table">
        <thead><tr><th data-sort>Ticker</th><th data-sort>Role</th><th class="num" data-sort>Quantity</th><th class="num" data-sort>Avg cost</th><th class="num" data-sort>Last price</th><th class="num" data-sort>Value (${esc(base)})</th><th class="num" data-sort>Unrealized</th><th class="num" data-sort>Realized</th><th class="num" data-sort>Weight</th></tr></thead>
        <tbody>${rows || emptyRow(9, "No holdings.")}</tbody>
      </table></div></div>
      <p class="footnote">Realized P/L shows broker-exact figures where XTB's Closed Positions sheet was imported; otherwise it is an average-cost estimate. Not tax advice.</p>`;
  }
  function holdingDrilldown(ticker) {
    const base = STATE.portfolio.base_currency;
    const h = STATE.portfolio.holdings.find(x => x.ticker === ticker);
    const txs = STATE.transactions.filter(t => t.ticker === ticker).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const rows = txs.map(t => `<tr><td>${esc(dateKey(t.date))}</td><td>${esc(t.action)}</td><td class="num">${t.quantity ? fmtNumber(t.quantity) : "—"}</td><td class="num">${t.price ? fmtMoney(t.price, t.currency) : "—"}</td><td class="num">${t.action === "CLOSE_LOT" ? fmtSignedMoney(t.realized_native, t.currency) + " P/L" : fmtMoney(t.cash_delta, t.currency)}</td></tr>`).join("");
    const head = h ? `<p class="muted">${esc(h.name || "")} · ${esc(h.asset_class || "Unclassified")} ${roleTag(h.role)}</p><p>Quantity ${fmtNumber(h.quantity)} · value ${h.market_value_base == null ? "—" : fmtMoney0(h.market_value_base, base)} · unrealized ${h.unrealized_pl == null ? "—" : fmtSignedMoney(h.unrealized_pl, base)}</p>` : "";
    openModal(`${ticker} — history`, `${head}<div class="table-wrap"><table><thead><tr><th>Date</th><th>Action</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Cash / P/L</th></tr></thead><tbody>${rows || emptyRow(5, "No transactions.")}</tbody></table></div>`);
  }

  // ===========================================================================
  // 13. PAGE — ALLOCATION
  // ===========================================================================
  async function renderAllocation() {
    const p = STATE.portfolio, base = p.base_currency;
    if (!p.open_holdings.length) return `<header class="page-head"><h1>Allocation</h1></header>${emptyState("🎯", "No allocation yet", "Import data and update prices to see allocation.", `<button class="btn primary" data-nav="data">Import data</button>`)}`;
    const open = p.open_holdings.filter(h => num(h.market_value_base) > 0);
    const total = open.reduce((s, h) => s + num(h.market_value_base), 0);

    // actual vs target by ticker
    const targetByTicker = new Map((p.aliases || []).filter(a => num(a.target_weight) > 0).map(a => [a.ticker, num(a.target_weight)]));
    const sumTargets = Array.from(targetByTicker.values()).reduce((s, v) => s + v, 0) || 1;
    const valByTicker = new Map(); for (const h of open) valByTicker.set(h.ticker, (valByTicker.get(h.ticker) || 0) + num(h.market_value_base));
    const tickerUniverse = Array.from(new Set([...valByTicker.keys(), ...targetByTicker.keys()]));
    const tickerRows = tickerUniverse.map(t => { const role = (p.aliases.find(a => a.ticker === t) || {}).role || ""; return { label: t, role, currentW: pctOf(valByTicker.get(t) || 0, total), targetW: (targetByTicker.get(t) || 0) / sumTargets, current_value: valByTicker.get(t) || 0 }; }).sort((a, b) => b.currentW - a.currentW);

    // overweight / underweight
    const drift = tickerRows.map(r => ({ ...r, diff: r.currentW - r.targetW })).filter(r => Math.abs(r.diff) > 0.005).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
    const over = drift.filter(d => d.diff > 0), under = drift.filter(d => d.diff < 0);

    // role split
    const roleAlloc = {}; for (const [k, v] of Object.entries(p.role_allocation)) roleAlloc[roleLabel(k)] = v;
    const tiny = open.filter(h => num(h.market_value_base) < Math.max(100, total * 0.005)).sort((a, b) => num(a.market_value_base) - num(b.market_value_base));
    const monthly = num(STATE.settings.monthly_contribution, 500);

    return `
      <header class="page-head"><h1>Allocation</h1><p class="lede">Where is your portfolio drifting away from the structure you actually want?</p></header>

      <section class="card"><div class="card-head"><h3>Next-money rebalancing planner</h3><p class="muted">Prefer buying the gaps to selling. Pick an amount:</p></div>
        <div class="chips" id="rebalance-chips">
          ${[["monthly", `Monthly (${fmtMoney0(monthly, base)})`], ["167", "167"], ["250", "250"], ["500", "500"], ["1000", "1000"], ["custom", "Custom"]].map(([v, l]) => `<button class="chip ${v === "monthly" ? "active" : ""}" data-rebalance="${v}">${esc(l)}</button>`).join("")}
          <input type="number" class="input small" id="rebalance-custom" placeholder="e.g. 750" min="0" step="10" style="display:none">
        </div>
        <div id="rebalance-result"></div>
      </section>

      <section class="cols-2">
        <div class="card"><div class="card-head"><h3>Actual vs target by ticker</h3><p class="muted">Blue = current weight. Black tick = target. Cash-like rows are not buy suggestions.</p></div><div id="alloc-ticker" class="bars"></div></div>
        <div class="card"><div class="card-head"><h3>By role</h3><p class="muted">Core / satellite / speculative / cash-like.</p></div><div id="alloc-role" class="bars"></div>${explainChip("core")}</div>
      </section>

      <section class="cols-3">
        <div class="card"><div class="card-head"><h3>By asset class</h3></div><div id="alloc-class" class="bars"></div></div>
        <div class="card"><div class="card-head"><h3>Currency exposure</h3></div><div id="alloc-currency" class="bars"></div></div>
        <div class="card"><div class="card-head"><h3>Region</h3></div><div id="alloc-region" class="bars"></div></div>
      </section>

      <section class="card"><div class="card-head"><h3>Theme / sector exposure</h3></div><div id="alloc-theme" class="bars"></div></section>

      <section class="cols-2">
        <div class="card"><div class="card-head"><h3>Most overweight</h3><p class="muted">Above target — steer new money away.</p></div>
          <div class="table-wrap"><table><thead><tr><th>Ticker</th><th class="num">Now</th><th class="num">Target</th><th class="num">Diff</th></tr></thead><tbody>${over.length ? over.slice(0, 8).map(d => `<tr><td>${esc(d.label)}</td><td class="num">${fmtPct(d.currentW)}</td><td class="num">${fmtPct(d.targetW)}</td><td class="num neg">+${fmtPct(d.diff)}</td></tr>`).join("") : emptyRow(4, "Nothing notably overweight.")}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h3>Most underweight</h3><p class="muted">Below target — good candidates for new money.</p></div>
          <div class="table-wrap"><table><thead><tr><th>Ticker</th><th class="num">Now</th><th class="num">Target</th><th class="num">Diff</th></tr></thead><tbody>${under.length ? under.slice(0, 8).map(d => `<tr><td>${esc(d.label)}</td><td class="num">${fmtPct(d.currentW)}</td><td class="num">${fmtPct(d.targetW)}</td><td class="num pos">${fmtPct(d.diff)}</td></tr>`).join("") : emptyRow(4, "Nothing notably underweight.")}</tbody></table></div></div>
      </section>

      <section class="card"><div class="card-head"><h3>Concentration & tiny positions</h3></div>
        <p>Largest position: <strong>${esc(open[0].ticker)}</strong> at ${fmtPct(pctOf(num(open[0].market_value_base), total))}. Top 5 = ${fmtPct(pctOf(open.slice(0, 5).reduce((s, h) => s + num(h.market_value_base), 0), total))} of holdings.</p>
        ${tiny.length ? `<p class="muted">${tiny.length} tiny positions (under ${fmtMoney0(Math.max(100, total * 0.005), base)}): ${esc(tiny.map(h => h.ticker).join(", "))}.</p>` : `<p class="muted">No dust-sized positions.</p>`}
      </section>`;
  }
  function afterAllocation() {
    const p = STATE.portfolio, base = p.base_currency;
    if (!p.open_holdings.length) return;
    const open = p.open_holdings.filter(h => num(h.market_value_base) > 0);
    const total = open.reduce((s, h) => s + num(h.market_value_base), 0);
    const targetByTicker = new Map((p.aliases || []).filter(a => num(a.target_weight) > 0).map(a => [a.ticker, num(a.target_weight)]));
    const sumTargets = Array.from(targetByTicker.values()).reduce((s, v) => s + v, 0) || 1;
    const valByTicker = new Map(); for (const h of open) valByTicker.set(h.ticker, (valByTicker.get(h.ticker) || 0) + num(h.market_value_base));
    const tickerRows = Array.from(new Set([...valByTicker.keys(), ...targetByTicker.keys()])).map(t => ({ label: t, role: (p.aliases.find(a => a.ticker === t) || {}).role || "", currentW: pctOf(valByTicker.get(t) || 0, total), targetW: (targetByTicker.get(t) || 0) / sumTargets })).sort((a, b) => Math.max(b.currentW, b.targetW) - Math.max(a.currentW, a.targetW)).slice(0, 16);
    targetBars("alloc-ticker", tickerRows, base);
    const roleAlloc = {}; for (const [k, v] of Object.entries(p.role_allocation)) roleAlloc[roleLabel(k)] = v;
    allocBars("alloc-role", roleAlloc, base);
    allocBars("alloc-class", p.allocation, base);
    allocBars("alloc-currency", p.currency_allocation, base);
    allocBars("alloc-region", p.region_allocation, base);
    allocBars("alloc-theme", p.theme_allocation, base);
    renderRebalance("monthly");
  }
  function renderRebalance(which) {
    const p = STATE.portfolio, base = p.base_currency;
    let amount = num(STATE.settings.monthly_contribution, 500);
    if (which === "custom") amount = num(byId("rebalance-custom") && byId("rebalance-custom").value, 0);
    else if (which !== "monthly") amount = num(which);
    const plan = computeRebalancePlan(p, STATE.aliases, amount);
    const box = byId("rebalance-result"); if (!box) return;
    if (!plan.targetCount) { box.innerHTML = `<div class="banner warn">No target weights set yet. Open the ticker table and set targets (they can be 0.48 or 48 for 48%).</div>`; return; }
    if (Math.abs(plan.sumTargets - 1) > 0.03) box.innerHTML = `<div class="banner info">Heads up: your target weights total ${fmtPct(plan.sumTargets)}. The plan still works but is clearer near 100%.</div>`; else box.innerHTML = ""; if (plan.cashlikeExcluded) box.innerHTML += `<div class="banner info">Cash-like targets such as ERNA are tracked in allocation, but excluded from buy suggestions because they are cash repositories rather than growth investments.</div>`;
    if (!plan.valid || amount <= 0) { box.innerHTML += `<p class="muted">Enter an amount above zero.</p>`; return; }
    box.innerHTML += `<p>For the next <strong>${fmtMoney0(plan.contribution, base)}</strong>, buy the biggest gaps:</p>
      <div class="table-wrap"><table><thead><tr><th>Buy</th><th>Why</th><th class="num">Amount</th><th class="num">Now → target</th></tr></thead>
      <tbody>${plan.rows.length ? plan.rows.map((r, i) => `<tr><td><strong>${i + 1}. ${esc(r.ticker)}</strong> ${roleTag(r.role)}</td><td class="muted">${esc(r.theme || "")} · below target</td><td class="num">${fmtMoney0(r.suggested_buy, base)}</td><td class="num">${fmtPct(r.current_weight)} → ${fmtPct(r.target_weight)}</td></tr>`).join("") : emptyRow(4, "Already close to target — nothing urgent to buy.")}</tbody></table></div>
      ${plan.avoid.length ? `<p class="avoid"><strong>Avoid adding to for now:</strong> ${esc(plan.avoid.slice(0, 8).join(", "))}.</p>` : ""}
      <p class="footnote">Suggestions move you toward target weights with new money only — no selling required. Approximate; round to tradeable amounts.</p>`;
  }

  // ===========================================================================
  // 14. PAGE — ANALYTICS
  // ===========================================================================
  async function renderAnalytics() {
    if (!STATE.transactions.length) return `<header class="page-head"><h1>Analytics</h1></header>${emptyState("📈", "No analytics yet", "Import data first, then build analytics here.", `<button class="btn primary" data-nav="data">Import data</button>`)}`;
    const base = STATE.portfolio.base_currency;
    if (!analyticsCache) {
      return `<header class="page-head"><h1>Analytics</h1><p class="lede">A trustworthy daily timeline of value, contributions and returns.</p></header>
        <div class="card prompt"><h3>Build analytics</h3><p class="muted">Firefolio fetches public price &amp; FX history through your PHP API and reconstructs a daily timeline. Your portfolio data never leaves the browser.</p>
        <button class="btn primary" data-action="build-analytics">Build analytics</button>
        <div id="analytics-progress" class="progress-note"></div></div>`;
    }
    const all = analyticsCache.series;
    const period = analyticsCache.period || "all";
    const rows = filterSeriesByPeriod(all, period);
    const first = rows[0], last = rows[rows.length - 1];
    const days = first && last ? Math.max(1, daysBetween(first.date, last.date)) : 1;
    const twr = compoundReturns(rows.map(r => r.daily_return));
    const twrAnn = annualizeReturn(twr, days);
    const mwr = xirr(rows);
    const dietz = modifiedDietz(rows);
    const dd = computeDrawdown(rows); const maxDd = Math.min(0, ...dd.map(r => r.drawdown));
    const monthly = computeMonthlyReturns(all);
    const best = monthly.slice().sort((a, b) => b.return - a.return)[0];
    const worst = monthly.slice().sort((a, b) => a.return - b.return)[0];
    const realizedReported = STATE.portfolio.realized_reported_base;
    const unrealized = STATE.portfolio.open_holdings.reduce((s, h) => s + (h.unrealized_pl == null ? 0 : num(h.unrealized_pl)) * (makeFxLookup(STATE.fx, base)(h.currency, base) || 0), 0);
    const inc = STATE.portfolio.income;
    const r1 = rollingReturn(all, 30), r3 = rollingReturn(all, 91), r12 = rollingReturn(all, 365);

    const periodOpts = [["all", "All time"], ["1y", "1 year"], ["ytd", "Year to date"], ["3m", "3 months"], ["1m", "1 month"]].map(([v, l]) => `<option value="${v}" ${v === period ? "selected" : ""}>${l}</option>`).join("");
    return `
      <header class="page-head"><h1>Analytics</h1><p class="lede">Daily timeline rebuilt from your transactions and public price history.</p></header>
      <div class="toolbar"><label>Period <select class="input" id="analytics-period" data-action="set-period">${periodOpts}</select></label><span class="spacer"></span><button class="btn small" data-action="build-analytics">Rebuild</button><span class="muted">${first ? shortDateLabel(first.date) : ""} → ${last ? shortDateLabel(last.date) : ""}</span></div>
      <section class="card calm-summary"><h3>Plain-English reading</h3><p>${last ? `Your portfolio ended at <strong>${fmtMoney0(last.value, base)}</strong>. After removing your own deposits and withdrawals, the estimated investment gain is <strong class="${plClass(last.value - last.net_invested)}">${fmtSignedMoney(last.value - last.net_invested, base)}</strong>. Time-weighted return is the cleanest comparison against funds; money-weighted return is your personal experience because it includes when you added money.` : "Build analytics to read this period."}</p>${STATE.behaviour && (STATE.behaviour.kind === "subaccount-cleanup" || STATE.behaviour.kind === "restructuring") ? `<p class="muted">Large sales are being treated as likely restructuring/subaccount cleanup: about ${fmtMoney0(STATE.behaviour.matchedRestructuringSold || 0, base)} appears quickly reinvested, so Firefolio de-emphasises it in churn-style insights.</p>` : ""}</section>

      <section class="metric-grid">
        ${metricCard("Time-weighted return", fmtSignedPct(twr), { explain: "twr", valueClass: plClass(twr), sub: twrAnn == null ? "Comparable fund-style return" : `${fmtSignedPct(twrAnn)} per year if this pace continued` })}
        ${metricCard("Money-weighted return", mwr == null ? "—" : `${fmtSignedPct(mwr)}<span class="unit"> /yr</span>`, { explain: "mwr", valueClass: plClass(mwr), sub: "Your personal return including timing" })}
        ${metricCard("Investment gain", last ? fmtSignedMoney(last.value - last.net_invested, base) : "—", { explain: "investment_gain", dataKey: "gain", valueClass: last ? plClass(last.value - last.net_invested) : "", sub: "Value minus your net contributions" })}
        ${metricCard("Worst dip from a high", fmtPct(maxDd), { explain: "drawdown", valueClass: "neg", sub: "Maximum drawdown" })}
      </section>
      <section class="metric-grid">
        ${metricCard("Realized profit/loss", fmtSignedMoney(realizedReported, base), { explain: "realized", dataKey: "realized", valueClass: plClass(realizedReported), sub: STATE.portfolio.has_reported_realized ? "closed trades from XTB" : "estimated closed trades" })}
        ${metricCard("Unrealized profit/loss", fmtSignedMoney(unrealized, base), { explain: "unrealized", valueClass: plClass(unrealized), sub: "open positions only" })}
        ${metricCard("Dividends received", fmtMoney0(inc.dividends, base), { sub: `taxes ${fmtMoney0(inc.taxes, base)} · interest ${fmtMoney0(inc.interest, base)}` })}
        ${metricCard("Approx. period return", dietz == null ? "—" : fmtSignedPct(dietz), { explain: "dietz", valueClass: plClass(dietz), sub: "Modified Dietz estimate" })}
      </section>
      <section class="metric-grid compact">
        ${metricCard("Latest 1-month return", r1 == null ? "—" : fmtSignedPct(r1), { explain: "rolling", valueClass: plClass(r1) })}
        ${metricCard("Latest 3-month return", r3 == null ? "—" : fmtSignedPct(r3), { explain: "rolling", valueClass: plClass(r3) })}
        ${metricCard("Latest 12-month return", r12 == null ? "—" : fmtSignedPct(r12), { explain: "rolling", valueClass: plClass(r12) })}
        ${metricCard("Best / worst month", best ? `${fmtSignedPct(best.return)} / ${fmtSignedPct(worst.return)}` : "—", { explain: "monthly", sub: best ? `${best.label} / ${worst.label}` : "" })}
      </section>

      <section class="card"><div class="card-head"><h3>Portfolio value vs money contributed</h3><p class="muted">The gap is your investment gain. Click a point to see that day's transactions.</p></div><div id="an-value" class="chart tall"></div></section>
      <section class="cols-2">
        <div class="card"><div class="card-head"><h3>Investment gain over time</h3><p class="muted">Value minus the money you put in.</p></div><div id="an-gain" class="chart"></div></div>
        <div class="card"><div class="card-head"><h3>Drawdown</h3><p class="muted">How far below the previous high, day by day.</p></div><div id="an-dd" class="chart"></div></div>
      </section>
      <section class="cols-2">
        <div class="card"><div class="card-head"><h3>Deposits vs withdrawals</h3><p class="muted">Money in (green) and out (red) each month.</p></div><div id="an-flows" class="chart"></div></div>
        <div class="card"><div class="card-head"><h3>Buys vs sells</h3><p class="muted">Trading activity each month.</p></div><div id="an-trades" class="chart"></div></div>
      </section>
      <section class="card"><div class="card-head"><h3>Monthly returns</h3><p class="muted">Each bar is one month's time-weighted return.</p></div><div id="an-monthly" class="chart"></div></section>
      <section class="card"><div class="card-head"><h3>What moved your portfolio</h3><p class="muted">Selected period split into contributions, market &amp; FX movement, dividends and taxes.</p></div><div id="an-waterfall" class="chart"></div></section>
      ${analyticsCache.warnings && analyticsCache.warnings.length ? `<div class="banner info"><strong>${analyticsCache.warnings.length} note(s) while building:</strong> ${esc(analyticsCache.warnings.slice(0, 4).join(" · "))}${analyticsCache.warnings.length > 4 ? " …" : ""}</div>` : ""}
      <p class="footnote">Returns are estimates for learning, not audited or tax figures. Days with very large same-day cash flows are skipped in the time-weighted calculation to avoid artificial spikes.</p>`;
  }
  function afterAnalytics() {
    if (!analyticsCache) return;
    const base = analyticsCache.base;
    const rows = filterSeriesByPeriod(analyticsCache.series, analyticsCache.period || "all");
    drawLineChart("an-value", rows, [
      { key: "value", label: "Portfolio value", color: "blue", format: "money", currency: base },
      { key: "net_invested", label: "Money contributed", color: "gray", format: "money", currency: base },
    ], { forceZero: true, currency: base, onPoint: showDayDrilldown });
    drawLineChart("an-gain", rows, [{ key: "invested_gain", label: "Investment gain", color: "green", format: "money", currency: base }], { currency: base });
    const dd = computeDrawdown(rows);
    drawLineChart("an-dd", dd, [{ key: "drawdown", label: "Drawdown", color: "red", format: "percent" }], { maxY: 0, currency: "" });
    const monthly = computeMonthlyReturns(analyticsCache.series);
    drawBarChart("an-flows", monthly.map(m => ({ label: m.label, deposits: 0, withdrawals: 0 })), [], {}); // placeholder replaced below
    // Build monthly flows from series
    const flowsByMonth = new Map();
    for (const r of analyticsCache.series) { const k = r.date.slice(0, 7); if (!flowsByMonth.has(k)) flowsByMonth.set(k, { label: monthLabel(k), deposits: 0, withdrawals: 0 }); const o = flowsByMonth.get(k); if (r.external_flow > 0) o.deposits += r.external_flow; else o.withdrawals += -r.external_flow; }
    drawBarChart("an-flows", Array.from(flowsByMonth.values()), [{ key: "deposits", label: "Deposits", color: "green", format: "money", currency: base }, { key: "withdrawals", label: "Withdrawals", color: "red", sign: -1, format: "money", currency: base }], { currency: base });
    drawBarChart("an-trades", monthly, [{ key: "bought", label: "Bought", color: "blue", format: "money", currency: base }, { key: "sold", label: "Sold", color: "amber", sign: -1, format: "money", currency: base }], { currency: base });
    drawBarChart("an-monthly", monthly, [{ key: "return", label: "Monthly return", color: "purple", format: "percent" }], {});
    // waterfall for selected period
    const first = rows[0], last = rows[rows.length - 1];
    if (first && last) {
      const contributions = rows.reduce((s, r) => s + r.external_flow, 0);
      const dividends = rows.reduce((s, r) => s + r.dividends, 0);
      const taxes = rows.reduce((s, r) => s + r.taxes, 0);
      const startV = first.value - first.external_flow;
      const totalChange = last.value - startV;
      const market = totalChange - contributions - dividends - taxes;
      drawWaterfall("an-waterfall", [
        { label: "Contributions", value: contributions },
        { label: "Market & FX", value: market },
        { label: "Dividends", value: dividends },
        { label: "Taxes", value: taxes },
      ], base);
    }
  }

  async function buildAnalytics() {
    const note = byId("analytics-progress");
    const setNote = t => { if (note) note.textContent = t; };
    try {
      setNote("Preparing…");
      const txs = STATE.transactions.filter(t => t.action !== "CLOSE_LOT");
      const traded = txs.filter(t => t.action === "BUY" || t.action === "SELL");
      const base = STATE.portfolio.base_currency;
      const dates = txs.map(t => dateKey(t.date)).filter(Boolean).sort();
      if (!dates.length) { toast("No dated transactions to analyse.", "error"); return; }
      const earliest = dates[0], end = todayISO();
      const years = Math.min(20, Math.max(1, Math.ceil(daysBetween(earliest, end) / 365) + 1));
      const aliasByTicker = new Map((STATE.aliases || []).map(a => [a.ticker, a]));
      const tickers = Array.from(new Set(traded.map(t => t.ticker).filter(Boolean)));
      const histories = new Map(); const warnings = []; const currencies = new Set();
      for (const t of txs) if (t.currency) currencies.add(String(t.currency).toUpperCase());
      let done = 0;
      for (const ticker of tickers) {
        const alias = aliasByTicker.get(ticker);
        const symbol = (alias && alias.price_symbol) || inferYahooSymbol(ticker);
        setNote(`Fetching prices ${++done}/${tickers.length}: ${ticker}…`);
        try { const h = await fetchHistory(STATE.settings, symbol, years); histories.set(ticker, { currency: h.currency || (alias && alias.price_currency) || "", cursor: makeCursor(h.bars) }); if (h.currency) currencies.add(h.currency.toUpperCase()); }
        catch (e) { warnings.push(`No price history for ${ticker} (${symbol}).`); }
      }
      const fxHistories = new Map();
      for (const cur of currencies) {
        if (cur === base) continue;
        setNote(`Fetching FX ${cur}→${base}…`);
        try { const f = await fetchFxHistory(STATE.settings, cur, base, years); fxHistories.set(`${cur}|${base}`, { cursor: makeCursor(f.bars) }); }
        catch (e) { warnings.push(`No FX history for ${cur}→${base}.`); }
      }
      setNote("Reconstructing daily timeline…");
      const timeline = reconstructTimeline({ txs, histories, fxHistories, base, settings: STATE.settings, earliest, end, warnings });
      timeline.period = "all";
      analyticsCache = timeline;
      toast(`Analytics built — ${timeline.series.length} days${warnings.length ? `, ${warnings.length} note(s)` : ""}.`);
      await renderPage("analytics");
    } catch (e) {
      console.error(e); toast(`Could not build analytics: ${e.message}`, "error"); setNote(`Error: ${e.message}`);
    }
  }

  // ===========================================================================
  // 15. PAGE — BENCHMARKS + counterfactuals
  // ===========================================================================
  const BENCHMARKS = [{ symbol: "FWIA.DE", label: "FWIA (All-World)", color: "teal" }, { symbol: "V60A.DE", label: "V60A (60/40)", color: "green" }, { symbol: "VWCE.DE", label: "VWCE (All-World)", color: "blue" }, { symbol: "V80A.DE", label: "V80A (80/20)", color: "amber" }, { symbol: "SPY", label: "S&P 500 (SPY)", color: "purple" }, { symbol: "QQQ", label: "Nasdaq 100 (QQQ)", color: "red" }];
  async function renderBenchmarks() {
    if (!STATE.transactions.length) return `<header class="page-head"><h1>Benchmarks</h1></header>${emptyState("⚖️", "No benchmarks yet", "Import data first.", `<button class="btn primary" data-nav="data">Import data</button>`)}`;
    if (!analyticsCache) return `<header class="page-head"><h1>Benchmarks</h1><p class="lede">How does your portfolio compare with simple index funds?</p></header><div class="banner info">Build analytics first so Firefolio has a daily timeline to compare. <button class="btn small" data-nav="analytics">Go to Analytics →</button></div>`;
    if (!benchmarkCache) return `<header class="page-head"><h1>Benchmarks</h1><p class="lede">How does your portfolio compare with simple index funds?</p></header>
      <div class="card prompt"><h3>Compare against benchmarks</h3><p class="muted">Fetches index history (VWCE, FWIA, V80A, SPY, QQQ) and plots growth of 100 over your investing period.</p><button class="btn primary" data-action="build-benchmarks">Build comparison</button><div id="bm-progress" class="progress-note"></div></div>`;
    const base = STATE.portfolio.base_currency;
    const bc = benchmarkCache;
    const tableRows = bc.summary.map(r => `<tr><td><i class="series-dot ${colorClass(r.color)}"></i> ${esc(r.label)}</td><td class="num ${plClass(r.totalReturn)}">${fmtSignedPct(r.totalReturn)}</td><td class="num ${plClass(r.annual)}">${r.annual == null ? "—" : fmtSignedPct(r.annual)}</td></tr>`).join("");
    return `
      <header class="page-head"><h1>Benchmarks</h1><p class="lede">Growth of 100 over your investing period — your portfolio vs simple indices.</p></header>
      <div class="toolbar"><button class="btn small" data-action="build-benchmarks">Rebuild</button><span class="muted">${bc.from ? shortDateLabel(bc.from) : ""} → ${bc.to ? shortDateLabel(bc.to) : ""}</span></div>
      <section class="card"><div class="card-head"><h3>Comparison</h3><p class="muted">Your time-weighted line vs each index, all starting at 100.</p></div><div id="bm-chart" class="chart tall"></div></section>
      <section class="card"><div class="card-head"><h3>Returns over the period</h3></div><div class="table-wrap"><table><thead><tr><th>Series</th><th class="num">Total</th><th class="num">Per year</th></tr></thead><tbody><tr class="you"><td><i class="series-dot c-red"></i> <strong>Your portfolio</strong></td><td class="num ${plClass(bc.portfolio.totalReturn)}">${fmtSignedPct(bc.portfolio.totalReturn)}</td><td class="num ${plClass(bc.portfolio.annual)}">${bc.portfolio.annual == null ? "—" : fmtSignedPct(bc.portfolio.annual)}</td></tr>${tableRows}</tbody></table></div></section>
      <section class="card"><div class="card-head"><h3>Behaviour lessons</h3><p class="muted">Plain-English “what if?” checks. These are approximate learning tools, not forecasts or advice.</p></div>
        <div class="counterfactual-help"><strong>How to read this:</strong> green means your actual path looks better than the comparison; red means the simple comparison would have been better; blue means context/diagnosis.</div>
        <div class="cf-grid">${bc.counterfactuals.map(renderCounterfactualCard).join("")}</div>
      </section>
      <p class="footnote">Benchmarks ignore your exact contribution timing when shown as “growth of 100”. Behaviour lessons use approximate timing and current holdings to make the lesson understandable, not tax/audit-ready.</p>`;
  }

  function renderCounterfactualCard(c) {
    const tone = c.tone || (num(c.delta) < 0 ? "bad" : num(c.delta) > 0 ? "good" : "info");
    const badge = c.badge ? `<span class="cf-badge ${tone}">${esc(c.badge)}</span>` : "";
    const details = c.assumption ? `<details class="cf-details"><summary>Assumptions</summary><p>${esc(c.assumption)}</p></details>` : "";
    const lesson = c.lesson ? `<p class="cf-lesson">${esc(c.lesson)}</p>` : "";
    const action = c.action && c.action.nav ? `<button class="btn small cf-action" data-nav="${esc(c.action.nav)}">${esc(c.action.label || "Open")}</button>` : "";
    return `<article class="cf-card ${tone}">${badge}<h4>${esc(c.title)}</h4><p class="muted">${esc(c.detail)}</p><p class="cf-value ${tone}">${esc(c.display)}</p>${lesson}${action}${details}</article>`;
  }

  function afterBenchmarks() {
    if (!benchmarkCache) return;
    const base = STATE.portfolio.base_currency;
    drawLineChart("bm-chart", benchmarkCache.chartRows, benchmarkCache.chartSeries, { currency: "", help: "Each line starts at 100 on the first day. Higher = more growth over the period." });
  }
  async function buildBenchmarks() {
    const note = byId("bm-progress"); const setNote = t => { if (note) note.textContent = t; };
    try {
      const base = STATE.portfolio.base_currency;
      const series = analyticsCache.series; if (!series.length) { toast("Build analytics first.", "error"); return; }
      const from = series[0].date, to = series[series.length - 1].date;
      const years = Math.min(20, Math.max(1, Math.ceil(daysBetween(from, to) / 365) + 1));
      // currencies for FX
      const fxHistories = new Map();
      const bmData = [];
      for (const b of BENCHMARKS) {
        setNote(`Fetching ${b.label}…`);
        try {
          const h = await fetchHistory(STATE.settings, b.symbol, years);
          let fx = null;
          if (h.currency && h.currency !== base) { if (!fxHistories.has(h.currency)) { try { fxHistories.set(h.currency, makeCursor((await fetchFxHistory(STATE.settings, h.currency, base, years)).bars)); } catch (_) { fxHistories.set(h.currency, null); } } fx = fxHistories.get(h.currency); }
          bmData.push({ ...b, currency: h.currency, cursor: makeCursor(h.bars), fx });
        } catch (e) { /* skip unavailable */ }
      }
      setNote("Aligning series…");
      // Build chart rows: for each day in series, growth of 100 for portfolio (twr_index) and each benchmark (price/firstPrice in base).
      const base0 = {};
      const chartRows = series.map((row, i) => {
        const out = { date: row.date };
        // portfolio: rebased twr index
        if (i === 0) base0.__port = row.twr_index || 1;
        out.portfolio = 100 * (row.twr_index || 1) / (base0.__port || 1);
        for (const b of bmData) {
          const px = closeAt(b.cursor, row.date);
          let val = px;
          if (px != null && b.fx) { const r = closeAt(b.fx, row.date); val = r ? px * r : null; }
          if (val != null) { if (base0[b.symbol] == null) base0[b.symbol] = val; out[b.symbol] = 100 * val / base0[b.symbol]; }
        }
        return out;
      });
      const chartSeries = [{ key: "portfolio", label: "Your portfolio", color: "red" }, ...bmData.map(b => ({ key: b.symbol, label: b.label, color: b.color }))];
      const days = Math.max(1, daysBetween(from, to));
      const lastRow = chartRows[chartRows.length - 1];
      const summary = bmData.map(b => { const tr = lastRow[b.symbol] != null ? lastRow[b.symbol] / 100 - 1 : null; return { label: b.label, color: b.color, totalReturn: tr, annual: annualizeReturn(tr, days) }; });
      const portTotal = lastRow.portfolio / 100 - 1;
      const portfolio = { totalReturn: portTotal, annual: annualizeReturn(portTotal, days) };

      // Counterfactuals
      const counterfactuals = buildCounterfactuals(bmData, base, days);
      benchmarkCache = { from, to, chartRows, chartSeries, summary, portfolio, counterfactuals };
      toast("Benchmark comparison ready.");
      await renderPage("benchmarks");
    } catch (e) { console.error(e); toast(`Could not build benchmarks: ${e.message}`, "error"); setNote(`Error: ${e.message}`); }
  }
  function buildOpenLotsForCounterfactuals(base) {
    const fx = makeFxLookup(STATE.fx, base);
    const lotsByTicker = new Map();
    const txs = [...STATE.transactions].filter(t => t.ticker && (t.action === "BUY" || t.action === "SELL")).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (const t of txs) {
      const ticker = String(t.ticker).toUpperCase();
      const qty = Math.abs(num(t.quantity));
      if (!(qty > 0)) continue;
      if (!lotsByTicker.has(ticker)) lotsByTicker.set(ticker, []);
      const lots = lotsByTicker.get(ticker);
      if (t.action === "BUY") {
        const rate = fx(t.currency, base) || 0;
        const costBase = Math.abs(num(t.cash_delta)) * rate;
        if (costBase > 0) lots.push({ ticker, date: dateKey(t.date), qty, costBase });
      } else if (t.action === "SELL") {
        let remaining = qty;
        while (remaining > 1e-10 && lots.length) {
          const lot = lots[0];
          const used = Math.min(lot.qty, remaining);
          const frac = used / lot.qty;
          lot.qty -= used;
          lot.costBase *= (1 - frac);
          remaining -= used;
          if (lot.qty <= 1e-10 || lot.costBase <= 0.005) lots.shift();
        }
      }
    }
    return lotsByTicker;
  }

  function valueLotsIfBenchmark(lots, benchmark) {
    if (!benchmark || !benchmark.cursor || !benchmark.cursor.bars.length) return { invested: 0, wouldBe: 0 };
    const cur = makeCursor(benchmark.cursor.bars);
    const latest = benchmark.cursor.bars[benchmark.cursor.bars.length - 1].close;
    let invested = 0, wouldBe = 0;
    for (const lot of lots) {
      const basis = closeAt(cur, lot.date);
      if (!(basis > 0) || !(latest > 0) || !(lot.costBase > 0)) continue;
      invested += lot.costBase;
      wouldBe += lot.costBase * latest / basis;
    }
    return { invested, wouldBe };
  }

  function buildCounterfactuals(bmData, base, days) {
    const p = STATE.portfolio;
    const benchBySymbol = new Map(bmData.map(b => [b.symbol, b]));
    const bench = (symbol) => benchBySymbol.get(symbol) || null;
    const fwia = bench("FWIA.DE") || bench("VWCE.DE") || bmData[0];
    const v60a = bench("V60A.DE") || bench("V80A.DE") || bmData[0];
    const out = [];

    // 1. Current open tactical holdings vs simple alternatives.
    // This deliberately uses open FIFO lots instead of gross historical buys, so XTB subaccount cleanup does not pollute the lesson.
    const lotsByTicker = buildOpenLotsForCounterfactuals(base);
    const tacticalHoldings = p.open_holdings.filter(h => !h.is_core && h.role !== "cashlike" && num(h.market_value_base) > 0);
    const tacticalLots = [];
    for (const h of tacticalHoldings) for (const lot of (lotsByTicker.get(h.ticker) || [])) tacticalLots.push(lot);
    const tacticalNow = tacticalHoldings.reduce((sum, h) => sum + num(h.market_value_base), 0);
    const fw = valueLotsIfBenchmark(tacticalLots, fwia);
    const v6 = valueLotsIfBenchmark(tacticalLots, v60a);
    if (fw.invested > 0 && fw.wouldBe > 0) {
      const delta = tacticalNow - fw.wouldBe;
      out.push({
        title: "Open tactical holdings vs FWIA",
        badge: "Learning check",
        tone: delta >= 0 ? "good" : "bad",
        detail: `Your current non-core, non-cash holdings are worth ${fmtMoney0(tacticalNow, base)}. If the still-open tactical lots had instead gone into FWIA at roughly the same times, they would be about ${fmtMoney0(fw.wouldBe, base)}.`,
        display: `${delta >= 0 ? "Ahead" : "Behind"} by ${fmtMoney0(Math.abs(delta), base)}`,
        lesson: delta >= 0 ? "So far, the tactical sleeve has beaten this broad core yardstick." : "So far, the broad core yardstick would have been simpler and higher.",
        assumption: `Uses open FIFO lots only, not every historical buy. Approximate cost basis tested: ${fmtMoney0(fw.invested, base)}.`,
        delta,
      });
    }
    if (v6.invested > 0 && v6.wouldBe > 0) {
      const delta = tacticalNow - v6.wouldBe;
      out.push({
        title: "Open tactical holdings vs V60A",
        badge: "Defensive benchmark",
        tone: delta >= 0 ? "good" : "bad",
        detail: `V60A is a calmer 60/40 benchmark. The same still-open tactical lots would be about ${fmtMoney0(v6.wouldBe, base)} in V60A.`,
        display: `${delta >= 0 ? "Ahead" : "Behind"} by ${fmtMoney0(Math.abs(delta), base)}`,
        lesson: delta >= 0 ? "Your tactical risk has paid more than the defensive yardstick so far." : "The calmer 60/40 yardstick would currently be ahead.",
        assumption: `Same open-lot method as the FWIA check. It is a behaviour review, not a precise backtest.`,
        delta,
      });
    }

    // 2. Sales/restructuring: show the diagnosis before any sale counterfactual.
    const behaviour = STATE.behaviour;
    const allSales = (analyticsCache.sale_events || []);
    const salesProceeds = allSales.reduce((sum, x) => sum + num(x.proceeds_base), 0);
    let effectiveProceeds = salesProceeds;
    if (behaviour && (behaviour.kind === "subaccount-cleanup" || behaviour.kind === "restructuring")) {
      effectiveProceeds = Math.max(0, salesProceeds - num(behaviour.matchedRestructuringSold));
      out.push({
        title: "Large sales mostly look like cleanup",
        badge: "Diagnosis",
        tone: "info",
        detail: `Firefolio matched ${fmtMoney0(num(behaviour.matchedRestructuringSold), base)} of sales with quick re-buys. It therefore does not treat the full ${fmtMoney0(salesProceeds, base)} as avoidable churn.`,
        display: `${fmtMoney0(effectiveProceeds, base)} effective sales`,
        lesson: effectiveProceeds < salesProceeds * 0.25 ? "Good: most of the scary-looking sales were probably subaccount migration, not behaviour drift." : "Some sales still look like true decisions and are worth reviewing.",
        assumption: "Matches sell and buy activity close together in time. It cannot know your intent, but it reduces false churn warnings.",
        delta: 0,
      });
    }
    if (effectiveProceeds > 50 && fwia) {
      let heldFwia = 0, remaining = effectiveProceeds;
      for (const s of allSales) {
        if (remaining <= 0) break;
        const use = Math.min(num(s.proceeds_base), remaining); remaining -= use;
        const cur = makeCursor(fwia.cursor.bars);
        const a = closeAt(cur, s.date);
        const z = fwia.cursor.bars[fwia.cursor.bars.length - 1].close;
        if (a && z) heldFwia += use * z / a;
      }
      const delta = heldFwia - effectiveProceeds;
      out.push({
        title: "Effective sales vs FWIA",
        badge: "Sale check",
        tone: Math.abs(delta) < 25 ? "info" : (delta > 0 ? "bad" : "good"),
        detail: `After filtering likely restructuring, the remaining sale proceeds are treated as real decision points. If those proceeds had sat in FWIA, they would be about ${fmtMoney0(heldFwia, base)} today.`,
        display: `${delta >= 0 ? "FWIA ahead by" : "Your sale ahead by"} ${fmtMoney0(Math.abs(delta), base)}`,
        lesson: Math.abs(delta) < 25 ? "This is too small to matter." : (delta > 0 ? "The sale decision lagged the simple core alternative." : "The sale decision avoided some downside or freed useful capital."),
        assumption: "Approximate because it compresses the filtered sales into effective sale proceeds.",
        delta: -delta,
      });
    }

    // 3. Tiny positions and target discipline.
    const total = p.open_holdings.reduce((sum, h) => sum + num(h.market_value_base), 0);
    const tinyThreshold = Math.max(100, total * 0.005);
    const tiny = p.open_holdings.filter(h => num(h.market_value_base) < tinyThreshold);
    const tinyVal = tiny.reduce((sum, h) => sum + num(h.market_value_base), 0);
    const tinyLots = [];
    for (const h of tiny) for (const lot of (lotsByTicker.get(h.ticker) || [])) tinyLots.push(lot);
    const tinyFw = valueLotsIfBenchmark(tinyLots, fwia);
    const hasTinyBenchmark = tinyFw.invested > 0 && tinyFw.wouldBe > 0;
    const tinyDelta = hasTinyBenchmark ? tinyVal - tinyFw.wouldBe : 0;
    out.push({
      title: "Tiny positions vs FWIA",
      badge: "Simplification",
      tone: hasTinyBenchmark && Math.abs(tinyDelta) > 25 ? (tinyDelta >= 0 ? "good" : "bad") : "info",
      detail: hasTinyBenchmark
        ? `${tiny.length} dust-sized positions are worth ${fmtMoney0(tinyVal, base)} today. If the still-open tiny lots had instead gone into FWIA at roughly the same buy dates, they would be about ${fmtMoney0(tinyFw.wouldBe, base)}.`
        : `${tiny.length} dust-sized positions hold about ${fmtMoney0(tinyVal, base)}. They probably do not change FIRE outcomes, but they add attention, tax lots and visual noise.`,
      display: hasTinyBenchmark ? `${tinyDelta >= 0 ? "Ahead" : "Behind"} by ${fmtMoney0(Math.abs(tinyDelta), base)} vs FWIA` : `${tiny.length} positions · ${fmtMoney0(tinyVal, base)}`,
      lesson: hasTinyBenchmark
        ? (Math.abs(tinyDelta) < 25 ? "The difference is tiny. The simplification argument matters more than the return difference." : (tinyDelta >= 0 ? "The tiny sleeve has done fine, but it still adds complexity relative to its size." : "A simple core fund would currently have done better and been simpler."))
        : "Mark intentional satellites as such; otherwise let new money go to core instead of creating new tiny lines.",
      assumption: `Tiny means under ${fmtMoney0(tinyThreshold, base)} in current value. Uses open FIFO lots only, so old subaccount cleanup should not distort it.`,
      delta: tinyDelta,
    });

    out.push({
      title: "Next contribution should follow your target",
      badge: "Planning rule",
      tone: "good",
      detail: "This card is a shortcut to the Allocation page. The planner there shows where the next monthly contribution should go, based on the target weights you set in the ticker table.",
      display: "Open the contribution planner",
      lesson: "Cash-like ERNA is tracked for allocation, but Firefolio should not suggest it as a growth investment buy.",
      assumption: "Uses your ticker target weights and excludes cash-like roles from buy suggestions.",
      action: { label: "Open Allocation planner →", nav: "allocation" },
      delta: 0,
    });
    return out;
  }

  // ===========================================================================
  // 16. PAGE — DOCTOR
  // ===========================================================================
  async function renderDoctor() {
    if (!STATE.transactions.length) return `<header class="page-head"><h1>Data Doctor</h1></header>${emptyState("🩺", "Nothing to check yet", "Import data to run health checks.", `<button class="btn primary" data-nav="data">Import data</button>`)}`;
    const q = STATE.quality, recon = STATE.recon, base = STATE.portfolio.base_currency;
    const needAction = q.issues.filter(i => i.action_needed);
    const harmless = q.issues.filter(i => !i.action_needed);
    const issueCard = (i) => `<div class="issue sev-${i.severity}"><div class="issue-head"><span class="sev sev-${i.severity}"></span><strong>${esc(i.title)}</strong><span class="chip-mini">${esc(i.area)}</span></div><p>${esc(i.detail)}</p><p class="fix"><strong>Fix:</strong> ${esc(i.fix)}</p></div>`;
    const brokerCash = getBrokerCashMap();
    const reconRows = recon.rows.map(c => {
      const key = `${c.broker}|${c.account}|${c.currency}`;
      return `<tr><td>${esc(c.account || c.broker)} <span class="muted">${esc(c.currency)}</span></td>
        <td class="num">${fmtMoney0(c.deposits, c.currency)}</td><td class="num">${fmtMoney0(c.withdrawals, c.currency)}</td>
        <td class="num">${fmtMoney0(c.buys + c.sells, c.currency)}</td><td class="num">${fmtMoney0(c.dividends + c.interest, c.currency)}</td>
        <td class="num">${fmtMoney0(c.taxes, c.currency)}</td><td class="num">${c.has_subaccount || c.has_fx ? fmtMoney0(c.sub_in + c.sub_out + c.fx_in + c.fx_out, c.currency) : "—"}</td>
        <td class="num strong">${fmtMoney(c.balance, c.currency)}</td>
        <td><input class="input mini" data-broker-cash="${esc(key)}" placeholder="broker bal." value="${c.expected_cash == null ? "" : esc(c.expected_cash)}"></td>
        <td class="num ${c.mismatch == null ? "" : Math.abs(c.mismatch) > 1 ? "neg" : "pos"}">${c.mismatch == null ? "—" : fmtSignedMoney(c.mismatch, c.currency)}</td></tr>`;
    }).join("");
    return `
      <header class="page-head"><h1>Data Doctor</h1><p class="lede">Real issues to fix, separated from harmless noise.</p></header>
      <section class="cols-2">
        <div class="card score-card"><div class="score-ring" style="--score:${q.score}"><span>${q.score}</span></div><div><h3>Data health</h3><p class="muted">${q.counts.critical} critical · ${q.counts.warning} warnings · ${q.counts.info} info</p><p class="muted">${q.open_holdings} holdings · ${q.price_count} prices · ${q.fx_count} FX rates</p></div></div>
        <div class="card recon-status ${recon.status}"><div class="card-head"><h3>Cash reconciliation</h3></div><p class="recon-message">${recon.status === "ok" ? "✓ " : "⚠ "}${esc(recon.message)}</p><p class="muted">Optional: type your real broker cash balance per account below to check for an unexplained difference.</p></div>
      </section>

      <section class="card"><div class="card-head"><h3>Cash breakdown by account</h3><p class="muted">Where cash came from and went. Subaccount transfers and FX conversions are normal internal movements.</p></div>
        <div class="table-wrap"><table><thead><tr><th>Account</th><th class="num">Deposits</th><th class="num">Withdrawals</th><th class="num">Trades</th><th class="num">Div/Int</th><th class="num">Taxes</th><th class="num">Transfers/FX</th><th class="num">Ledger cash</th><th>Broker says</th><th class="num">Unexplained</th></tr></thead><tbody>${reconRows || emptyRow(10, "No cash rows.")}</tbody></table></div></section>

      <section class="card"><div class="card-head"><h3>Needs action <span class="count">${needAction.length}</span></h3></div>${needAction.length ? needAction.map(issueCard).join("") : `<p class="muted ok">✓ Nothing needs fixing right now.</p>`}</section>
      <section class="card subtle"><div class="card-head"><h3>Harmless / informational <span class="count">${harmless.length}</span></h3><p class="muted">Kept for transparency — usually safe to ignore.</p></div>${harmless.length ? harmless.map(issueCard).join("") : `<p class="muted">Nothing here.</p>`}</section>`;
  }

  // ===========================================================================
  // 17. PAGE — DATA / SETTINGS (sub-sections)
  // ===========================================================================
  const DATA_SECTIONS = [["import", "Import"], ["prices", "Prices & FX"], ["tickers", "Ticker table"], ["transactions", "Transactions"], ["reports", "Reports"], ["fire", "FIRE export"], ["settings", "Settings"], ["backup", "Backup & reset"]];
  async function renderData() {
    const sub = dataSubsection;
    const nav = DATA_SECTIONS.map(([id, label]) => `<button class="subnav-link ${id === sub ? "active" : ""}" data-subnav="${id}">${esc(label)}</button>`).join("");
    let body = "";
    if (sub === "import") body = renderDataImport();
    else if (sub === "prices") body = await renderDataPrices();
    else if (sub === "tickers") body = renderDataTickers();
    else if (sub === "transactions") body = renderDataTransactions();
    else if (sub === "reports") body = renderDataReports();
    else if (sub === "fire") body = renderDataFire();
    else if (sub === "settings") body = renderDataSettings();
    else if (sub === "backup") body = renderDataBackup();
    return `<header class="page-head"><h1>Settings &amp; data</h1><p class="lede">Imports, prices, the ticker table, reports, backups and preferences.</p></header>
      <div class="subnav">${nav}</div><div id="data-body">${body}</div>`;
  }

  function renderDataImport() {
    return `<section class="card"><div class="card-head"><h3>Import XTB</h3><p class="muted">Export your XTB account statements as Excel, then drop the ZIP (or individual .xlsx) here. Firefolio reads Cash Operations and Closed Positions for broker-exact realized P/L. Data stays in your browser.</p></div>
        <label class="dropzone" id="xtb-drop"><input type="file" accept=".zip,.xlsx,.xlsm" id="xtb-file" multiple hidden><span>📥 Choose XTB ZIP / Excel files…</span></label>
        <div id="import-progress" class="progress-note">${esc(localStorage.getItem("firefolio:lastImportStatus") || "")}</div></section>
      <section class="card"><div class="card-head"><h3>Import IBKR <span class="chip-mini">beta</span></h3><p class="muted">Interactive Brokers Activity Flex Query CSV (Trades + Cash Transactions). Kept in a separate account from XTB.</p></div>
        <label class="dropzone" id="ibkr-drop"><input type="file" accept=".csv" id="ibkr-file" hidden><span>📥 Choose IBKR Flex CSV…</span></label>
        <div id="ibkr-progress" class="progress-note"></div></section>
      <section class="card subtle"><div class="card-head"><h3>How importing works</h3></div><ul class="bullets"><li>Rows are de-duplicated by a stable broker-row hash that ignores the export filename, so importing a newer overlapping XTB ZIP replaces the same rows instead of doubling the portfolio.</li><li>Subaccount transfers and currency conversions are tagged and treated as internal movements, not contributions.</li><li>After importing, go to <button class="link-btn" data-subnav="prices">Prices &amp; FX</button> to fetch the latest prices.</li></ul><div class="btn-row"><button class="btn" data-action="dedupe-xtb">Clean legacy duplicate XTB imports</button></div></section>`;
  }

  async function renderDataPrices() {
    const base = STATE.portfolio.base_currency;
    const priceRows = STATE.prices.slice().sort((a, b) => String(a.ticker).localeCompare(String(b.ticker))).map(pr => `<tr><td ${sv(pr.ticker)}>${esc(pr.ticker)}</td><td class="num" ${sv(pr.price)}>${fmtMoney(pr.price, pr.currency)}</td><td ${sv(pr.as_of)}>${esc(dateKey(pr.as_of) || "—")}</td><td>${esc(pr.source || "")}</td><td><button class="link-btn neg" data-del-price="${esc(pr.key)}">remove</button></td></tr>`).join("");
    const fxRows = STATE.fx.slice().sort((a, b) => String(a.from + a.to).localeCompare(String(b.from + b.to))).map(fr => `<tr><td>${esc(fr.from)} → ${esc(fr.to)}</td><td class="num">${fmtNumber(fr.rate)}</td><td>${esc(dateKey(fr.as_of) || "—")}</td><td><button class="link-btn neg" data-del-fx="${esc(fr.key)}">remove</button></td></tr>`).join("");
    return `
      <section class="card"><div class="card-head"><h3>Update market data</h3><p class="muted">Firefolio asks your PHP API for public quotes and FX. Only symbols and currency pairs are sent — never your holdings.</p></div>
        <div class="btn-row"><button class="btn primary" data-action="update-prices">Update prices</button><button class="btn" data-action="update-fx">Update FX rates</button></div>
        <div id="price-progress" class="progress-note"></div></section>
      <section class="card"><div class="card-head"><h3>Add or override a price manually</h3><p class="muted">Useful when a symbol is unavailable. Scale lets you fix pence/cents quotes (e.g. 100).</p></div>
        <div class="form-row"><input class="input" id="mp-ticker" placeholder="Ticker (e.g. VWCE.DE)"><input class="input" id="mp-price" type="number" step="any" placeholder="Price"><input class="input" id="mp-currency" placeholder="Currency (e.g. EUR)"><button class="btn" data-action="add-manual-price">Save price</button></div></section>
      <section class="cols-2">
        <div class="card table-card"><div class="card-head"><h3>Stored prices <span class="count">${STATE.prices.length}</span></h3></div><div class="table-wrap"><table class="sortable"><thead><tr><th data-sort>Ticker</th><th class="num" data-sort>Price</th><th data-sort>As of</th><th>Source</th><th></th></tr></thead><tbody>${priceRows || emptyRow(5, "No prices yet — click “Update prices”.")}</tbody></table></div></div>
        <div class="card table-card"><div class="card-head"><h3>Stored FX rates <span class="count">${STATE.fx.length}</span></h3></div><div class="table-wrap"><table><thead><tr><th>Pair</th><th class="num">Rate</th><th>As of</th><th></th></tr></thead><tbody>${fxRows || emptyRow(4, "No FX rates yet.")}</tbody></table></div></div>
      </section>`;
  }

  // ----- Ticker table (the central editor) -----
  function ensureAliasWorkingRows() {
    if (aliasWorkingRows) return;
    const saved = new Map(STATE.alias_rows_saved.map(r => [r.ticker, normalizeAliasRow(r)]));
    const tickers = new Set([...saved.keys()]);
    for (const h of STATE.portfolio.holdings) tickers.add(h.ticker);
    aliasWorkingRows = Array.from(tickers).filter(Boolean).map(t => saved.get(t) || normalizeAliasRow({ ticker: t, ...(suggestedAliasForTicker(t, STATE.portfolio.holdings.find(h => h.ticker === t) || {}) || {}) })).sort((a, b) => a.ticker.localeCompare(b.ticker));
  }
  function renderDataTickers() {
    ensureAliasWorkingRows();
    const targetSum = aliasWorkingRows.reduce((s, r) => s + num(r.target_weight, 0), 0);
    const roleOpts = (sel) => ["", "core", "satellite", "speculative", "cashlike", "legacy"].map(r => `<option value="${r}" ${r === sel ? "selected" : ""}>${r ? roleLabel(r) : "—"}</option>`).join("");
    const rows = aliasWorkingRows.map((r, i) => `<tr data-row="${i}">
      <td class="ticker-cell">${esc(r.ticker)}</td>
      <td><input class="cell" data-field="asset_class" data-row="${i}" value="${esc(r.asset_class)}" placeholder="asset class"></td>
      <td><select class="cell" data-field="role" data-row="${i}">${roleOpts(r.role)}</select></td>
      <td><input class="cell" data-field="theme" data-row="${i}" value="${esc(r.theme)}" placeholder="theme"></td>
      <td><input class="cell" data-field="region" data-row="${i}" value="${esc(r.region)}" placeholder="region"></td>
      <td><input class="cell narrow" data-field="price_symbol" data-row="${i}" value="${esc(r.price_symbol)}" placeholder="symbol"></td>
      <td><input class="cell tiny" data-field="price_currency" data-row="${i}" value="${esc(r.price_currency)}" placeholder="cur"></td>
      <td><input class="cell tiny" data-field="price_scale" data-row="${i}" value="${r.price_scale == null ? "" : esc(r.price_scale)}" placeholder="1"></td>
      <td><input class="cell tiny target ${num(r.target_weight) > 0 ? "" : "zero"}" data-field="target_weight" data-row="${i}" value="${r.target_weight == null ? "" : (r.target_weight * 100).toFixed(1)}" placeholder="%"></td>
      <td><button class="link-btn neg" data-del-row="${i}">✕</button></td>
    </tr>`).join("");
    return `
      <section class="card"><div class="card-head"><h3>Ticker table</h3><p class="muted">Asset class, role, theme, region, price symbol, scale and target weight per ticker. Target weights accept 48 or 0.48 for 48%. Core is matched by ticker (VWCE/FWIA/AVWS/V80A), never guessed from a name.</p></div>
        <div class="toolbar wrap">
          <input type="search" class="input" id="ticker-search" placeholder="Search…" data-filter-table="ticker-table">
          <select class="input" id="ticker-sort" data-action="sort-tickers"><option value="ticker">Sort: ticker</option><option value="role">Sort: role</option><option value="target">Sort: target</option><option value="class">Sort: asset class</option></select>
          <span class="spacer"></span>
          <button class="btn small" data-action="alias-autofill">Auto-fill from holdings</button>
          <button class="btn small" data-action="alias-apply-classes">Apply recommended classes</button>
          <button class="btn small" data-action="alias-apply-targets">Apply recommended targets…</button>
        </div>
        <div class="target-indicator ${Math.abs(targetSum - 1) <= 0.03 ? "ok" : targetSum === 0 ? "" : "warn"}">Target weights total: <strong id="target-total">${fmtPct(targetSum)}</strong> ${Math.abs(targetSum - 1) <= 0.03 ? "· looks balanced" : targetSum === 0 ? "· no targets set yet" : "· aim for ~100%"}</div>
        <div id="alias-dirty" class="dirty-banner ${aliasDirty ? "" : "hidden"}">You have unsaved changes. <button class="btn small primary" data-action="save-aliases">Save ticker table</button> <button class="btn small ghost" data-action="discard-aliases">Discard</button></div>
        <div class="card table-card flush"><div class="table-wrap tall"><table class="editable" id="ticker-table"><thead><tr><th>Ticker</th><th>Asset class</th><th>Role</th><th>Theme</th><th>Region</th><th>Price symbol</th><th>Cur</th><th>Scale</th><th>Target %</th><th></th></tr></thead><tbody>${rows || emptyRow(10, "No tickers yet — import data or click Auto-fill.")}</tbody></table></div></div>
        <div class="btn-row"><button class="btn primary" data-action="save-aliases">Save ticker table</button><button class="btn" data-action="alias-add-row">Add ticker</button><span class="spacer"></span>
          <button class="btn small" data-action="alias-export-json">Export aliases JSON</button><button class="btn small" data-action="alias-export-market-policy">Export Market Watch policy</button><button class="btn small" data-action="alias-export-csv">Export CSV</button>
          <label class="btn small file"><input type="file" accept=".json,.csv" id="alias-import" hidden data-action="alias-import">Import JSON/CSV/Market Watch policy</label>
        </div></section>`;
  }
  function recomputeTargetTotal() {
    if (!aliasWorkingRows) return;
    const sum = aliasWorkingRows.reduce((s, r) => s + num(r.target_weight, 0), 0);
    const el = byId("target-total"); if (el) el.textContent = fmtPct(sum);
    const ind = el && el.closest(".target-indicator"); if (ind) { ind.classList.toggle("ok", Math.abs(sum - 1) <= 0.03 && sum > 0); ind.classList.toggle("warn", sum > 0 && Math.abs(sum - 1) > 0.03); }
  }
  function markAliasDirty(dirty) { aliasDirty = dirty; const b = byId("alias-dirty"); if (b) b.classList.toggle("hidden", !dirty); }

  function renderDataTransactions() {
    const base = STATE.portfolio.base_currency;
    const txs = STATE.transactions.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 1500);
    const rows = txs.map(t => `<tr><td ${sv(t.date)}>${esc(dateKey(t.date))}</td><td ${sv(t.action)}>${esc(t.action)}${t.transfer_kind ? `<span class="sub muted">${esc(t.transfer_kind)}</span>` : ""}</td><td ${sv(t.ticker)}>${esc(t.ticker || "—")}</td><td>${esc(t.account || "")}</td><td class="num" ${sv(t.quantity)}>${t.quantity ? fmtNumber(t.quantity) : "—"}</td><td class="num" ${sv(t.cash_delta)}>${t.action === "CLOSE_LOT" ? `<span class="muted">lot</span>` : fmtMoney(t.cash_delta, t.currency)}</td><td>${esc(t.currency)}</td></tr>`).join("");
    return `<section class="card"><div class="card-head"><h3>Transactions <span class="count">${STATE.transactions.length}</span></h3><p class="muted">The raw ledger (newest first, capped at 1500 rows for display). Closed-lot rows carry broker-exact realized P/L and do not move cash.</p></div>
      <div class="toolbar"><input type="search" class="input" id="tx-search" placeholder="Search action / ticker…" data-filter-table="tx-table"></div>
      <div class="table-wrap tall"><table class="sortable" id="tx-table"><thead><tr><th data-sort>Date</th><th data-sort>Action</th><th data-sort>Ticker</th><th>Account</th><th class="num" data-sort>Qty</th><th class="num" data-sort>Cash</th><th>Cur</th></tr></thead><tbody>${rows || emptyRow(7, "No transactions.")}</tbody></table></div></section>`;
  }

  function renderDataReports() {
    const p = STATE.portfolio, base = p.base_currency;
    const cr = coreRatio(p), crT = coreTargetRatio(p), beh = STATE.behaviour;
    const m = reviewModel();
    const monthly = `Monthly review (${m.monthLabel || todayISO().slice(0, 7)})\n` +
      `Portfolio value: ${fmtMoney0(p.net_worth_base, base)}\n` +
      (m.contributed != null ? `Contributed: ${fmtMoney0(m.contributed, base)}${m.withdrew ? `, withdrew ${fmtMoney0(m.withdrew, base)}` : ""}\n` : "") +
      (m.gain != null ? `Investment gain: ${fmtSignedMoney(m.gain, base)} (${fmtSignedPct(m.monthReturn)})\n` : "") +
      `Core allocation: ${fmtPct(cr.ratio)}${crT ? ` vs target ${fmtPct(crT)}` : ""}\n` +
      (beh && beh.highSelling ? `Trading: ${beh.kind === "subaccount-cleanup" || beh.kind === "restructuring" ? "large sales look like restructuring, not churn" : "selling was elevated"}\n` : "Trading: calm\n");
    // allocation report
    const open = p.open_holdings.filter(h => num(h.market_value_base) > 0); const total = open.reduce((s, h) => s + num(h.market_value_base), 0);
    const allocReport = `Allocation report (${todayISO()})\nTotal holdings: ${fmtMoney0(total, base)}\n` + Object.entries(p.role_allocation).map(([k, v]) => `  ${roleLabel(k)}: ${fmtPct(pctOf(v, total))}`).join("\n") + `\nTop 5:\n` + open.slice(0, 5).map(h => `  ${h.ticker}: ${fmtPct(pctOf(num(h.market_value_base), total))} (${fmtMoney0(num(h.market_value_base), base)})`).join("\n");
    const behReport = beh ? `Trading behaviour (last 12 months)\nClassification: ${beh.kind} (confidence ${(beh.confidence * 100).toFixed(0)}%)\nSold: ${fmtMoney0(beh.grossSold, base)} · Bought: ${fmtMoney0(beh.grossBought, base)} · Net withdrawals: ${fmtMoney0(beh.netWithdrawals, base)}\n` + beh.reasons.map(r => `- ${r}`).join("\n") : "Trading behaviour: not enough data.";
    const realized = p.realized_reported_base;
    const taxReport = `Tax-year style summary (${todayISO().slice(0, 4)})\nRealized P/L (${p.has_reported_realized ? "broker-exact from XTB" : "estimated"}): ${fmtSignedMoney(realized, base)}\nDividends: ${fmtMoney0(p.income.dividends, base)} · Withholding tax: ${fmtMoney0(p.income.taxes, base)}\nNote: not tax advice — confirm against your official broker tax report.`;
    const card = (id, title, text) => `<section class="card"><div class="card-head"><h3>${esc(title)}</h3></div><textarea class="copy-area" id="${id}" rows="${Math.min(12, text.split("\n").length + 1)}" readonly>${esc(text)}</textarea><button class="btn small" data-copy-target="${id}">Copy</button></section>`;
    return `<div class="banner info">Copy any report into your notes, email or journal. ${analyticsCache ? "" : "Build analytics for richer monthly figures."}</div>
      ${card("rep-monthly", "Monthly review", monthly)}
      ${card("rep-alloc", "Allocation report", allocReport)}
      ${card("rep-behaviour", "Trading behaviour report", behReport)}
      ${card("rep-tax", "Tax-year style summary", taxReport)}`;
  }

  function renderDataFire() {
    const p = STATE.portfolio, base = p.base_currency;
    return `<section class="card"><div class="card-head"><h3>Export to your FIRE planner</h3><p class="muted">Firefolio stays focused on portfolio analytics. This exports a clean JSON snapshot your separate FIRE app can import. No encryption needed; it contains no credentials.</p></div>
      <ul class="bullets"><li>Current value: <strong>${fmtMoney0(p.net_worth_base, base)}</strong> (${fmtMoney0(p.base_holdings_value, base)} invested + ${fmtMoney0(p.base_cash, base)} cash)</li><li>Monthly contribution assumption: ${fmtMoney0(num(p.settings.monthly_contribution), base)}</li><li>FIRE target: ${fmtMoney0(p.fire_target, base)} · progress ${fmtPct(p.fire_progress)}</li>${analyticsCache ? `<li>Daily time series: ${analyticsCache.series.length} points available</li>` : `<li class="muted">Build analytics to include the optional daily time series</li>`}</ul>
      <div class="btn-row"><button class="btn primary" data-action="fire-export">Download FIRE JSON</button><button class="btn" data-action="fire-export-light">Download (no daily series)</button><button class="btn small" data-action="fire-preview">Preview</button></div></section>`;
  }

  function renderDataSettings() {
    const s = STATE.settings;
    const field = (key, label, attrs, help) => `<label class="field"><span>${esc(label)}</span><input class="input" data-setting="${key}" value="${esc(s[key] == null ? "" : s[key])}" ${attrs || ""}>${help ? `<small class="muted">${esc(help)}</small>` : ""}</label>`;
    return `<section class="card"><div class="card-head"><h3>Preferences</h3><p class="muted">Used across analytics, allocation targets and the FIRE export.</p></div>
      <div class="form-grid">
        ${field("base_currency", "Base currency", 'maxlength="3" style="text-transform:uppercase"', "Everything is converted into this currency.")}
        ${field("monthly_contribution", "Monthly contribution", 'type="number" step="1"', "Drives the rebalancing planner's default amount.")}
        ${field("annual_spending", "Annual spending (FIRE)", 'type="number" step="100"', "Used only for the FIRE progress gauge and export.")}
        ${field("safe_withdrawal_rate", "Safe withdrawal rate", 'type="number" step="0.005"', "e.g. 0.04 for 4%.")}
        ${field("expected_real_return", "Expected real return", 'type="number" step="0.005"', "Used to estimate months-to-FIRE.")}
      </div>
      <label class="checkbox"><input type="checkbox" data-setting-bool="show_closed_positions" ${String(s.show_closed_positions) === "true" ? "checked" : ""}> Show fully closed positions in Holdings</label>
      <div class="btn-row"><button class="btn primary" data-action="save-settings">Save preferences</button></div></section>`;
  }

  function renderDataBackup() {
    return `<section class="card"><div class="card-head"><h3>Local backup</h3><p class="muted">A full JSON snapshot of everything in your browser (transactions, prices, aliases, FX, settings). Keep it somewhere safe; restoring merges it back in.</p></div>
        <div class="btn-row"><button class="btn primary" data-action="backup-export">Download full backup</button><label class="btn file"><input type="file" accept=".json" id="backup-import" hidden data-action="backup-import">Restore from backup</label></div></section>
      <section class="card danger"><div class="card-head"><h3>Danger zone</h3><p class="muted">This permanently deletes all Firefolio data in this browser. Export a backup first.</p></div>
        <button class="btn danger" data-action="reset-all">Erase all data</button></section>`;
  }

  // ===========================================================================
  // 18. RENDER DISPATCH + NAV
  // ===========================================================================
  const RENDERERS = { dashboard: renderDashboard, review: renderReview, holdings: renderHoldings, allocation: renderAllocation, analytics: renderAnalytics, benchmarks: renderBenchmarks, doctor: renderDoctor, data: renderData };
  const AFTER = { dashboard: afterDashboard, allocation: afterAllocation, analytics: afterAnalytics, benchmarks: afterBenchmarks };

  async function renderPage(page) {
    currentPage = page;
    const host = byId(`page-${page}`); if (!host) return;
    $$(".nav-link").forEach(b => b.classList.toggle("active", b.dataset.nav === page));
    $$(".nav-link").forEach(b => b.setAttribute("aria-current", b.dataset.nav === page ? "page" : "false"));
    $$(".page").forEach(s => s.classList.toggle("active", s.id === `page-${page}`));
    host.innerHTML = `<div class="loading">Loading…</div>`;
    try {
      host.innerHTML = await RENDERERS[page]();
      if (AFTER[page]) AFTER[page]();
      enhanceSortables(host); enhanceFilters(host);
    } catch (e) { console.error(e); host.innerHTML = emptyState("⚠️", "Something went wrong rendering this page", e.message); }
    if (currentPage !== "data") { /* leaving data resets subsection next entry handled on nav */ }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function refreshAll() { await loadState(); await renderPage(currentPage); }

  // ===========================================================================
  // 19. TABLE ENHANCERS (sort + filter)
  // ===========================================================================
  function enhanceSortables(root) {
    (root || document).querySelectorAll("table.sortable").forEach(table => {
      table.querySelectorAll("th[data-sort]").forEach((th, colIndex) => {
        const idx = Array.from(th.parentNode.children).indexOf(th);
        th.classList.add("sortable-th");
        th.onclick = () => {
          const tbody = table.tBodies[0]; if (!tbody) return;
          const asc = th.dataset.dir !== "asc"; table.querySelectorAll("th").forEach(o => { o.dataset.dir = ""; o.classList.remove("sort-asc", "sort-desc"); });
          th.dataset.dir = asc ? "asc" : "desc"; th.classList.add(asc ? "sort-asc" : "sort-desc");
          const rows = Array.from(tbody.querySelectorAll("tr")).filter(r => !r.querySelector("td[colspan]"));
          rows.sort((a, b) => {
            const av = cellSortValue(a.children[idx]), bv = cellSortValue(b.children[idx]);
            const an = Number(av), bn = Number(bv);
            if (av !== "" && bv !== "" && Number.isFinite(an) && Number.isFinite(bn)) return asc ? an - bn : bn - an;
            return asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
          });
          rows.forEach(r => tbody.appendChild(r));
        };
      });
    });
  }
  function cellSortValue(td) { if (!td) return ""; if (td.hasAttribute("data-sort-value")) return td.getAttribute("data-sort-value"); return (td.textContent || "").trim(); }
  function enhanceFilters(root) {
    (root || document).querySelectorAll("[data-filter-table]").forEach(input => {
      input.oninput = () => { const table = byId(input.dataset.filterTable); if (!table) return; const q = input.value.trim().toLowerCase(); table.querySelectorAll("tbody tr").forEach(tr => { if (tr.querySelector("td[colspan]")) return; tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? "" : "none"; }); };
    });
  }

  // ===========================================================================
  // 20. EVENT DELEGATION (clicks, inputs, changes, files)
  // ===========================================================================
  function initTheme() { const t = localStorage.getItem(LS_THEME) || "light"; document.body.classList.remove("theme-light", "theme-dark"); document.body.classList.add(`theme-${t}`); const btn = byId("theme-toggle"); if (btn) btn.textContent = t === "dark" ? "☀️" : "🌙"; }
  function toggleTheme() { const dark = !document.body.classList.contains("theme-dark"); document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); localStorage.setItem(LS_THEME, dark ? "dark" : "light"); const btn = byId("theme-toggle"); if (btn) btn.textContent = dark ? "☀️" : "🌙"; }

  function copyToClipboard(id) { const el = byId(id); if (!el) return; el.select(); try { navigator.clipboard.writeText(el.value); toast("Copied to clipboard."); } catch (_) { document.execCommand("copy"); toast("Copied."); } }

  function wireDelegation() {
    document.addEventListener("click", async (ev) => {
      const t = ev.target.closest("[data-nav],[data-subnav],[data-action],[data-holding],[data-show-data],[data-chart-toggle],[data-rebalance],[data-copy-target],[data-del-price],[data-del-fx],[data-del-row],[data-close-modal]");
      if (!t) return;
      if (t.dataset.nav) { ev.preventDefault(); if (t.dataset.nav === "data") dataSubsection = "import"; await renderPage(t.dataset.nav); return; }
      if (t.dataset.closeModal != null) { closeModal(); return; }
      if (t.dataset.subnav) { dataSubsection = t.dataset.subnav; aliasWorkingRows = aliasWorkingRows; await renderPage("data"); return; }
      if (t.dataset.holding) { holdingDrilldown(t.dataset.holding); return; }
      if (t.dataset.showData) { showDataBehind(t.dataset.showData); return; }
      if (t.dataset.copyTarget) { copyToClipboard(t.dataset.copyTarget); return; }
      if (t.dataset.chartToggle) { const set = hiddenSeries[t.dataset.chartToggle] = hiddenSeries[t.dataset.chartToggle] || new Set(); const k = t.dataset.seriesKey; if (set.has(k)) set.delete(k); else set.add(k); redrawCharts(); return; }
      if (t.dataset.rebalance) { $$("#rebalance-chips .chip").forEach(c => c.classList.toggle("active", c === t)); const custom = byId("rebalance-custom"); if (custom) custom.style.display = t.dataset.rebalance === "custom" ? "" : "none"; renderRebalance(t.dataset.rebalance); return; }
      if (t.dataset.delPrice) { await idbDelete("prices", t.dataset.delPrice); toast("Price removed."); await loadState(); await renderPage("data"); return; }
      if (t.dataset.delFx) { await idbDelete("fx_rates", t.dataset.delFx); toast("FX rate removed."); await loadState(); await renderPage("data"); return; }
      if (t.dataset.delRow != null) { ensureAliasWorkingRows(); aliasWorkingRows.splice(Number(t.dataset.delRow), 1); markAliasDirty(true); await renderPage("data"); return; }
      if (t.dataset.action) { await handleAction(t.dataset.action, t, ev); return; }
    });
    // inputs (alias cells, settings, search handled by enhanceFilters)
    document.addEventListener("input", (ev) => {
      const cell = ev.target.closest(".cell[data-field]");
      if (cell) { onAliasCellEdit(cell); return; }
    });
    document.addEventListener("change", async (ev) => {
      const file = ev.target;
      if (file.id === "xtb-file" && file.files.length) { await handleXtbImport(file.files); }
      else if (file.id === "ibkr-file" && file.files.length) { await handleIbkrImport(file.files[0]); }
      else if (file.id === "alias-import" && file.files.length) { await handleAliasImport(file.files[0]); }
      else if (file.id === "backup-import" && file.files.length) { await handleBackupImport(file.files[0]); }
      else if (file.id === "ticker-sort") { sortAliasWorking(file.value); await renderPage("data"); }
      else if (file.id === "analytics-period") { if (analyticsCache) { analyticsCache.period = file.value; await renderPage("analytics"); } }
      else if (file.dataset.brokerCash != null) { const map = getBrokerCashMap(); if (file.value.trim() === "") delete map[file.dataset.brokerCash]; else map[file.dataset.brokerCash] = num(file.value); localStorage.setItem(LS_BROKERCASH, JSON.stringify(map)); await loadState(); await renderPage("doctor"); }
    });
    document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeModal(); });
  }
  function onAliasCellEdit(cell) {
    ensureAliasWorkingRows();
    const i = Number(cell.dataset.row), field = cell.dataset.field; const row = aliasWorkingRows[i]; if (!row) return;
    if (field === "target_weight") { row.target_weight = normalizeTargetWeight(cell.value); recomputeTargetTotal(); }
    else if (field === "price_scale") { row.price_scale = cell.value === "" ? null : num(cell.value); }
    else if (field === "role") { row.role = normalizeRole(cell.value); }
    else if (field === "price_currency") { row.price_currency = normaliseCurrency(cell.value); }
    else row[field] = cell.value;
    if (field === "role") { /* update core implication visually next render */ }
    markAliasDirty(true);
  }
  function sortAliasWorking(by) { ensureAliasWorkingRows(); const k = { ticker: r => r.ticker, role: r => r.role || "zz", target: r => -num(r.target_weight), class: r => r.asset_class || "zz" }[by] || (r => r.ticker); aliasWorkingRows.sort((a, b) => { const av = k(a), bv = k(b); return typeof av === "number" ? av - bv : String(av).localeCompare(String(bv)); }); }

  function redrawCharts() { if (AFTER[currentPage]) AFTER[currentPage](); }

  function showDataBehind(key) {
    const p = STATE.portfolio, base = p.base_currency;
    if (key === "holdings") { holdingsBehindModal(); return; }
    if (key === "core") { const core = p.open_holdings.filter(h => h.is_core); openModal("Core ETF holdings", tableModal(["Ticker", "Value", "Weight"], core.map(h => [h.ticker, fmtMoney0(num(h.market_value_base), base), fmtPct(pctOf(num(h.market_value_base), p.base_holdings_value))]))); return; }
    if ((key === "contributions" || key === "gain") && analyticsCache) { const ext = STATE.transactions.filter(t => t.action === "DEPOSIT" || t.action === "WITHDRAWAL").sort((a, b) => String(a.date).localeCompare(String(b.date))); openModal("Deposits & withdrawals", tableModal(["Date", "Type", "Amount"], ext.map(t => [dateKey(t.date), t.action, fmtMoney(t.cash_delta, t.currency)]))); return; }
    if (key === "realized") { const lots = STATE.transactions.filter(t => t.action === "CLOSE_LOT").sort((a, b) => String(b.date).localeCompare(String(a.date))); openModal("Closed lots (broker-reported)", lots.length ? tableModal(["Closed", "Ticker", "P/L"], lots.map(t => [dateKey(t.date), t.ticker, fmtSignedMoney(t.realized_native, t.currency)])) : `<p class="muted">No broker Closed-Positions data imported. Realized P/L is estimated with average cost. Re-import the XTB ZIP to get broker-exact lots.</p>`); return; }
    openModal("Details", `<p class="muted">No drilldown available for this metric yet.</p>`);
  }
  function tableModal(headers, rows) { return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.map(r => `<tr>${r.map((c, i) => `<td class="${i === 0 ? "" : "num"}">${esc(c)}</td>`).join("")}</tr>`).join("") : emptyRow(headers.length, "Nothing to show.")}</tbody></table></div>`; }
  function holdingsBehindModal() { const p = STATE.portfolio, base = p.base_currency; openModal("All holdings", tableModal(["Ticker", "Qty", "Value", "Unrealized"], p.open_holdings.map(h => [h.ticker, fmtNumber(h.quantity), h.market_value_base == null ? "—" : fmtMoney0(num(h.market_value_base), base), h.unrealized_pl == null ? "—" : fmtSignedMoney(num(h.unrealized_pl), base)]))); }

  // ===========================================================================
  // 21. ACTION HANDLERS
  // ===========================================================================
  async function handleAction(action, el, ev) {
    try {
      switch (action) {
        case "toggle-theme": toggleTheme(); break;
        case "build-analytics": await buildAnalytics(); break;
        case "set-period": break;
        case "build-benchmarks": await buildBenchmarks(); break;
        case "toggle-closed": { await saveSetting("show_closed_positions", el.checked ? "true" : "false"); await loadState(); await renderPage("holdings"); break; }
        case "update-prices": await updatePrices(); break;
        case "dedupe-xtb": { const r = await dedupeLegacyXtbTransactions({ force: true }); toast(`Cleaned XTB duplicates: ${r.removed} old row(s) removed, ${r.rewritten} stable row(s) written.`); analyticsCache = null; benchmarkCache = null; await refreshAll(); break; }
        case "update-fx": await updateFx(); break;
        case "add-manual-price": await addManualPrice(); break;
        case "save-aliases": await saveAliases(); break;
        case "discard-aliases": aliasWorkingRows = null; markAliasDirty(false); await renderPage("data"); break;
        case "alias-add-row": ensureAliasWorkingRows(); aliasWorkingRows.unshift(normalizeAliasRow({ ticker: "NEW.XX" })); markAliasDirty(true); await renderPage("data"); break;
        case "alias-autofill": await aliasAutofill(); break;
        case "alias-apply-classes": aliasApplyClasses(); break;
        case "alias-apply-targets": aliasApplyTargets(); break;
        case "alias-export-json": aliasExport("json"); break;
        case "alias-export-market-policy": aliasExport("market-policy"); break;
        case "alias-export-csv": aliasExport("csv"); break;
        case "sort-tickers": break;
        case "save-settings": await saveSettings(); break;
        case "fire-export": doFireExport(true); break;
        case "fire-export-light": doFireExport(false); break;
        case "fire-preview": firePreview(); break;
        case "backup-export": await backupExport(); break;
        case "reset-all": await resetAll(); break;
        default: break;
      }
    } catch (e) { console.error(e); toast(e.message || "Action failed.", "error"); }
  }

  async function handleXtbImport(fileList) {
    const note = byId("import-progress");
    const setNote = t => {
      if (note) note.textContent = t;
      // Also persist the last importer status so a refresh/return to the tab does not
      // misleadingly look stuck on the first "Reading..." line.
      try { localStorage.setItem("firefolio:lastImportStatus", String(t || "")); } catch (_) {}
    };
    const files = Array.from(fileList || []);
    let totalIns = 0, totalSkip = 0, totalParsed = 0, warns = [], failed = 0;
    if (!files.length) return;

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      try {
        setNote(`Reading ${file.name} (${idx + 1}/${files.length})…`);
        await yieldToUi();
        const res = await importXtbFile(file);
        totalParsed += res.transactions.length;
        warns.push(...(res.warnings || []));
        setNote(`Saving ${res.transactions.length} row(s) from ${file.name}…`);
        await yieldToUi();
        if (res.transactions.length) {
          const r = await idbPutManyChunked("transactions", res.transactions, progress => {
            if (progress && progress.done) setNote(`Saving ${file.name}: ${progress.done}/${progress.total} row(s)…`);
          });
          totalIns += r.inserted;
          totalSkip += r.skipped;
        }
      } catch (e) {
        failed++;
        console.error(e);
        toast(`${file.name}: ${e.message}`, "error");
        setNote(`Error in ${file.name}: ${e.message}`);
      }
    }

    const clean = await dedupeLegacyXtbTransactions({ force: true });
    const doneMsg = `Import complete: ${totalIns} row(s) saved, ${totalParsed} parsed; cleaned ${clean.removed} duplicate legacy row(s).${warns.length ? ` ${warns.length} note(s).` : ""}${failed ? ` ${failed} file(s) failed.` : ""}`;
    setNote(doneMsg);
    if (totalIns || totalSkip || clean.removed) toast(`XTB import complete: ${totalIns} row(s) saved; ${clean.removed} duplicate row(s) cleaned.`);
    analyticsCache = null; benchmarkCache = null; aliasWorkingRows = null;

    // Refresh the app state after the success message has reached the screen.
    // Older builds could appear stuck on "Reading..." even though IndexedDB had
    // already committed the import, especially after a heavy XTB ZIP.
    try {
      await yieldToUi();
      await loadState();
      dataSubsection = "transactions";
      await renderPage("data");
      const refreshed = byId("import-progress");
      if (refreshed) refreshed.textContent = doneMsg;
    } catch (e) {
      console.error(e);
      setNote(`${doneMsg} Refresh failed: ${e.message}. Press F5; the imported rows were already saved.`);
      toast("Import saved, but refresh failed. Press F5.", "error");
    } finally {
      for (const input of $$("#xtb-file")) input.value = "";
    }
  }
  async function handleIbkrImport(file) {
    const note = byId("ibkr-progress"); const setNote = t => { if (note) note.textContent = t; };
    setNote(`Reading ${file.name}…`);
    try { const res = await importIbkrFile(file); if (res.transactions.length) { const r = await idbPutMany("transactions", res.transactions); setNote(`Imported ${r.inserted} new IBKR row(s), skipped ${r.skipped}.`); toast(`IBKR import: +${r.inserted} new.`); } else setNote(res.warnings[0] || "No rows recognised."); analyticsCache = null; benchmarkCache = null; await loadState(); await renderPage("data"); }
    catch (e) { toast(`IBKR: ${e.message}`, "error"); setNote(`Error: ${e.message}`); }
  }

  async function updatePrices() {
    const note = byId("price-progress"); const setNote = t => { if (note) note.textContent = t; };
    const symbols = new Map(); // priceSymbol -> {ticker, currency}
    for (const h of STATE.portfolio.open_holdings) { const alias = STATE.aliases.find(a => a.ticker === h.ticker); const sym = (alias && alias.price_symbol) || inferYahooSymbol(h.ticker); if (sym) symbols.set(sym, { ticker: h.ticker, currency: h.currency, scale: alias && alias.price_scale }); }
    if (!symbols.size) { toast("No symbols to price yet.", "error"); return; }
    setNote(`Requesting ${symbols.size} quotes…`);
    try {
      const payload = await fetchJson(STATE.settings, { action: "quotes", symbols: Array.from(symbols.keys()).join(","), years: 0 });
      const quotes = payload.quotes || {}; let saved = 0; const currencyPairs = new Set();
      for (const [sym, info] of symbols.entries()) {
        const q = quotes[sym]; if (!q || !(num(q.price) > 0)) continue;
        // PHP already normalises Yahoo quote units (notably London GBp/GBX pence) in q.price.
        // Only apply a user-entered alias scale as an explicit override. Do not multiply by q.price_scale again.
        const scale = num(info.scale, 0) > 0 ? num(info.scale) : 1;
        const currency = normaliseCurrency(q.currency || info.currency);
        await idbPut("prices", { key: `${info.ticker}|${info.currency}`, ticker: info.ticker, currency, price: num(q.price) * scale, as_of: q.as_of || todayISO(), source: q.cached ? "cache" : "api", stale: !!q.stale });
        saved++; if (currency && currency !== STATE.portfolio.base_currency) currencyPairs.add(currency);
      }
      // ensure FX for any price/holding currencies
      for (const cur of currencyPairs) { try { await fetchAndStoreFx(STATE.settings, cur, STATE.portfolio.base_currency); } catch (_) { } }
      setNote(`Updated ${saved} price(s).`); toast(`Prices updated (${saved}).`);
      analyticsCache = null; await loadState(); await renderPage("data");
    } catch (e) { setNote(`Error: ${e.message}`); toast(`Price update failed: ${e.message}`, "error"); }
  }
  async function updateFx() {
    const note = byId("price-progress"); const setNote = t => { if (note) note.textContent = t; };
    const base = STATE.portfolio.base_currency; const curs = new Set();
    for (const h of STATE.portfolio.open_holdings) if (h.currency && h.currency !== base) curs.add(h.currency);
    for (const c of STATE.portfolio.cash) if (c.currency && c.currency !== base) curs.add(c.currency);
    if (!curs.size) { toast("No foreign currencies to convert.", "success"); return; }
    let ok = 0; setNote(`Updating ${curs.size} FX pair(s)…`);
    for (const c of curs) { try { await fetchAndStoreFx(STATE.settings, c, base); ok++; } catch (e) { /* keep going */ } }
    setNote(`Updated ${ok}/${curs.size} FX pair(s).`); toast(`FX updated (${ok}).`);
    analyticsCache = null; await loadState(); await renderPage("data");
  }
  async function addManualPrice() {
    const ticker = (byId("mp-ticker").value || "").trim().toUpperCase(); const price = num(byId("mp-price").value); const currency = normaliseCurrency(byId("mp-currency").value) || STATE.portfolio.base_currency;
    if (!ticker || !(price > 0)) { toast("Enter a ticker and a positive price.", "error"); return; }
    await idbPut("prices", { key: `${ticker}|${currency}`, ticker, currency, price, as_of: todayISO(), source: "manual" });
    toast(`Saved manual price for ${ticker}.`); analyticsCache = null; await loadState(); await renderPage("data");
  }

  async function saveAliases() {
    ensureAliasWorkingRows();
    const seen = new Set(); const toSave = [];
    for (const r of aliasWorkingRows) { const norm = normalizeAliasRow(r); if (!norm.ticker || norm.ticker === "NEW.XX" || seen.has(norm.ticker)) continue; seen.add(norm.ticker); toSave.push({ ...norm, source: "user" }); }
    await idbClear("aliases"); for (const r of toSave) await idbPut("aliases", r);
    markAliasDirty(false); toast(`Saved ${toSave.length} ticker classifications.`);
    analyticsCache = analyticsCache; await loadState(); aliasWorkingRows = null; await renderPage("data");
  }
  async function aliasAutofill() {
    ensureAliasWorkingRows();
    const have = new Set(aliasWorkingRows.map(r => r.ticker));
    let added = 0;
    for (const h of STATE.portfolio.holdings) { if (!have.has(h.ticker)) { aliasWorkingRows.push(normalizeAliasRow({ ticker: h.ticker, ...(suggestedAliasForTicker(h.ticker, h) || {}) })); have.add(h.ticker); added++; } }
    aliasWorkingRows.sort((a, b) => a.ticker.localeCompare(b.ticker)); markAliasDirty(true); toast(`Added ${added} ticker(s) from holdings.`); await renderPage("data");
  }
  function aliasApplyClasses() {
    ensureAliasWorkingRows();
    for (const r of aliasWorkingRows) { const lib = DEFAULT_ALIAS_LIBRARY[r.ticker]; if (lib) { if (!r.asset_class) r.asset_class = lib.asset_class; if (!r.price_symbol) r.price_symbol = lib.price_symbol; } if (!r.role) r.role = inferRole(r.ticker, r.asset_class); if (!r.theme) r.theme = inferTheme(r.ticker, r.asset_class); if (!r.region) r.region = inferRegion(r.ticker, r.asset_class); }
    markAliasDirty(true); toast("Applied recommended classes where blank."); renderPage("data");
  }
  function aliasApplyTargets() {
    ensureAliasWorkingRows();
    const preview = aliasWorkingRows.filter(r => STARTER_TARGET_WEIGHTS[r.ticker] != null).map(r => `<tr><td>${esc(r.ticker)}</td><td class="num">${r.target_weight == null ? "—" : fmtPct(r.target_weight)}</td><td class="num">${fmtPct(STARTER_TARGET_WEIGHTS[r.ticker])}</td></tr>`).join("");
    const sum = Object.entries(STARTER_TARGET_WEIGHTS).filter(([t]) => aliasWorkingRows.some(r => r.ticker === t)).reduce((s, [, v]) => s + v, 0);
    openModal("Apply recommended target weights", `<p class="muted">This sets a balanced core/satellite target (totalling about ${fmtPct(sum)} across your tickers). You can fine-tune afterwards. Tickers without a recommendation are left unchanged.</p>
      <div class="table-wrap"><table><thead><tr><th>Ticker</th><th class="num">Current</th><th class="num">Recommended</th></tr></thead><tbody>${preview || emptyRow(3, "No matching tickers.")}</tbody></table></div>
      <div class="btn-row"><button class="btn primary" data-action="alias-apply-targets-confirm">Apply these targets</button><button class="btn ghost" data-close-modal>Cancel</button></div>`);
    // wire confirm once
    const root = byId("modal"); const confirm = root.querySelector('[data-action="alias-apply-targets-confirm"]');
    if (confirm) confirm.onclick = () => { for (const r of aliasWorkingRows) if (STARTER_TARGET_WEIGHTS[r.ticker] != null) r.target_weight = STARTER_TARGET_WEIGHTS[r.ticker]; markAliasDirty(true); closeModal(); toast("Recommended targets applied."); renderPage("data"); };
  }
  function aliasExport(kind) {
    ensureAliasWorkingRows();
    const rows = aliasWorkingRows.map(normalizeAliasRow).filter(r => r.ticker && r.ticker !== "NEW.XX");
    if (kind === "json") { downloadJson(rows, "firefolio-aliases.json"); }
    else if (kind === "market-policy") {
      const allocationSummary = { by_role: STATE.portfolio.role_allocation, by_asset_class: STATE.portfolio.allocation, by_currency: STATE.portfolio.currency_allocation, core_ratio: coreRatio(STATE.portfolio).ratio };
      const payload = makeTargetPolicyExport(STATE.portfolio, rows, allocationSummary);
      downloadJson(payload, `firefolio-market-policy-${todayISO()}.json`);
    }
    else {
      const headers = ["ticker", "asset_class", "role", "theme", "region", "price_symbol", "price_currency", "price_scale", "target_weight"];
      const csv = [headers.join(",")].concat(rows.map(r => headers.map(h => {
        const v = r[h] == null ? "" : r[h];
        return /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
      }).join(","))).join("\n");
      downloadText("firefolio-aliases.csv", csv, "text/csv");
    }
    toast(`Exported ${rows.length} aliases as ${kind.toUpperCase()}.`);
  }
  function rowsFromPolicyJson(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.aliases)) return parsed.aliases;
    if (Array.isArray(parsed.target_plan)) return parsed.target_plan;
    if (Array.isArray(parsed.targets)) return parsed.targets;
    if (parsed.instruments && typeof parsed.instruments === "object") return Object.entries(parsed.instruments).map(([ticker, row]) => ({ ticker, ...(row || {}) }));
    if (parsed.rules && typeof parsed.rules === "object") return Object.entries(parsed.rules).map(([ticker, row]) => ({ ticker, ...(row || {}) }));
    return [];
  }
  async function handleAliasImport(file) {
    try {
      const text = await file.text(); let rows = [];
      if (file.name.toLowerCase().endsWith(".json")) { const parsed = JSON.parse(text); rows = rowsFromPolicyJson(parsed); }
      else { rows = csvToObjects(parseCsv(text)); }
      ensureAliasWorkingRows();
      const byTicker = new Map(aliasWorkingRows.map(r => [r.ticker, r]));
      let merged = 0;
      for (const raw of rows) { const norm = normalizeAliasRow(raw); if (!norm.ticker) continue; byTicker.set(norm.ticker, { ...(byTicker.get(norm.ticker) || {}), ...norm }); merged++; }
      aliasWorkingRows = Array.from(byTicker.values()).sort((a, b) => a.ticker.localeCompare(b.ticker));
      markAliasDirty(true); toast(`Imported ${merged} aliases/targets (review, then Save).`); await renderPage("data");
    } catch (e) { toast(`Alias import failed: ${e.message}`, "error"); }
  }

  async function saveSettings() {
    const inputs = $$("[data-setting]"); for (const i of inputs) { let v = i.value; if (i.dataset.setting === "base_currency") v = (v || "EUR").toUpperCase().slice(0, 3); await saveSetting(i.dataset.setting, v); }
    for (const b of $$("[data-setting-bool]")) await saveSetting(b.dataset.settingBool, b.checked ? "true" : "false");
    toast("Preferences saved."); analyticsCache = null; await loadState(); await renderPage("data");
  }

  function doFireExport(withSeries) {
    const allocationSummary = { by_role: STATE.portfolio.role_allocation, by_asset_class: STATE.portfolio.allocation, by_currency: STATE.portfolio.currency_allocation, core_ratio: coreRatio(STATE.portfolio).ratio };
    const payload = makeFireExport(STATE.portfolio, withSeries ? analyticsCache : null, allocationSummary);
    if (benchmarkCache) payload.benchmark_summary = { from: benchmarkCache.from, to: benchmarkCache.to, portfolio: benchmarkCache.portfolio, indices: benchmarkCache.summary };
    downloadJson(payload, `firefolio-fire-export-${todayISO()}.json`); toast("FIRE export downloaded.");
  }
  function firePreview() {
    const allocationSummary = { core_ratio: coreRatio(STATE.portfolio).ratio };
    const payload = makeFireExport(STATE.portfolio, null, allocationSummary);
    openModal("FIRE export preview", `<pre class="code">${esc(JSON.stringify(payload, null, 2))}</pre>`);
  }

  async function backupExport() {
    const [transactions, prices, aliases, fx, settings] = await Promise.all([idbGetAll("transactions"), idbGetAll("prices"), idbGetAll("aliases"), idbGetAll("fx_rates"), idbGetAll("settings")]);
    downloadJson({ firefolio_backup: true, version: 3, exported_at: new Date().toISOString(), transactions, prices, aliases, fx_rates: fx, settings }, `firefolio-backup-${todayISO()}.json`);
    toast("Backup downloaded.");
  }
  async function handleBackupImport(file) {
    try {
      const data = JSON.parse(await file.text()); if (!data.firefolio_backup) throw new Error("Not a Firefolio backup file.");
      const map = { transactions: "transactions", prices: "prices", aliases: "aliases", fx_rates: "fx_rates", settings: "settings" };
      let total = 0; for (const [field, store] of Object.entries(map)) { for (const row of data[field] || []) { await idbPut(store, row); total++; } }
      const clean = await dedupeLegacyXtbTransactions({ force: true });
      toast(`Restored ${total} records. Cleaned ${clean.removed} duplicate XTB row(s).`); analyticsCache = null; benchmarkCache = null; aliasWorkingRows = null; await refreshAll();
    } catch (e) { toast(`Restore failed: ${e.message}`, "error"); }
  }
  async function resetAll() {
    openModal("Erase all data?", `<p>This permanently deletes every transaction, price, alias, FX rate and setting stored in this browser. This cannot be undone.</p><div class="btn-row"><button class="btn danger" data-action="reset-confirm">Yes, erase everything</button><button class="btn ghost" data-close-modal>Cancel</button></div>`);
    const root = byId("modal"); const c = root.querySelector('[data-action="reset-confirm"]'); if (c) c.onclick = async () => { for (const s of STORES) await idbClear(s); localStorage.removeItem(LS_DISMISSED); localStorage.removeItem(LS_SNOOZED); localStorage.removeItem(LS_BROKERCASH); analyticsCache = null; benchmarkCache = null; aliasWorkingRows = null; closeModal(); await ensureDefaultSettings(); await refreshAll(); toast("All data erased."); };
  }

  // recommendation dismiss/snooze (delegated via data-action on rec cards built in dashboard/review? -> add handlers)
  document.addEventListener("click", (ev) => {
    const d = ev.target.closest("[data-dismiss-rec],[data-snooze-rec]");
    if (!d) return;
    if (d.dataset.dismissRec) { const s = lsSet(LS_DISMISSED); s.add(d.dataset.dismissRec); lsSaveSet(LS_DISMISSED, s); toast("Dismissed."); renderPage(currentPage); }
    if (d.dataset.snoozeRec) { const s = lsSet(LS_SNOOZED); s.add(`${d.dataset.snoozeRec}@${Date.now() + 30 * 864e5}`); lsSaveSet(LS_SNOOZED, s); toast("Snoozed for 30 days."); renderPage(currentPage); }
  });

  // ===========================================================================
  // 22. BOOTSTRAP
  // ===========================================================================
  async function boot() {
    initTheme();
    try { await ensureDefaultSettings(); } catch (e) { console.error(e); }
    try { await dedupeLegacyXtbTransactions(); } catch (e) { console.warn("XTB legacy dedupe skipped", e); }
    wireDelegation();
    const themeBtn = byId("theme-toggle"); if (themeBtn) themeBtn.addEventListener("click", toggleTheme);
    try { await refreshAll(); } catch (e) { console.error(e); const host = byId("page-dashboard"); if (host) host.innerHTML = emptyState("⚠️", "Could not start", e.message); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

})(typeof window !== "undefined" ? window : globalThis);
