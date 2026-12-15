"""pdf helper pack — PDF text + tables via pdfplumber + PyPDF2 (Tier-1)."""
from typing import Any, Dict, List, Optional

import pdfplumber


def text(path: str, *, page_separator: str = "\n\n") -> str:
    """Extract concatenated text from all pages of a PDF."""
    out = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text() or ""
            out.append(page_text)
    return page_separator.join(out)


def tables(path: str) -> List[List[List[str]]]:
    """Extract all tables. Returns list of pages, each page is a list of rows."""
    out: List[List[List[str]]] = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            try:
                out.append(page.extract_tables() or [])
            except Exception:
                out.append([])
    return out


def metadata(path: str) -> Dict[str, Any]:
    """Extract PDF metadata."""
    with pdfplumber.open(path) as pdf:
        md = pdf.metadata or {}
        return dict(md)


def pages(path: str) -> int:
    """Return the number of pages."""
    with pdfplumber.open(path) as pdf:
        return len(pdf.pages)


# PyPDF2 low-level access (canonical name is lowercase `pypdf2`, import name is `PyPDF2`)
def pypdf2_low_level(path: str) -> int:
    """Demonstrates PyPDF2 is importable; returns reader.numPages."""
    import PyPDF2  # type: ignore
    with open(path, "rb") as fh:
        reader = PyPDF2.PdfReader(fh)
        return len(reader.pages)
