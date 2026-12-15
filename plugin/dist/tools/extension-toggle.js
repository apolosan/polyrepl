import { t } from "../i18n/index.js";
/** Tools protected from the extension toggle — lockout would break self-control. */
// RF-99: only the consolidated `polyrepl` tool is protected — the previous
// `luarepl` and `pyrepl` tools no longer exist (consolidated into polyrepl).
const PROTECTED = new Set(["polyrepl"]);
function otherExtensionNames(api) {
    return new Set(api
        .getAllTools()
        .filter((tool) => tool.sourceInfo?.source !== "builtin" && !PROTECTED.has(tool.name))
        .map((tool) => tool.name));
}
/** RF-120: remove tools from other extensions/MCP from the active set; polyrepl tools + built-ins stay. */
export function deactivateExtensions(api) {
    const targets = otherExtensionNames(api);
    const active = api.getActiveTools();
    const next = active.filter((n) => !targets.has(n));
    if (next.length === active.length) {
        return { changed: false, message: t("extension.alreadyOff") };
    }
    api.setActiveTools(next);
    const removed = active.length - next.length;
    return {
        changed: true,
        message: t("extension.deactivated", { count: removed, remaining: next.length }),
    };
}
/** RF-121: re-add the other-extension tools to the active set, preserving the current selection. */
export function activateExtensions(api) {
    const targets = otherExtensionNames(api);
    const active = new Set(api.getActiveTools());
    const missing = [...targets].filter((n) => !active.has(n));
    if (missing.length === 0) {
        return { changed: false, message: t("extension.nothingToRestore") };
    }
    const next = [...active, ...missing];
    api.setActiveTools(next);
    return {
        changed: true,
        message: t("extension.restored", { count: missing.length, remaining: next.length }),
    };
}
const EXT_USAGE = "usage: /polyrepl extension activate|on|deactivate|off (activates/restores or deactivates the tools from OTHER extensions/MCP; polyrepl tools and built-ins are unaffected)";
/**
 * Routes the `extension` subcommand inside the /polyrepl command (singular per user spec).
 * Returns null if args do not belong to this domain (the caller decides fallback).
 * Throws with a usage message for invalid action (wrong args).
 */
export function handleExtensionSubcommand(parts, api) {
    if (parts[0] !== "extension")
        return null;
    const action = parts[1];
    if (action !== "activate" && action !== "on" && action !== "deactivate" && action !== "off") {
        throw Object.assign(new Error(EXT_USAGE), { usage: true });
    }
    return action === "activate" || action === "on"
        ? activateExtensions(api)
        : deactivateExtensions(api);
}
