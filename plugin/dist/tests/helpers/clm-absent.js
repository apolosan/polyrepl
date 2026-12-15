// RF-CLMP-D2: run a CLM test on a machine where pi-clm is NOT installed.
//
// The provider resolution keys on pi-clm's INSTALLATION. A developer machine that
// has pi-clm installed would therefore keep polyrepl's CLM disabled — the correct
// product behavior, but the wrong fixture for the tests that exercise polyrepl's
// OWN CLM. Pointing the agent directory at an empty temp dir makes the machine
// look like a pi without pi-clm, so those tests stay hermetic everywhere.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
const created = [];
/** Point the CLM provider at a pi installation WITHOUT pi-clm. */
export function assumePiClmAbsent() {
    const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-agent-"));
    created.push(agentDir);
    process.env.PI_CODING_AGENT_DIR = agentDir;
}
/** Remove the temp agent dirs created by `assumePiClmAbsent`. */
export function cleanupPiClmAbsent() {
    for (const dir of created.splice(0, created.length)) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        }
        catch {
            /* best effort */
        }
    }
}
