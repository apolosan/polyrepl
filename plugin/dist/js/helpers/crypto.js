// helpers/crypto.js — digests, encodings, secrets hygiene (node:crypto). Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const crypto = nodeRequire("node:crypto");
  const fs = nodeRequire("node:fs");
  const HEX_OK = /^[0-9a-fA-F]*$/;
  const B64_OK = /^[A-Za-z0-9+/=_-]*$/;
  const SECRET_KEY_HINT = /(token|secret|password|passwd|api[_-]?key|apikey|authorization|cookie|credential|private|session|bearer)/i;
  const SECRET_VALUE_RULES = [
    { rule: "aws_access_key", re: /AKIA[0-9A-Z]{16}/ },
    { rule: "github_token", re: /gh[pousr]_[A-Za-z0-9]{20,}/ },
    { rule: "slack_token", re: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
    { rule: "openai_key", re: /sk-[A-Za-z0-9]{20,}/ },
    { rule: "jwt", re: /eyJ[A-Za-z0-9._-]{20,}/ },
    { rule: "private_key_block", re: /BEGIN [A-Z ]*PRIVATE KEY/ },
    { rule: "long_hex_token", re: /[0-9a-fA-F]{40,}/ },
  ];
  const ok = (v) => [v, null];
  const err = (m) => [null, m];

  function digest(algo, text) {
    try { return crypto.createHash(algo).update(String(text), "utf8").digest("hex"); }
    catch (e) { return err("crypto digest failed: " + String(e && e.message ? e.message : e)); }
  }

  helpers.def("crypto", "sha256", "SHA-256 hex digest of a string.",
    [{ name: "text", required: true }],
    function (a) { return digest("sha256", helpers.unwrap(a.text, "text")); });
  helpers.def("crypto", "sha1", "SHA-1 hex digest (legacy interop only).",
    [{ name: "text", required: true }],
    function (a) { return digest("sha1", helpers.unwrap(a.text, "text")); });
  helpers.def("crypto", "md5", "MD5 hex digest (checksums only, never security).",
    [{ name: "text", required: true }],
    function (a) { return digest("md5", helpers.unwrap(a.text, "text")); });
  helpers.def("crypto", "hash_file", "Hex digest of a file, streamed (default sha256).",
    [{ name: "path", required: true }, { name: "algo" }],
    function (a) {
      try {
        const h = crypto.createHash(a.algo || "sha256");
        h.update(fs.readFileSync(a.path));
        return h.digest("hex");
      } catch (e) { return err("crypto.hash_file: " + String(e && e.message ? e.message : e)); }
    });
  helpers.def("crypto", "hmac", "HMAC hex digest (default algo sha256).",
    [{ name: "algo" }, { name: "key", required: true }, { name: "text", required: true }],
    function (a) {
      try { return crypto.createHmac(a.algo || "sha256", String(a.key)).update(String(a.text), "utf8").digest("hex"); }
      catch (e) { return err("crypto.hmac: " + String(e && e.message ? e.message : e)); }
    });
  helpers.def("crypto", "base64_encode", "Base64 (standard alphabet) of a UTF-8 string.",
    [{ name: "text", required: true }],
    function (a) { return Buffer.from(String(helpers.unwrap(a.text, "text")), "utf8").toString("base64"); });
  helpers.def("crypto", "base64_decode", "Decode standard base64 back to UTF-8.",
    [{ name: "text", required: true }],
    function (a) {
      const s = String(helpers.unwrap(a.text, "text"));
      if (!B64_OK.test(s)) return err("crypto.base64_decode: not valid base64");
      try { return Buffer.from(s, "base64").toString("utf8"); }
      catch (e) { return err("crypto.base64_decode: " + String(e && e.message ? e.message : e)); }
    });
  helpers.def("crypto", "hex_encode", "Hex encoding of a UTF-8 string.",
    [{ name: "text", required: true }],
    function (a) { return Buffer.from(String(helpers.unwrap(a.text, "text")), "utf8").toString("hex"); });
  helpers.def("crypto", "hex_decode", "Decode a hex string back to UTF-8.",
    [{ name: "text", required: true }],
    function (a) {
      const s = String(helpers.unwrap(a.text, "text"));
      if (s.length % 2 !== 0 || !HEX_OK.test(s)) return err("crypto.hex_decode: not valid hex");
      try { return Buffer.from(s, "hex").toString("utf8"); }
      catch (e) { return err("crypto.hex_decode: " + String(e && e.message ? e.message : e)); }
    });
  helpers.def("crypto", "random_bytes", "Cryptographically strong random bytes as hex.",
    [{ name: "n", type: "number", required: true }],
    function (a) {
      if (!Number.isFinite(a.n) || a.n < 1 || a.n > 1024) return err("crypto.random_bytes: n must be between 1 and 1024");
      return crypto.randomBytes(Math.floor(a.n)).toString("hex");
    });
  helpers.def("crypto", "random_int", "Uniform random integer in [min, max] (crypto source).",
    [{ name: "min", type: "number", required: true }, { name: "max", type: "number", required: true }],
    function (a) {
      if (!Number.isInteger(a.min) || !Number.isInteger(a.max) || a.max < a.min) return err("crypto.random_int: need integers with max >= min");
      return crypto.randomInt(a.min, a.max + 1);
    });
  helpers.def("crypto", "random_uuid", "RFC-4122 version 4 UUID.", [], function () { return crypto.randomUUID(); });
  helpers.def("crypto", "timing_safe_equal", "Constant-time comparison of two strings.",
    [{ name: "a", required: true }, { name: "b", required: true }],
    function (a) {
      const x = Buffer.from(String(a.a), "utf8");
      const y = Buffer.from(String(a.b), "utf8");
      if (x.length !== y.length) return false;
      return crypto.timingSafeEqual(x, y);
    });
  helpers.def("crypto", "scrypt_hash", "Password hash: scrypt with a random salt (format scrypt$salt$hash).",
    [{ name: "password", required: true }, { name: "salt" }],
    function (a) {
      try {
        const salt = a.salt ? Buffer.from(String(a.salt), "utf8") : crypto.randomBytes(16);
        const hash = crypto.scryptSync(String(a.password), salt, 32);
        return "scrypt$" + salt.toString("hex") + "$" + hash.toString("hex");
      } catch (e) { return err("crypto.scrypt_hash: " + String(e && e.message ? e.message : e)); }
    });
  helpers.def("crypto", "scrypt_verify", "Verify a password against a scrypt_hash value.",
    [{ name: "password", required: true }, { name: "stored", required: true }],
    function (a) {
      const parts = String(a.stored).split("$");
      if (parts.length !== 3 || parts[0] !== "scrypt") return err("crypto.scrypt_verify: not a scrypt$salt$hash value");
      try {
        const salt = Buffer.from(parts[1], "hex");
        const want = Buffer.from(parts[2], "hex");
        const got = crypto.scryptSync(String(a.password), salt, want.length);
        return crypto.timingSafeEqual(want, got);
      } catch (e) { return err("crypto.scrypt_verify: " + String(e && e.message ? e.message : e)); }
    });
  helpers.def("crypto", "redact", "Mask token-like substrings in a text before logging it.",
    [{ name: "text", required: true }],
    function (a) {
      let out = String(helpers.unwrap(a.text, "text"));
      for (const r of SECRET_VALUE_RULES) out = out.replace(new RegExp(r.re.source, "g"), "[redacted:" + r.rule + "]");
      return out;
    });
  helpers.def("crypto", "is_secret_key", "True when a key NAME looks secret-bearing (for redaction decisions).",
    [{ name: "name", required: true }],
    function (a) { return SECRET_KEY_HINT.test(String(helpers.unwrap(a.name, "name"))); });
  helpers.def("crypto", "scan_file", "Scan a file for secret-looking literals. Returns rule+line only, never the value.",
    [{ name: "path", required: true }],
    function (a) {
      let text = "";
      try { text = fs.readFileSync(a.path, "utf8"); }
      catch (e) { return err("crypto.scan_file: " + String(e && e.message ? e.message : e)); }
      const findings = [];
      const rows = text.split(String.fromCharCode(10));
      for (let i = 0; i < rows.length; i += 1) {
        for (const r of SECRET_VALUE_RULES) {
          if (r.re.test(rows[i])) findings.push({ line: i + 1, rule: r.rule });
        }
      }
      return ok({ path: a.path, findings, count: findings.length });
    });
})();