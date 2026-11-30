// Shared assertion plumbing for the in-container verifiers. No test framework inside
// the image: each step records PASS/FAIL and the process exits 1 if any step failed.
import { execFileSync } from "node:child_process";

export const results = [];

export function run(cmd, args, opts = {}) {
  try {
    const stdout = execFileSync(cmd, args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...opts });
    return { ok: true, code: 0, stdout, stderr: "" };
  } catch (error) {
    return {
      ok: false,
      code: typeof error.status === "number" ? error.status : -1,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? String(error),
    };
  }
}

export async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail: detail ?? "" });
  } catch (error) {
    results.push({ ok: false, name, detail: error.message });
  }
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function finish(host) {
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed += 1;
    console.log(`${r.ok ? "PASS" : "FAIL"} [${host}] ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  }
  console.log(`\n[${host}] ${results.length - failed}/${results.length} checks passed`);
  process.exit(failed === 0 ? 0 : 1);
}
