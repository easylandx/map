var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
var ALLOWED = ["https://easylandx.github.io", "http://localhost:8000", "http://127.0.0.1:8000"];
var MAX_BYTES = 10 * 1024 * 1024;
var SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/;
var SURGE = "https://surge.surge.sh/";
var SURGE_VERSION = "0.59.0";
var TIINY = "https://ext.tiiny.host/v1/upload";
var json = /* @__PURE__ */ __name((body, status, cors) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...cors } }), "json");
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(hmac, "hmac");
var basic = /* @__PURE__ */ __name((user, pass) => "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(user + ":" + pass))), "basic");
var hits = /* @__PURE__ */ new Map();
function tooMany(ip) {
  const now = Date.now(), recent = (hits.get(ip) || []).filter((t) => now - t < 6e5);
  recent.push(now);
  if (hits.size > 5e3) hits.clear();
  hits.set(ip, recent);
  return recent.length > 10;
}
__name(tooMany, "tooMany");
async function surgeCall(path, authorization) {
  const r = await fetch(SURGE + path, { method: "POST", headers: { authorization, accept: "application/json", "content-type": "application/json", version: SURGE_VERSION }, body: "{}", redirect: "manual" });
  const text = await r.text();
  let data = {};
  try {
    data = JSON.parse(text) || {};
  } catch {
  }
  return { r, data };
}
__name(surgeCall, "surgeCall");
function surgeError(r, data) {
  if (data.details?.mfa) return "This Surge account uses two-factor login, so a password cannot create a token. Paste a token from the Surge command line instead.";
  const list = [data.messages, data.errors].find((x) => Array.isArray(x) && x.length);
  const said = list ? list.join(". ") : data.error || data.msg || r.headers.get("reason");
  if (typeof said === "string" && said) return said;
  if (r.status === 401) return "Surge did not accept that email and password.";
  if (r.status === 429) return "Too many new Surge accounts right now. Try again later.";
  return "Surge returned " + r.status;
}
__name(surgeError, "surgeError");
var sendVerification = /* @__PURE__ */ __name((token) => surgeCall("verification", basic("token", token)), "sendVerification");
var mailState = /* @__PURE__ */ __name((d) => ({ verified: !!d.verified, sent: !!d.sent }), "mailState");
async function surgeToken(body, cors) {
  const email = String(body.email || "").trim(), password = String(body.password || "");
  if (!/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(email) || email.length > 200) return json({ ok: false, error: "Type a valid email address." }, 400, cors);
  if (!password || password.length > 200) return json({ ok: false, error: "Type a password for Surge." }, 400, cors);
  const { r, data } = await surgeCall("token", basic(email, password));
  if (!r.ok || !data.token) return json({ ok: false, error: surgeError(r, data) }, r.ok ? 502 : r.status, cors);
  let mail = {};
  try {
    mail = (await sendVerification(data.token)).data;
  } catch {
  }
  return json({ ok: true, token: data.token, ...mailState(mail) }, 200, cors);
}
__name(surgeToken, "surgeToken");
async function surgeVerify(body, cors) {
  const token = String(body.token || "").trim();
  if (!/^[\x21-\x7e]{8,200}$/.test(token)) return json({ ok: false, error: "That Surge token does not look right." }, 400, cors);
  const { r, data } = await sendVerification(token);
  if (!r.ok) return json({ ok: false, error: surgeError(r, data) }, r.status, cors);
  return json({ ok: true, ...mailState(data) }, 200, cors);
}
__name(surgeVerify, "surgeVerify");
async function publishSurge(form, cors) {
  const slug = String(form.get("slug") || ""), token = String(form.get("token") || "").trim(), archive = form.get("archive");
  const count = Number(form.get("fileCount")), size = Number(form.get("projectSize"));
  if (!SLUG.test(slug)) return json({ error: "Use 1-40 lowercase letters, numbers or hyphens for the page name." }, 400, cors);
  if (!/^[\x21-\x7e]{8,200}$/.test(token)) return json({ error: "That Surge token does not look right." }, 400, cors);
  if (!archive || typeof archive === "string" || !(count > 0 && count <= 20) || !(size > 0)) return json({ error: "Missing site files." }, 400, cors);
  if (archive.size > MAX_BYTES) return json({ error: "The site is too large. Use fewer photos." }, 413, cors);
  const r = await fetch(SURGE + slug + ".surge.sh", {
    method: "PUT",
    headers: {
      authorization: "Basic " + btoa("token:" + token),
      "content-type": "application/gzip",
      accept: "application/x-ndjson",
      version: SURGE_VERSION,
      "file-count": String(count),
      "project-size": String(size)
    },
    body: await archive.arrayBuffer()
  });
  if (!r.ok) {
    const fallback = { 401: "Surge rejected the token.", 403: "That name belongs to someone else, or your token cannot publish it.", 429: "Surge rate limit reached. Try again later." };
    return json({ error: r.headers.get("reason") || fallback[r.status] || "Surge returned " + r.status }, r.status, cors);
  }
  return new Response(r.body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", ...cors } });
}
__name(publishSurge, "publishSurge");
async function publishTiiny(form, env, cors) {
  if (!env.TIINY_API_KEY) return json({ error: "Tiiny Host is not set up on this server." }, 503, cors);
  if (env.TIINY_OPEN !== "true") {
    if (!env.PUBLISH_CODE) return json({ error: "Tiiny publishing is closed: the owner has not set an access code." }, 503, cors);
    const given = await hmac(env.TIINY_API_KEY, "code:" + String(form.get("code") || ""));
    if (given !== await hmac(env.TIINY_API_KEY, "code:" + env.PUBLISH_CODE)) return json({ error: "Wrong access code." }, 401, cors);
  }
  const slug = String(form.get("slug") || ""), file = form.get("file");
  if (!SLUG.test(slug)) return json({ error: "Use 1-40 lowercase letters, numbers or hyphens for the page name." }, 400, cors);
  if (!file || typeof file === "string") return json({ error: "Missing ZIP file." }, 400, cors);
  if (file.size > MAX_BYTES) return json({ error: "The site is too large. Use fewer photos." }, 413, cors);
  const editToken = await hmac(env.TIINY_API_KEY, "site:" + slug);
  const out = new FormData();
  out.set("files", new File([file], slug + ".zip", { type: "application/zip" }));
  out.set("domain", slug + ".tiiny.site");
  const r = await fetch(TIINY, { method: form.get("editToken") === editToken ? "PUT" : "POST", headers: { "x-api-key": env.TIINY_API_KEY }, body: out });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false) {
    return json({ error: d.message || d.error || d.code || "Tiiny Host returned " + r.status }, r.ok ? 502 : r.status, cors);
  }
  const link = typeof d.data?.link === "string" ? d.data.link : slug + ".tiiny.site";
  return json({ url: "https://" + link.replace(/^https?:\/\//, ""), preview: !!d.data?.inPreviewMode, editToken }, 200, cors);
}
__name(publishTiiny, "publishTiiny");
async function image(url, cors) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return json({ error: "Bad image address." }, 400, cors);
  }
  if (u.protocol !== "https:" || u.hostname !== "upload.wikimedia.org") return json({ error: "Only Wikimedia images are allowed." }, 400, cors);
  const r = await fetch(u, { headers: { "user-agent": "Pop/1.0 (https://easylandx.github.io/pop/)" }, redirect: "manual" });
  const type = r.headers.get("content-type") || "";
  if (!r.ok || !/^image\/(jpeg|png)/.test(type)) return json({ error: "Could not get that image." }, 502, cors);
  return new Response(r.body, { headers: { "content-type": type, "cache-control": "public, max-age=86400", ...cors } });
}
__name(image, "image");
var searches = /* @__PURE__ */ new Map();
function tooManySearches(ip) {
  const now = Date.now(), recent = (searches.get(ip) || []).filter((t) => now - t < 6e5);
  if (recent.length >= 60) return true;
  recent.push(now);
  if (searches.size > 5e3) searches.clear();
  searches.set(ip, recent);
  return false;
}
__name(tooManySearches, "tooManySearches");
async function findWeb(q, env, cors) {
  if (!env.TAVILY_API_KEY) return json({ error: "TAVILY_API_KEY is not set on this server." }, 503, cors);
  q = q.trim().slice(0, 300);
  if (q.length < 3) return json({ error: "Missing search text." }, 400, cors);
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { authorization: "Bearer " + env.TAVILY_API_KEY.trim(), "content-type": "application/json" },
    body: JSON.stringify({ query: q, search_depth: "basic", max_results: 8 })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: "Tavily returned " + r.status }, 502, cors);
  const results = (d.results || []).map((x) => ({ u: String(x.url || ""), t: String(x.title || ""), s: String(x.content || "").slice(0, 400) }));
  return json({ results }, 200, cors);
}
__name(findWeb, "findWeb");
var worker_default = {
  async fetch(req, env) {
    const origin = req.headers.get("origin") || "";
    if (!ALLOWED.includes(origin)) return json({ error: "Forbidden" }, 403, { vary: "origin" });
    const cors = { "access-control-allow-origin": origin, vary: "origin" };
    if (req.method === "OPTIONS") return new Response(null, { headers: { ...cors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } });
    const url = new URL(req.url);
    try {
      if (req.method === "POST" && (url.pathname === "/api/surge-token" || url.pathname === "/api/surge-verify")) {
        if (tooMany(req.headers.get("cf-connecting-ip") || "?")) return json({ ok: false, error: "Too many tries. Wait 10 minutes." }, 429, cors);
        const text = await req.text();
        let body = null;
        if (text.length <= 2e3) try {
          body = JSON.parse(text);
        } catch {
        }
        if (!body) return json({ ok: false, error: "Bad request." }, 400, cors);
        return url.pathname === "/api/surge-token" ? await surgeToken(body, cors) : await surgeVerify(body, cors);
      }
      if (req.method === "GET" && url.pathname === "/api/find-web") {
        if (tooManySearches(req.headers.get("cf-connecting-ip") || "?")) return json({ error: "Too many searches. Wait 10 minutes." }, 429, cors);
        return await findWeb(url.searchParams.get("q") || "", env, cors);
      }
      if (req.method === "GET" && url.pathname === "/api/image") return await image(url.searchParams.get("url") || "", cors);
      if (req.method === "POST" && (url.pathname === "/api/publish-surge" || url.pathname === "/api/publish-tiiny")) {
        if (Number(req.headers.get("content-length") || 0) > MAX_BYTES + 65536) return json({ error: "The site is too large. Use fewer photos." }, 413, cors);
        const form = await req.formData();
        return url.pathname === "/api/publish-surge" ? await publishSurge(form, cors) : await publishTiiny(form, env, cors);
      }
      return json({ error: "Not found" }, 404, cors);
    } catch (e) {
      console.error(e.message);
      return json({ error: "The publishing server had a problem. Try again." }, 500, cors);
    }
  }
};
export {
  worker_default as default
};
