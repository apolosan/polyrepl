"""helpers/libs.py -- RF-911..RF-913: the agent's library ORIENTATION pack.

The user requirement (2026-09-16): after `/polyrepl libraries install`, every polyrepl turn must leave the
agent knowing WHICH library to use, for WHICH purpose, in WHICH way and at maximum efficiency. This pack is
the machine-readable half of that orientation -- the prose half lives in docs/LIBRARIES_REPORT.md
(sections 4-24) and in the oriented polyrepl tool description/guidelines.

Design (Restriction 3): Blackboard -- one shared, deterministic knowledge source the decision maker (the
agent) consults on demand; no model call, no heuristics that drift between turns.
"""

from __future__ import annotations

import importlib.util
from typing import Any, Dict, List, Optional

__all__ = ["roles", "guide", "available", "route", "report_path"]

#: Canonical order == priority when two libraries score the same in `route()`.
CORE: tuple = ("numpy", "scipy", "pandas", "scikit-learn", "torch", "sympy", "numba", "langgraph",
               "keras", "tensorflow", "matplotlib")

#: One terse role per library -- the cheapest orientation the agent can read (RF-912).
_ROLES: Dict[str, str] = {
    "numpy": "dense arrays + vectorized math",
    "scipy": "numerical algorithms (optimize/ODEs/stats)",
    "pandas": "labeled tables + time series",
    "scikit-learn": "classical ML pipelines",
    "torch": "tensors + autograd + GPU deep learning",
    "sympy": "exact symbolic mathematics",
    "numba": "LLVM JIT for numeric loops",
    "langgraph": "durable stateful agent graphs",
    "keras": "high-level multi-backend models",
    "tensorflow": "graph/distributed training + serving",
    "matplotlib": "publication-quality figures",
}

#: Detailed cards. `helper` names the in-REPL helper pack that already wraps the job (helper-first rule).
_CARDS: Dict[str, Dict[str, Any]] = {
    "numpy": {
        "role": _ROLES["numpy"],
        "use_when": "homogeneous numeric data in memory; reshaping, broadcasting, linear algebra, random.",
        "avoid_when": "labeled/mixed-type tables (pandas) or per-element Python loops (vectorize or Numba).",
        "api": "np.array/arange, ndarray.reshape, @/np.matmul, np.einsum, np.linalg, np.random.default_rng.",
        "helper": "helpers.stats.* for summaries; helpers.df / helpers.duck for tabular data.",
        "see_also": "docs/LIBRARIES_REPORT.md section 4",
    },
    "scipy": {
        "role": _ROLES["scipy"],
        "use_when": "optimization, integration/ODEs, interpolation, signal, statistics, sparse, spatial.",
        "avoid_when": "model selection and pipelines (scikit-learn); dense array basics (numpy).",
        "api": "optimize.minimize/least_squares/curve_fit, integrate.solve_ivp, stats.ttest_ind, signal.filtfilt.",
        "helper": "helpers.stats.* for descriptive stats; helpers.stats.correl/percentile before reaching for SciPy.",
        "see_also": "docs/LIBRARIES_REPORT.md section 5",
    },
    "pandas": {
        "role": _ROLES["pandas"],
        "use_when": "CSV/Excel/SQL tables, joins, groupby, resampling, rolling windows, missing data.",
        "avoid_when": "10^8+ rows (DuckDB/Polars via helpers.duck / helpers.df) or row-wise .apply loops.",
        "api": "read_csv, DataFrame.loc/iloc, groupby.agg, merge, resample, rolling, .str/.dt accessors.",
        "helper": "helpers.df.read_csv (polars), helpers.duck.sql (DuckDB) -- use them for big or one-shot tables; helpers.data.* for small JSON/CSV lists.",
        "see_also": "docs/LIBRARIES_REPORT.md section 6",
    },
    "scikit-learn": {
        "role": _ROLES["scikit-learn"],
        "use_when": "tabular classification/regression/clustering with cross-validation, metrics, tuning.",
        "avoid_when": "images/text/deep nets (torch/keras) or GPU training.",
        "api": "make_pipeline, ColumnTransformer, HistGradientBoosting*, cross_val_score, GridSearchCV.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 7",
    },
    "torch": {
        "role": _ROLES["torch"],
        "use_when": "neural networks, autograd, GPU tensors, custom differentiable code.",
        "avoid_when": "small tabular problems (scikit-learn) or pure array math (numpy).",
        "api": "torch.tensor, nn.Module, optim.AdamW, DataLoader, torch.compile, no_grad/autocast.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 8",
    },
    "sympy": {
        "role": _ROLES["sympy"],
        "use_when": "exact algebra, derivatives/integrals/limits, closed-form derivation, units.",
        "avoid_when": "numeric work at scale -- derive symbolically, then lambdify to numpy/torch.",
        "api": "symbols, simplify/factor, diff, integrate, solve/dsolve, lambdify.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 11",
    },
    "numba": {
        "role": _ROLES["numba"],
        "use_when": "hot nested loops over arrays/simulations that stay in typed NumPy-land.",
        "avoid_when": "code touching pandas or arbitrary objects (object mode == Python speed).",
        "api": "@njit(cache=True), prange, @vectorize, fastmath, numba.cuda.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 12",
    },
    "langgraph": {
        "role": _ROLES["langgraph"],
        "use_when": "stateful multi-step agent flows needing persistence, resume and human approval.",
        "avoid_when": "linear deterministic pipelines (plain functions) or LLM-free ETL.",
        "api": "StateGraph, add_node/add_conditional_edges, checkpointer, interrupt/Command, astream.",
        "helper": "helpers.lcg.compile / helpers.lcg.invoke / helpers.lcg.store (degrade when absent).",
        "see_also": "docs/LIBRARIES_REPORT.md section 14",
    },
    "keras": {
        "role": _ROLES["keras"],
        "use_when": "standard architectures declared quickly, portable across TensorFlow/JAX/PyTorch.",
        "avoid_when": "exotic kernels or dynamic graph surgery (go to the backend directly).",
        "api": "Sequential/Functional, compile/fit, callbacks.EarlyStopping, keras.ops, save/export.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 9",
    },
    "tensorflow": {
        "role": _ROLES["tensorflow"],
        "use_when": "production serving (Serving/TFLite/TF-JS), multi-worker and TPU training, tf.data.",
        "avoid_when": "quick research prototypes (torch) or tabular scikit-learn workloads.",
        "api": "tf.function, tf.GradientTape, tf.data.Dataset, tf.distribute, SavedModel.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 10",
    },
    "matplotlib": {
        "role": _ROLES["matplotlib"],
        "use_when": "static figures for reports/PDF with full control; headless rendering.",
        "avoid_when": "interactive dashboards (plotly/bokeh); always matplotlib.use('Agg') + plt.close(fig).",
        "api": "subplots, ax.plot/scatter/hist/imshow, constrained_layout, savefig, colormaps.",
        "helper": "",
        "see_also": "docs/LIBRARIES_REPORT.md section 13",
    },
}

#: Deterministic decision table for `route()` (keyword -> weighted vote).
_ROUTES: tuple = (
    ("langgraph", ("langgraph", "agent graph", "checkpoint", "durable", "human in the loop"), 4),
    ("scikit-learn", ("classifier", "regression", "cross-validation", "cross_val", "gradient boosting",
                      "random forest", "clustering", "pipeline", "gridsearch"), 3),
    ("torch", ("neural network", "autograd", "gpu", "deep learning", "backprop", "embedding model",
               "transformer"), 4),
    ("keras", ("keras", "multi-backend", "sequential model"), 4),
    ("tensorflow", ("tf-serving", "tensorflow serving", "tflite", "tf.data", "distributed training"), 4),
    ("sympy", ("symbolic", "derive", "derivative", "integral", "closed form", "exact solution",
               "simplify expression"), 4),
    ("numba", ("numba", "jit", "nested loop", "speed up", "compile the loop", "tight loop"), 4),
    ("scipy", ("differential equation", "optimize", "optimization", "interpolate", "filter",
               "signal processing", "sparse", "hypothesis test", "curve fit"), 4),
    ("matplotlib", ("plot", "figure", "chart", "histogram plot", "publication quality"), 4),
    ("pandas", ("dataframe", "csv", "excel", "group by", "groupby", "join two", "merge tables",
                "time series", "resample", "rolling"), 4),
    ("numpy", ("array", "vectorized", "vectorize", "broadcasting", "matrix", "linear algebra",
               "random numbers"), 2),
)

#: How many libraries `route()` may recommend (keeps the answer cheap for the model).
MAX_ROUTES = 3


def roles() -> Dict[str, str]:
    """One terse role per named library -- the cheapest possible orientation map."""
    return {name: _ROLES[name] for name in CORE}


def guide(name: str) -> Optional[Dict[str, Any]]:
    """Full orientation card for `name` (None when the library is not one of the oriented eleven)."""
    if name not in _CARDS:
        return None
    card = dict(_CARDS[name])
    card["name"] = name
    card["available"] = _importable(name)
    return card


def available() -> List[str]:
    """Which of the oriented libraries THIS interpreter can import right now (no imports)."""
    return [name for name in CORE if _importable(name)]


def route(task: str) -> List[str]:
    """Deterministic keyword router: `task` -> the best libraries, highest score first (max 3)."""
    text = str(task or "").lower()
    if not text.strip():
        return []
    scores: Dict[str, int] = {}
    for name, keywords, weight in _ROUTES:
        hits = sum(1 for keyword in keywords if keyword in text)
        if hits:
            scores[name] = scores.get(name, 0) + hits * weight
    ranked = sorted(scores.items(), key=lambda item: (-item[1], CORE.index(item[0])))
    return [name for name, _score in ranked[:MAX_ROUTES]]


def report_path() -> str:
    """Canonical prose reference for the orientation (single source of truth)."""
    return "docs/LIBRARIES_REPORT.md"


def _importable(import_name: str) -> bool:
    try:
        return importlib.util.find_spec(import_name) is not None
    except Exception:  # noqa: BLE001 -- a broken install counts as unavailable, never crashes
        return False
