// helpers/dates.js — UTC-first date arithmetic and formatting. Zero deps.
(function () {
  const DAY = 86400000;
  const pad = (n, w) => String(n).padStart(w || 2, "0");

  function toDate(value) {
    if (value instanceof Date) return value;
    if (typeof value === "number") return new Date(value);
    const s = String(value);
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return new Date(s + "T00:00:00.000Z");
    return new Date(s);
  }
  function isoDay(d) { return d.toISOString().slice(0, 10); }

  helpers.def("dates", "now", "Current UTC timestamp (iso, epoch_ms, date).", [], function () {
    const d = new Date();
    return { iso: d.toISOString(), epoch_ms: d.getTime(), date: isoDay(d) };
  });
  helpers.def("dates", "parse", "Parse a date string or epoch ms into {iso, epoch_ms, date, year, month, day}.",
    [{ name: "value", required: true }],
    function (a) {
      const d = toDate(helpers.unwrap(a.value, "value"));
      if (Number.isNaN(d.getTime())) return [null, "dates.parse: invalid date"];
      return { iso: d.toISOString(), epoch_ms: d.getTime(), date: isoDay(d), year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
    });
  helpers.def("dates", "format", "Format a date as YYYY-MM-DD HH:mm:ss (UTC) or a custom pattern.",
    [{ name: "value", required: true }, { name: "pattern" }],
    function (a) {
      const d = toDate(helpers.unwrap(a.value, "value"));
      if (Number.isNaN(d.getTime())) return [null, "dates.format: invalid date"];
      const p = a.pattern || "YYYY-MM-DD HH:mm:ss";
      return p
        .replace("YYYY", String(d.getUTCFullYear()))
        .replace("MM", pad(d.getUTCMonth() + 1))
        .replace("DD", pad(d.getUTCDate()))
        .replace("HH", pad(d.getUTCHours()))
        .replace("mm", pad(d.getUTCMinutes()))
        .replace("ss", pad(d.getUTCSeconds()));
    });
  helpers.def("dates", "add", "Add (or subtract) days/months/years to a date; returns YYYY-MM-DD.",
    [{ name: "date", required: true }, { name: "days" }, { name: "months" }, { name: "years" }],
    function (a) {
      const d = toDate(a.date);
      if (Number.isNaN(d.getTime())) return [null, "dates.add: invalid date"];
      const y = d.getUTCFullYear() + (a.years || 0);
      const mo = d.getUTCMonth() + (a.months || 0);
      const day = d.getUTCDate() + (a.days || 0);
      return isoDay(new Date(Date.UTC(y, mo, day)));
    });
  helpers.def("dates", "diff", "Whole days from `from` to `to` (positive when to is later).",
    [{ name: "from", required: true }, { name: "to", required: true }],
    function (a) {
      const x = toDate(a.from), y = toDate(a.to);
      if (Number.isNaN(x.getTime()) || Number.isNaN(y.getTime())) return [null, "dates.diff: invalid date"];
      return Math.round((Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate()) - Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())) / DAY);
    });
  helpers.def("dates", "range", "Inclusive list of YYYY-MM-DD between two dates (bounded to 1000 entries).",
    [{ name: "from", required: true }, { name: "to", required: true }],
    function (a) {
      const out = [];
      let cur = toDate(a.from);
      const end = toDate(a.to);
      if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime())) return [null, "dates.range: invalid date"];
      const guard = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
      while (Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate()) <= guard && out.length < 1000) {
        out.push(isoDay(cur));
        cur = new Date(cur.getTime() + DAY);
      }
      return out;
    });
  helpers.def("dates", "start_of", "Start of the day/week/month/year containing the date (YYYY-MM-DD).",
    [{ name: "date", required: true }, { name: "unit" }],
    function (a) {
      const d = toDate(a.date);
      if (Number.isNaN(d.getTime())) return [null, "dates.start_of: invalid date"];
      const unit = a.unit || "day";
      if (unit === "month") return isoDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
      if (unit === "year") return isoDay(new Date(Date.UTC(d.getUTCFullYear(), 0, 1)));
      if (unit === "week") {
        const dow = (d.getUTCDay() + 6) % 7;
        return isoDay(new Date(d.getTime() - dow * DAY));
      }
      return isoDay(d);
    });
  helpers.def("dates", "today", "Current UTC date as YYYY-MM-DD.", [], function () { return isoDay(new Date()); });
  helpers.def("dates", "iso_to_unix", "ISO timestamp -> Unix seconds.",
    [{ name: "s" }],
    function (a) {
      const d = toDate(helpers.unwrap(a.s, "s"));
      if (Number.isNaN(d.getTime())) return [null, "dates.iso_to_unix: invalid date"];
      return Math.floor(d.getTime() / 1000);
    });
  helpers.def("dates", "unix_to_iso", "Unix seconds -> ISO timestamp.",
    [{ name: "t", required: true }],
    function (a) {
      const d = new Date(Number(helpers.unwrap(a.t, "t")) * 1000);
      if (Number.isNaN(d.getTime())) return [null, "dates.unix_to_iso: invalid timestamp"];
      return d.toISOString();
    });
  helpers.def("dates", "shift", "Shift an ISO timestamp by days/hours/minutes/seconds.",
    [{ name: "s" }, { name: "days" }, { name: "hours" }, { name: "minutes" }, { name: "seconds" }],
    function (a) {
      const d = toDate(helpers.unwrap(a.s, "s"));
      if (Number.isNaN(d.getTime())) return [null, "dates.shift: invalid date"];
      const delta = (a.days || 0) * DAY + (a.hours || 0) * 3600000 + (a.minutes || 0) * 60000 + (a.seconds || 0) * 1000;
      return new Date(d.getTime() + delta).toISOString();
    });
  helpers.def("dates", "relativedelta", "Difference between two timestamps as days/hours/minutes/seconds.",
    [{ name: "a" }, { name: "b" }],
    function (a) {
      const from = toDate(a.a), to = toDate(a.b);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return [null, "dates.relativedelta: invalid date"];
      let ms = to.getTime() - from.getTime();
      const sign = ms < 0 ? -1 : 1;
      ms = Math.abs(ms);
      const days = Math.floor(ms / DAY);
      const hours = Math.floor((ms % DAY) / 3600000);
      const minutes = Math.floor((ms % 3600000) / 60000);
      const seconds = Math.floor((ms % 60000) / 1000);
      return { days: days * sign, hours, minutes, seconds, total_seconds: Math.round((to.getTime() - from.getTime()) / 1000) };
    });
  helpers.def("dates", "is_valid", "True when the value parses as a date.",
    [{ name: "value", required: true }],
    function (a) { return !Number.isNaN(toDate(helpers.unwrap(a.value, "value")).getTime()); });
})();