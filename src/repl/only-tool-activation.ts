// RF-ONLYTOOL-ANY-20 / RF-ONLYTOOL-ANY-21 — pure, dependency-free planner for the
// lazy activation that makes a target tool dispatchable in onlyTool mode.
// (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3; JEV ruling, pane wM:p1B: activation is
// LAZY at dispatch time — the boundary guard is untouched; an explicit
// `builtin off` / `extension off` veto means "not declared to the model", never
// "unreachable by polyrepl".)
//
// Live-probe evidence (pi 1.5.0): `ctx.getAllTools` does not exist on the tool
// context, so polyrepl cannot tell a registered-but-inactive tool from an
// unknown one by itself; the host-provided registry must be injected. Keeping
// this module pure (no fs, no process, no src/tools/* import) makes every branch
// unit-testable without a backend or a host.
export type ToolFamily = "builtin" | "extension" | "generic";

export interface RegistryEntry {
  name: string;
  sourceInfo?: { source?: string };
}

/** Family of a registered tool; undefined when the name is not in the registry. */
export function familyOf(
  registry: readonly RegistryEntry[],
  name: string,
): ToolFamily | undefined {
  const entry = registry.find((e) => e.name === name);
  if (!entry) return undefined;
  const source = entry.sourceInfo?.source;
  if (source === "builtin") return "builtin";
  if (source === "extension" || source === "sdk") return "extension";
  return "generic";
}

/**
 * Plan the activation needed to make `target` dispatchable.
 * Returns undefined when nothing must change (target already callable, or target
 * not registered). Otherwise: family = the target's family; names = the registry
 * members of that family that are NOT callable (target included when inactive),
 * in registry order.
 */
export function planActivation(opts: {
  target: string;
  callable: readonly string[];
  registry: readonly RegistryEntry[];
}): { family: ToolFamily; names: string[] } | undefined {
  const { target, callable, registry } = opts;
  if (!registry.some((e) => e.name === target)) return undefined;
  if (callable.includes(target)) return undefined;
  const family = familyOf(registry, target);
  if (family === undefined) return undefined;
  const callableSet = new Set(callable);
  const names = registry
    .filter((e) => familyOf(registry, e.name) === family)
    .map((e) => e.name)
    .filter((n) => !callableSet.has(n));
  return { family, names };
}