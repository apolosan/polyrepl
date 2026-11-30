#!/usr/bin/env node
// Entry of the polyrepl MCP server launched by the Claude Code plugin.
import { runMcpServer } from "./mcp-server.js";

runMcpServer()
  .then(({ done }) => done)
  .then(
    () => process.exit(0),
    (err) => {
      process.stderr.write(`polyrepl MCP server failed: ${err instanceof Error ? err.stack : String(err)}\n`);
      process.exit(1);
    },
  );
