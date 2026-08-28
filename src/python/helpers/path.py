"""path helper pack (RF-87/88, M3b3, plan §3.6). Lua path contract."""
import os, posixpath as _pp, sys

def basename(p: str) -> str:
    return os.path.basename(p)

def dirname(p: str) -> str:
    return os.path.dirname(p)

def is_absolute(p: str) -> bool:
    return os.path.isabs(p)

def join(*parts) -> str:
    return os.path.join(*parts)

def resolve(p: str) -> str:
    return os.path.realpath(p)

def root() -> str:
    return os.path.dirname(os.path.dirname(os.path.realpath(sys.argv[0] or __file__)))
