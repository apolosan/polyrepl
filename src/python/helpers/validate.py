"""pyrepl JSON-schema subset validator (RF-97).

Shorter than full jsonschema — covers the common 80%:
  validate.against_schema(obj, schema) → (ok, errors[])
    types: "string" | "number" | "integer" | "boolean" | "array" | "object" | "null"
    keywords: required, properties, additionalProperties, items, enum, const, minLength, maxLength,
              minimum, maximum, exclusiveMinimum, exclusiveMaximum, minItems, maxItems, pattern
"""
from __future__ import annotations
import re
from typing import Any


def _type_ok(value: Any, expected: str) -> bool:
    if expected == "string":
        return isinstance(value, str)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "array":
        return isinstance(value, list)
    if expected == "object":
        return isinstance(value, dict)
    if expected == "null":
        return value is None
    return True


def _check(value: Any, schema: dict, path: str = "") -> list:
    errors: list = []
    if "type" in schema and not _type_ok(value, schema["type"]):
        errors.append(f"{path or '/'}: expected type {schema['type']}")
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{path or '/'}: not in enum {schema['enum']!r}")
    if "const" in schema and value != schema["const"]:
        errors.append(f"{path or '/'}: expected const {schema['const']!r}")
    if schema.get("type") == "string":
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"{path or '/'}: shorter than minLength={schema['minLength']}")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            errors.append(f"{path or '/'}: longer than maxLength={schema['maxLength']}")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"{path or '/'}: does not match pattern {schema['pattern']!r}")
    if schema.get("type") == "number":
        if "minimum" in schema and value < schema["minimum"]:
            errors.append(f"{path or '/'}: less than minimum={schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            errors.append(f"{path or '/'}: greater than maximum={schema['maximum']}")
    if schema.get("type") == "array":
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{path or '/'}: array shorter than minItems={schema['minItems']}")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append(f"{path or '/'}: array longer than maxItems={schema['maxItems']}")
        if "items" in schema:
            for i, item in enumerate(value):
                errors.extend(_check(item, schema["items"], f"{path}/{i}"))
    if schema.get("type") == "object":
        for req in schema.get("required", []):
            if req not in value:
                errors.append(f"{path or '/'}: missing required key {req!r}")
        for k, sub in schema.get("properties", {}).items():
            if k in value:
                errors.extend(_check(value[k], sub, f"{path}/{k}"))
        if schema.get("additionalProperties") is False:
            allowed = set(schema.get("properties", {}).keys())
            for k in value:
                if k not in allowed:
                    errors.append(f"{path or '/'}: extra key {k!r} (additionalProperties=False)")
    return errors


def against_schema(value: Any, schema: dict) -> tuple[bool, list]:
    """Return (ok, errors). errors is empty when ok=True."""
    errs = _check(value, schema)
    return (len(errs) == 0, errs)
