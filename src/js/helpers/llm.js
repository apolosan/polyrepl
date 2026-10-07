// helpers/llm.js — token-aware text budgeting (RF-JSH-18, mirrors the Python `llm` pack).
(function () {
  const CHARS_PER_TOKEN = 4;

  function estimate(text) { return Math.max(1, Math.ceil(String(text === undefined || text === null ? "" : text).length / CHARS_PER_TOKEN)); }

  helpers.def("llm", "estimate_tokens", "Approximate token count (chars/4 heuristic).",
    [{ name: "text" }],
    function (a) { return estimate(helpers.unwrap(a.text, "text")); });

  helpers.def("llm", "chunk", "Split text into word-boundary chunks within a token budget.",
    [{ name: "text" }, { name: "max_tokens" }, { name: "overlap_tokens" }],
    function (a) {
      const text = String(helpers.unwrap(a.text, "text") === undefined ? "" : helpers.unwrap(a.text, "text"));
      const maxTokens = Math.max(1, Math.floor(typeof a.max_tokens === "number" ? a.max_tokens : 512));
      const overlap = Math.max(0, Math.floor(typeof a.overlap_tokens === "number" ? a.overlap_tokens : 0));
      const maxChars = maxTokens * CHARS_PER_TOKEN;
      const overlapChars = overlap * CHARS_PER_TOKEN;
      const words = text.split(" ");
      const chunks = [];
      let current = [];
      let size = 0;
      for (const word of words) {
        const cost = word.length + (current.length > 0 ? 1 : 0);
        if (size + cost > maxChars && current.length > 0) {
          const body = current.join(" ");
          chunks.push(body);
          const kept = overlapChars > 0 ? body.slice(-overlapChars) : "";
          current = kept.length > 0 ? [kept] : [];
          size = kept.length;
        }
        current.push(word);
        size += word.length + (current.length > 1 ? 1 : 0);
      }
      if (current.length > 0) chunks.push(current.join(" "));
      return chunks.filter(function (c) { return c.length > 0; });
    });

  helpers.def("llm", "pack", "Greedy fit of {name, text} sections into a token budget.",
    [{ name: "sections", type: "array", required: true }, { name: "max_tokens", type: "number", required: true }],
    function (a) {
      const budget = Math.max(0, Math.floor(a.max_tokens));
      const kept = [];
      const dropped = [];
      let used = 0;
      for (const section of a.sections) {
        const cost = estimate(section && section.text);
        if (used + cost <= budget) { kept.push(section && section.name); used += cost; }
        else dropped.push(section && section.name);
      }
      return { kept, dropped, tokens: used, budget };
    });

  helpers.def("llm", "truncate", "Shorten text to fit a token budget (word aware).",
    [{ name: "text" }, { name: "max_tokens", type: "number", required: true }],
    function (a) {
      const text = String(helpers.unwrap(a.text, "text") === undefined ? "" : helpers.unwrap(a.text, "text"));
      const maxChars = Math.max(1, Math.floor(a.max_tokens) * CHARS_PER_TOKEN);
      if (text.length <= maxChars) return text;
      const cut = text.slice(0, maxChars);
      const lastSpace = cut.lastIndexOf(" ");
      return lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
    });

  helpers.def("llm", "head_tail_summary", "First and last n words of a text (cheap context digest).",
    [{ name: "text" }, { name: "n", type: "number" }],
    function (a) {
      const text = String(helpers.unwrap(a.text, "text") === undefined ? "" : helpers.unwrap(a.text, "text"));
      const n = Math.max(1, Math.floor(typeof a.n === "number" ? a.n : 50));
      const words = text.split(/\s+/).filter(function (w) { return w.length > 0; });
      return { head: words.slice(0, n).join(" "), tail: words.slice(Math.max(0, words.length - n)).join(" "), words: words.length };
    });

  helpers.def("llm", "find_import_block", "Top-level require/import lines of a source file (token saver).",
    [{ name: "source" }],
    function (a) {
      const src = String(helpers.unwrap(a.source, "source") === undefined ? "" : helpers.unwrap(a.source, "source"));
      return src.split(String.fromCharCode(10)).filter(function (l) {
        const t = l.trim();
        return t.startsWith("import ") || t.startsWith("const ") && t.includes("require(");
      });
    });
})();
