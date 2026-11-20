// RF-GOAL-OFF-06: keep the live `.agent/polyrepl-state.json` out of the kill switch during tests.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

process.env.POLYREPL_STATE_ROOT ??= fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-test-state-"));
