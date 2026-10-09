// src/clm/steering.ts
// RF-CLM-041: complete steering document (loaded into LLM via before_agent_start).
export interface SteeringSection {
  name: string;
  content: string;
}

export interface SteeringDocument {
  version: 1;
  sections: SteeringSection[];
}

export interface BuildOpts {
  sections?: SteeringSection[];
}

export const DEFAULT_SECTIONS: SteeringSection[] = [
  { name: "mission", content: "You are the polyrepl CLM assistant. Help the user accomplish tasks using tools and the live context mirror." },
  { name: "constraints", content: "Never edit user messages. Always check the mirror before reading or writing. Respect strictSteering when enabled." },
  { name: "workflow", content: "1. Read context. 2. Plan. 3. Use the appropriate tool. 4. Verify the result. 5. Update annotations when needed." },
  { name: "examples", content: "Use live_context_annotate to mark important blocks. Use live_context_recall to surface prior context." },
];

const SECTION_NAME_RE = /^[a-z][a-z0-9-]*$/;

export function buildSteeringDocument(opts: BuildOpts = {}): SteeringDocument {
  const sections = opts.sections ?? DEFAULT_SECTIONS;
  for (const s of sections) {
    if (!SECTION_NAME_RE.test(s.name)) {
      throw new Error(`invalid section name: ${s.name} (must match ^[a-z][a-z0-9-]*$)`);
    }
  }
  return { version: 1, sections };
}

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

export function validateSteeringDocument(doc: SteeringDocument): ValidationResult {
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

export function formatSteeringDocument(doc: SteeringDocument): string {
  const lines: string[] = [`# Steering (v${doc.version})`];
  for (const s of doc.sections) {
    lines.push("", `## ${s.name}`, "", s.content);
  }
  return lines.join("\n");
}
