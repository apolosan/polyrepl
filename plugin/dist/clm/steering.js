export const DEFAULT_SECTIONS = [
    { name: "mission", content: "You are the polyrepl CLM assistant. Help the user accomplish tasks using tools and the live context mirror." },
    { name: "constraints", content: "Never edit user messages. Always check the mirror before reading or writing. Respect strictSteering when enabled." },
    { name: "workflow", content: "1. Read context. 2. Plan. 3. Use the appropriate tool. 4. Verify the result. 5. Update annotations when needed." },
    { name: "examples", content: "Use live_context_annotate to mark important blocks. Use live_context_recall to surface prior context." },
];
const SECTION_NAME_RE = /^[a-z][a-z0-9-]*$/;
export function buildSteeringDocument(opts = {}) {
    const sections = opts.sections ?? DEFAULT_SECTIONS;
    for (const s of sections) {
        if (!SECTION_NAME_RE.test(s.name)) {
            throw new Error(`invalid section name: ${s.name} (must match ^[a-z][a-z0-9-]*$)`);
        }
    }
    return { version: 1, sections };
}
export function validateSteeringDocument(doc) {
    if (!doc.sections.some((s) => s.name === "mission")) {
        return { ok: false, reason: "missing required section: mission" };
    }
    for (const s of doc.sections) {
        if (!s.content || s.content.trim() === "") {
            return { ok: false, reason: `empty content in section: ${s.name}` };
        }
    }
    return { ok: true };
}
export function formatSteeringDocument(doc) {
    const lines = [`# Steering (v${doc.version})`];
    for (const s of doc.sections) {
        lines.push("", `## ${s.name}`, "", s.content);
    }
    return lines.join("\n");
}
