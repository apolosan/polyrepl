// helpers/web.js — HTTP via global fetch with timeouts and bounded bodies. Zero deps.
(function () {
  const DEFAULT_TIMEOUT = 30000;
  const DEFAULT_MAX_BYTES = 65536;

  function clip(text, maxBytes) {
    const s = String(text === undefined || text === null ? "" : text);
    if (Buffer.byteLength(s, "utf8") <= maxBytes) return { body: s, truncated: false };
    return { body: s.slice(0, maxBytes) + String.fromCharCode(10) + "[body truncated at " + maxBytes + " bytes]", truncated: true };
  }

  async function request(method, url, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const timeoutMs = typeof o.timeout_ms === "number" ? o.timeout_ms : DEFAULT_TIMEOUT;
    const maxBytes = typeof o.max_bytes === "number" ? o.max_bytes : DEFAULT_MAX_BYTES;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();
    try {
      const res = await fetch(url, {
        method, headers: o.headers || undefined, body: o.body === undefined ? undefined : o.body,
        signal: controller.signal, redirect: o.redirect || "follow",
      });
      const raw = o.raw ? await res.text() : await res.text();
      const clipped = clip(raw, maxBytes);
      const headers = {};
      res.headers.forEach(function (value, key) { headers[key] = value; });
      return {
        ok: res.ok, status: res.status, status_text: res.statusText, headers,
        body: clipped.body, truncated: clipped.truncated, bytes: Buffer.byteLength(raw, "utf8"),
        final_url: res.url, timed_out: false, error: null, duration_ms: Date.now() - startedAt,
      };
    } catch (e) {
      const timedOut = Boolean(e && (e.name === "AbortError" || e.code === "ABORT_ERR"));
      return {
        ok: false, status: 0, status_text: "", headers: {}, body: "", truncated: false, bytes: 0,
        final_url: url, timed_out: timedOut,
        error: timedOut ? "web: request timeout after " + timeoutMs + " ms" : "web: " + String(e && e.message ? e.message : e),
        duration_ms: Date.now() - startedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function urlOf(a) { return helpers.unwrap(a.url, "url"); }

  helpers.def("web", "get", "HTTP GET. Returns {status, headers, body, timed_out, error}; never throws.",
    [{ name: "url", required: true }, { name: "timeout_ms" }, { name: "max_bytes" }, { name: "headers" }],
    async function (a) { return request("GET", urlOf(a), a); });
  helpers.def("web", "head", "HTTP HEAD (status and headers only).",
    [{ name: "url", required: true }, { name: "timeout_ms" }],
    async function (a) { return request("HEAD", urlOf(a), a); });
  helpers.def("web", "post", "HTTP POST with a text body and optional JSON flag.",
    [{ name: "url", required: true }, { name: "body" }, { name: "json" }, { name: "timeout_ms" }, { name: "headers" }],
    async function (a) {
      const headers = Object.assign({}, a.headers || {});
      let body = a.body === undefined ? "" : a.body;
      if (a.json === true) { headers["content-type"] = "application/json"; body = typeof body === "string" ? body : JSON.stringify(body); }
      return request("POST", urlOf(a), Object.assign({}, a, { headers, body }));
    });
  helpers.def("web", "text", "HTTP GET returning the body as text.",
    [{ name: "url", required: true }, { name: "timeout_ms" }, { name: "max_bytes" }],
    async function (a) {
      const res = await request("GET", urlOf(a), a);
      return { body: res.body, truncated: res.truncated, status: res.status, timed_out: res.timed_out, error: res.error };
    });
  helpers.def("web", "json", "HTTP GET returning the parsed JSON body ({body, status, error}).",
    [{ name: "url", required: true }, { name: "timeout_ms" }, { name: "max_bytes" }],
    async function (a) {
      const res = await request("GET", urlOf(a), a);
      if (res.error) return { body: null, status: res.status, timed_out: res.timed_out, error: res.error };
      try { return { body: JSON.parse(res.body), status: res.status, timed_out: false, error: null }; }
      catch (e) { return { body: null, status: res.status, timed_out: false, error: "web.json: invalid JSON: " + String(e && e.message ? e.message : e) }; }
    });
  helpers.def("web", "status", "HTTP status code only (0 when the request failed).",
    [{ name: "url", required: true }, { name: "timeout_ms" }],
    async function (a) { return (await request("GET", urlOf(a), a)).status; });
  helpers.def("web", "download", "Download a URL to a file. Returns [path, error].",
    [{ name: "url", required: true }, { name: "path", required: true }, { name: "timeout_ms" }, { name: "max_bytes" }],
    async function (a) {
      const fs = globalThis.require("node:fs");
      const res = await request("GET", a.url, Object.assign({}, a, { max_bytes: typeof a.max_bytes === "number" ? a.max_bytes : 8 * 1024 * 1024 }));
      if (res.error) return [null, res.error];
      try { fs.writeFileSync(a.path, res.body, "utf8"); return [a.path, null]; }
      catch (e) { return [null, "web.download: " + String(e && e.message ? e.message : e)]; }
    });
})();