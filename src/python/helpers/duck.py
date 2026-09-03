"""duck helper pack — in-process analytical SQL via duckdb (Tier-1)."""
from typing import Any, List, Optional

import duckdb


def sql(query: str, params: Optional[List[Any]] = None) -> List[dict]:
    """Run a SQL query against an in-memory DuckDB instance. Returns rows as list of dicts."""
    result = duckdb.sql(query, params=params or [])
    cols = [d[0] for d in result.description]
    return [dict(zip(cols, row)) for row in result.fetchall()]


def read_csv(path: str, *, name: Optional[str] = None) -> "duckdb.DuckDBPyRelation":
    """Register a CSV file as a virtual table; returns the relation for chaining."""
    table = name or path.split("/")[-1].split(".")[0].replace("-", "_")
    return duckdb.read_csv(path)


def read_parquet(path: str) -> "duckdb.DuckDBPyRelation":
    """Load a Parquet file as a DuckDB relation."""
    return duckdb.read_parquet(path)


def read_json(path: str) -> "duckdb.DuckDBPyRelation":
    """Load a NDJSON file as a DuckDB relation."""
    return duckdb.read_json(path)
