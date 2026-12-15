"""validate helper pack -- schema validation via pure stdlib + pydantic (Tier-1).

Layer 0: JSON-Schema subset validation (against_schema) -- pure stdlib.
  Implements the subset the project actually uses: type, required, properties
  (with nested type/minLength/minimum/maximum/items/enum). No external deps.
Layer 1: pydantic-based strict validation (pydantic_validate, pydantic_schema).
"""
from typing import Any, Dict, List, Tuple, Type


# =====================================================================
# Layer 0: pure-stdlib JSON-Schema subset validator
# =====================================================================

def _check_type(value: Any, expected_type: str) -> bool:
    """Validate that `value` matches the JSON-Schema `type` keyword."""
    if expected_type == "string":
        return isinstance(value, str)
    if expected_type == "integer":
        # Per JSON-Schema, integer excludes floats. bool is also excluded.
        return isinstance(value, int) and not isinstance(value, bool)
    if expected_type == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected_type == "boolean":
        return isinstance(value, bool)
    if expected_type == "null":
        return value is None
    if expected_type == "array":
        return isinstance(value, list)
    if expected_type == "object":
        return isinstance(value, dict)
    if expected_type == "number" or expected_type == "integer":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    # Unknown type -- permissive
    return True


def _validate_subschema(value: Any, subschema: Dict[str, Any], path: str) -> List[str]:
    """Validate `value` against one JSON-Schema subschema. Returns list of errors."""
    errors = []
    if "type" in subschema:
        if not _check_type(value, subschema["type"]):
            errors.append(f"{path}: expected type {subschema['type']}, got {type(value).__name__}")
    if "enum" in subschema:
        if value not in subschema["enum"]:
            errors.append(f"{path}: value {value!r} not in enum {subschema['enum']}")
    if isinstance(value, str):
        if "minLength" in subschema and len(value) < subschema["minLength"]:
            errors.append(f"{path}: string length {len(value)} < minLength {subschema['minLength']}")
        if "maxLength" in subschema and len(value) > subschema["maxLength"]:
            errors.append(f"{path}: string length {len(value)} > maxLength {subschema['maxLength']}")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in subschema and value < subschema["minimum"]:
            errors.append(f"{path}: value {value} < minimum {subschema['minimum']}")
        if "maximum" in subschema and value > subschema["maximum"]:
            errors.append(f"{path}: value {value} > maximum {subschema['maximum']}")
    if subschema.get("type") == "array" and isinstance(value, list):
        if "minItems" in subschema and len(value) < subschema["minItems"]:
            errors.append(f"{path}: array length {len(value)} < minItems {subschema['minItems']}")
        if "maxItems" in subschema and len(value) > subschema["maxItems"]:
            errors.append(f"{path}: array length {len(value)} > maxItems {subschema['maxItems']}")
        if "items" in subschema:
            for i, item in enumerate(value):
                errors.extend(_validate_subschema(item, subschema["items"], f"{path}[{i}]"))
    if subschema.get("type") == "object" and isinstance(value, dict):
        if "required" in subschema:
            for req in subschema["required"]:
                if req not in value:
                    errors.append(f"{path}: missing required property '{req}'")
        if "properties" in subschema:
            for prop, sub in subschema["properties"].items():
                if prop in value:
                    errors.extend(_validate_subschema(value[prop], sub, f"{path}.{prop}"))
        if "additionalProperties" in subschema and subschema["additionalProperties"] is False:
            allowed = set((subschema.get("properties") or {}).keys())
            for k in value:
                if k not in allowed:
                    errors.append(f"{path}: unexpected property '{k}'")
    return errors


def against_schema(value: Any, schema: Dict[str, Any]) -> Tuple[bool, List[str]]:
    """Validate `value` against a JSON-Schema subset. Returns (ok, errors).

    Pure stdlib -- no external deps. Supports: type, enum, minLength/maxLength,
    minimum/maximum, minItems/maxItems, required, properties, additionalProperties,
    items, properties with nested subschemas.

    The previous implementation used `jsonschema` (third-party dep) which had
    to be added to requirements.txt for tests to find it. Replacing with stdlib
    eliminates the dep and makes the test deterministic.
    """
    try:
        errors = _validate_subschema(value, schema, "$")
        return (len(errors) == 0, errors)
    except Exception as e:
        return (False, [f"{type(e).__name__}: {e}"])


# Layer 1: pydantic-based strict validation
def pydantic_schema(name: str, fields: Dict[str, Any]):
    """Build a pydantic model class dynamically. `fields` is a {name: type} dict.

    Example:
        Order = helpers.validate.pydantic_schema("Order", {"id": int, "total": float})
        ok, errs = helpers.validate.pydantic_validate(Order, {"id": 1, "total": 9.99})
    """
    import pydantic
    # Use pydantic.create_model if available (v1 / v2 compatible)
    if hasattr(pydantic, "create_model"):
        return pydantic.create_model(name, **fields)
    # Manual class for very old pydantic
    attrs = {"__annotations__": fields}
    for fname, ftype in fields.items():
        # Default factory returns the raw value; pydantic v1 used __init__ differently
        attrs[fname] = None
    cls = type(name, (pydantic.BaseModel,), attrs) if hasattr(pydantic, "BaseModel") else type(name, (), attrs)
    return cls


def pydantic_validate(model_cls: Type, data: Any) -> Tuple[bool, Any]:
    """Validate `data` against a pydantic model class. Returns (ok, errors_or_value)."""
    try:
        if hasattr(model_cls, "model_validate"):
            inst = model_cls.model_validate(data)
            return True, inst.model_dump() if hasattr(inst, "model_dump") else inst.dict()
        # pydantic v1 fallback
        inst = model_cls.parse_obj(data)
        return True, inst.dict()
    except Exception as e:
        # pydantic v2 raises ValidationError; v1 raises ValidationError too
        errs = getattr(e, "errors", lambda: [str(e)])()
        return False, [{"loc": list(err.get("loc", ())), "msg": err.get("msg", str(err)), "type": err.get("type", "")} for err in errs] if errs else [str(e)]
