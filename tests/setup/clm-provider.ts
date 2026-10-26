// RF-CLMP-D2: the test suite runs against a pi WITHOUT pi-clm installed.
//
// polyrepl's CLM is only active when pi-clm is absent (the provider resolution
// keys on INSTALLATION). A developer machine that has pi-clm installed would
// therefore keep polyrepl's CLM disabled — the correct product behavior, but the
// wrong fixture for the tests that exercise polyrepl's OWN CLM. Pointing the
// agent directory at an empty temp dir makes the machine look like a pi without
// pi-clm, so those tests stay hermetic on every machine.
//
// The delegation path is exercised EXPLICITLY by the cases that set
// `POLYREPL_CLM_PROVIDER` themselves (tests/unit/clm/provider.test.ts and the
// RF-CLMP-I block in tests/integration/clm/extension-wiring.test.ts).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
