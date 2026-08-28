"""text helper pack (RF-87/88, M3b3, plan §3.6). Lua text contract (minimal)."""
def lines(s: str):
    if not s:
        return []
    return s.splitlines()

def md_table(rows) -> str:
    if not rows:
        return ""
    head, *body = rows
    cols = len(head)
    out = ["| " + " | ".join(str(c) for c in head) + " |"]
    out.append("|" + "|".join("---" for _ in range(cols)) + "|")
    for r in body:
        out.append("| " + " | ".join(str(c) for c in r) + " |")
    return "\n".join(out)
