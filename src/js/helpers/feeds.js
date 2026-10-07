// helpers/feeds.js — RSS 2.0 / Atom parsing without an XML dependency.
(function () {
  const ITEM_RE = /<(item|entry)[^>]*>([^]*?)<[/](item|entry)>/gi;

  function tagText(xml, tag) {
    const re = new RegExp("<" + tag + "[^>]*>([^]*?)<[/]" + tag + ">", "i");
    const m = re.exec(xml);
    if (!m) return "";
    return m[1].replace(/<!\[CDATA\[([^]*?)\]\]>/g, "$1").replace(/<[^>]*>/g, "").trim();
  }
  function attr(xml, tag, name) {
    const re = new RegExp("<" + tag + "[^>]*" + name + "=[\"\']([^\"\']*)[\"\']", "i");
    const m = re.exec(xml);
    return m ? m[1] : "";
  }
  function firstOf(xml, tags) {
    for (const t of tags) { const v = tagText(xml, t); if (v) return v; }
    return "";
  }

  helpers.def("feeds", "parse", "Parse RSS or Atom XML into {title, link, items}. Tuple error on non-XML.",
    [{ name: "xml", required: true }],
    function (a) {
      const xml = String(helpers.unwrap(a.xml, "xml"));
      if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) return [null, "feeds.parse: input is not RSS/Atom XML"];
      const channel = (/<channel[^>]*>([^]*?)<[/]channel>/i.exec(xml) || /<feed[^>]*>([^]*?)<[/]feed>/i.exec(xml));
      const head = channel ? channel[1] : xml;
      const isAtom = /<feed[\s>]/i.test(xml);
      const feedTitle = tagText(head, "title");
      const items = [];
      let m;
      ITEM_RE.lastIndex = 0;
      while ((m = ITEM_RE.exec(xml)) !== null) {
        const body = m[2];
        const link = isAtom ? attr(body, "link", "href") : firstOf(body, ["link", "guid"]);
        items.push({
          title: firstOf(body, ["title"]),
          link,
          published: firstOf(body, isAtom ? ["updated", "published"] : ["pubDate", "dc:date"]),
          author: firstOf(body, isAtom ? ["name"] : ["author", "dc:creator"]),
          summary: firstOf(body, ["description", "summary", "content"]).slice(0, 2000),
        });
      }
      return { title: feedTitle, link: isAtom ? attr(head, "link", "href") : tagText(head, "link"), description: firstOf(head, ["description", "subtitle"]), items, count: items.length, format: isAtom ? "atom" : "rss" };
    });
  helpers.def("feeds", "items", "Items only (title, link, published) from feed XML.",
    [{ name: "xml", required: true }],
    function (a) {
      const parsed = helpers.feeds.parse(a.xml);
      return Array.isArray(parsed) ? parsed : parsed.items;
    });
})();