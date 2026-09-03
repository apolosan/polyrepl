// tests/types/node-spawn-override.d.ts
// Ambient override for @types/node: in Node 24, SpawnSyncOptions<T> uses
// NonSharedBuffer instead of Buffer, which breaks the existing test
// `tests/integration/libhub-status.test.ts:59`:
//   const m = /ELAPSED_MS/.exec(r.stdout ?? "");
// because r.stdout is `string | NonSharedBuffer` (not `string`).
//
// We re-declare ONLY the spawnSync overloads that pass `encoding: "utf8"`,
// using Omit<> to preserve every other option field (timeout, cwd, env, ...).
import { SpawnSyncReturns } from "node:child_process";

declare module "node:child_process" {
  function spawnSync(
    command: string,
    options?: Omit<import("node:child_process").SpawnSyncOptions<string>, "encoding"> & { encoding: "utf8" },
  ): SpawnSyncReturns<string>;
  function spawnSync(
    command: string,
    args: readonly string[] | undefined,
    options?: Omit<import("node:child_process").SpawnSyncOptions<string>, "encoding"> & { encoding: "utf8" },
  ): SpawnSyncReturns<string>;
}
