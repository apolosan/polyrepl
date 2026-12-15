"""df helper pack — fast DataFrame via polars (Tier-1)."""
from typing import Any, Optional

import polars as pl


def read_csv(path: str, **kwargs: Any) -> "pl.DataFrame":
    """Read a CSV file into a polars DataFrame."""
    return pl.read_csv(path, **kwargs)


def read_parquet(path: str, **kwargs: Any) -> "pl.DataFrame":
    """Read a Parquet file into a polars DataFrame."""
    return pl.read_parquet(path, **kwargs)


def scan_csv(path: str, **kwargs: Any) -> "pl.LazyFrame":
    """Lazily read a CSV file as a polars LazyFrame."""
    return pl.scan_csv(path, **kwargs)


def concat(dfs: list, **kwargs: Any) -> "pl.DataFrame":
    """Concatenate a list of polars DataFrames."""
    return pl.concat(dfs, **kwargs)


# Expose LazyFrame for type-checking convenience (does not import — polars already loaded)
LazyFrame = pl.LazyFrame
