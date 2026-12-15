"""text helper pack (RF-87/88, M3b3, plan §3.6). Lua text contract (minimal)."""
def lines(s: str):
    if not s:
        return []
    return s.splitlines()

def peek(text: str, n: int) -> str:
    """text.peek(text, n) -> str: first n lines plus a total-count note (print-gating)."""
    ls = str(text).splitlines()
    head = "\n".join(ls[:max(0, int(n))])
    return head + "\n... (%d lines total)" % len(ls) if len(ls) > n else head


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
