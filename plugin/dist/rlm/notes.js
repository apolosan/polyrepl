// M4b — RF-21: notes persistentes em .agent/notes/*.md (frontmatter ts).
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
import * as fs from "node:fs";
import * as path from "node:path";
const slugify = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "nota";
export function createNotes(dir, now = () => new Date().toISOString()) {
    fs.mkdirSync(dir, { recursive: true });
    return {
        write(title, body) {
            const file = path.join(dir, `${slugify(title)}.md`);
            fs.writeFileSync(file, `---\nts: ${now()}\ntitle: ${title}\n---\n${body}\n`, "utf8");
            return file;
        },
        read(title) {
            const file = path.join(dir, `${slugify(title)}.md`);
            if (!fs.existsSync(file))
                return null;
            return fs.readFileSync(file, "utf8");
        },
        list() {
            return fs.readdirSync(dir)
                .filter((f) => f.endsWith(".md"))
                .map((f) => f.slice(0, -3))
                .sort();
        },
    };
}
