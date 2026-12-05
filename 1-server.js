// OpenRouter fallback proxy for the Spanish learning site.
// Last link in the AI chain: called by the Cloudflare worker only when every Gemini model fails.
// Key(s) stay server-side in OPENROUTER_KEYS. Only requests carrying FALLBACK_TOKEN are served.
const http = require("node:http");

const MODELS = [
  "openrouter/free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-lightning",
  "recursive/flint-v1.1:free",
];
const IP_HOUR_CAP = 120;
const PORT = process.env.PORT || 10000;

function keys() {
  return (process.env.OPENROUTER_KEYS || process.env.OPENROUTER_API_KEY || "")
    .trim().split(/[,\s]+/).filter(Boolean);
}
const hits = new Map(); // ip -> {hour, n}
function overCap(ip) {
  const h = Math.floor(Date.now() / 3600000);
  const e = hits.get(ip);
  if (!e || e.hour !== h) { hits.set(ip, { hour: h, n: 1 }); return false; }
  e.n += 1;
  if (hits.size > 5000) hits.clear();
  return e.n > IP_HOUR_CAP;
}
function cors() {
  return {
    "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST,GET,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Fallback-Token",
  };
}
function send(res, status, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8" }, cors()));
  res.end(b);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callModel(model, key, prompt) {
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
      "HTTP-Referer": "https://abdo-espanol.surge.sh",
      "X-Title": "Spanish learning site",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: String(prompt) }],
      max_tokens: 2048,
    }),
  });
  const txt = await r.text();
  let d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  if (!r.ok) return { ok: false, code: r.status, detail: txt.slice(0, 200) };
  const text = d && d.choices && d.choices[0] && d.choices[0].message
    ? String(d.choices[0].message.content || "") : "";
  return text ? { ok: true, text } : { ok: false, code: 0, detail: "empty" };
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, cors()); return res.end(); }
  if (req.method === "GET") {
    return send(res, 200, {
      ok: true, service: "spanish-ai-fallback", provider: "openrouter",
      models: MODELS, keys: keys().length, ipHourCap: IP_HOUR_CAP,
    });
  }
  if (req.method !== "POST") return send(res, 405, { error: "method" });

  const token = process.env.FALLBACK_TOKEN || "";
  if (token && req.headers["x-fallback-token"] !== token) return send(res, 403, { error: "forbidden" });

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "?";
  if (overCap(ip)) return send(res, 429, { error: "rate_limited", scope: "ip_hour", cap: IP_HOUR_CAP });

  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 200000) { return send(res, 413, { error: "too_large" }); } }
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { return send(res, 400, { error: "bad_json" }); }
  const prompt = (body && (body.prompt || body.input)) || "";
  if (!prompt) return send(res, 400, { error: "empty_prompt" });
  if (String(prompt).length > 12000) return send(res, 413, { error: "prompt_too_long" });

  const ks = keys();
  if (!ks.length) return send(res, 500, { error: "no_key_configured" });

  const tried = [];
  let rateLimited = false;
  for (const model of MODELS) {
    for (let ki = 0; ki < ks.length; ki++) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt === 1) await sleep(3000);
        let out;
        try { out = await callModel(model, ks[ki], prompt); }
        catch (e) { tried.push(model + "#" + (ki + 1) + ":network"); continue; }
        if (out.ok) return send(res, 200, { text: out.text, model, provider: "openrouter", key: ki + 1 });
        tried.push(model + "#" + (ki + 1) + ":" + (out.code || out.detail));
        if (out.code === 429) { rateLimited = true; break; }
        if (out.code === 401 || out.code === 402) break;
      }
    }
  }
  return send(res, rateLimited ? 429 : 502, { error: rateLimited ? "rate_limited" : "upstream_error", tried });
});

server.listen(PORT, "0.0.0.0", () => console.log("fallback listening on " + PORT));
