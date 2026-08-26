// RF-01: construção do chunk de turno — script do usuário codificado como
// string Lua com escapes (\n, \", \\), garantindo UMA linha física única
// (requisito do modo interativo, que lê linhas físicas), executado via
// loadstring/load protegido, com sentinel e canal RET para retornos.

/**
 * Codifica script arbitrário como literal de string Lua em uma só linha física.
 * Escapa barra invertida, aspas, quebras e NUL.
 */
export function quoteLuaString(s: string): string {
  return (
    '"' +
    s
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\0/g, "\\0") +
    '"'
  );
}

export function buildTurnChunk(script: string, nonce: string): string {
  const encoded = quoteLuaString(script);

  // Uma única linha física sempre.
  const chunk =
    `do local __f,__e=(LUAREPL_LOADFN or loadstring or load)(${encoded},"=luarepl_turn");` +
    `if not __f then io.write("<<LUAREPL:${nonce}:ERR:" .. LUAREPL_HEX("compile: " .. tostring(__e)) .. ">>\\n") ` +
    `else local __r={pcall(__f)};` +
    `if not __r[1] then io.write("<<LUAREPL:${nonce}:ERR:" .. LUAREPL_HEX(tostring(__r[2])) .. ">>\\n") ` +
    `else for i=2,#__r do io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(__r[i])).."\\n") end;` +
    `io.write("<<LUAREPL:${nonce}:OK>>\\n") end end end`;

  return chunk;
}
