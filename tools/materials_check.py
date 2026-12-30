#!/usr/bin/env python3
"""Check the authored material catalog against the reviewed recipe manifest."""

import argparse
import json
import math
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SOURCE_PATH = ROOT / "homebrew" / "TravelersGuidetoThelemar.json"
MANIFEST_PATH = ROOT / "tools" / "config" / "alloy_recipes.yaml"
GENERATED_PATH = ROOT / "data" / "crafting.json"
SHEET_CATALOG_PATH = ROOT / "data" / "generated" / "gendata-item-materials.json"
AXIS_VALUES = {"na", "infinity", "-infinity"}
MATERIAL_CATEGORIES = {"metal", "wood", "stone", "crystal", "cloth", "organic", "constructed", "condensate"}
APPLIES_TO = {"weapon", "armor", "shield", "other"}
ROLES = {"strikingSurface", "protectiveLayer", "focus"}
MATERIAL_AXES = ("density", "damage", "protection", "critical", "penetration", "magicCapacity")
PRIVATE_RED_MERCURY_MARKERS = (
    "truth about red mercury",
    "explosive.",
    "detonates",
    "12d8",
    "dc 17",
    "reagent, not a structural metal",
    "casts a spell as if",
    "telling it apart",
)


def _load_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"Could not read {path}: {error}") from error


def _flatten_text(value):
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return " ".join(_flatten_text(item) for item in value)
    if isinstance(value, dict):
        return " ".join(_flatten_text(item) for item in value.values())
    return ""


def _matches(expected, actual):
    if isinstance(expected, dict):
        return isinstance(actual, dict) and all(
            key in actual and _matches(value, actual[key])
            for key, value in expected.items()
        )
    if isinstance(expected, list):
        return isinstance(actual, list) and len(expected) == len(actual) and all(
            _matches(expected_item, actual_item)
            for expected_item, actual_item in zip(expected, actual)
        )
    if isinstance(expected, float) and isinstance(actual, (int, float)):
        return math.isclose(expected, actual, rel_tol=0, abs_tol=1e-9)
    return type(expected) is type(actual) and expected == actual


def _normalise_punctuation(value):
    if isinstance(value, str):
        return value.translate(str.maketrans({
            "\u2018": "'",
            "\u2019": "'",
            "\u201c": "\"",
            "\u201d": "\"",
        }))
    if isinstance(value, list):
        return [_normalise_punctuation(item) for item in value]
    if isinstance(value, dict):
        return {key: _normalise_punctuation(child) for key, child in value.items()}
    return value


def validate(catalog, manifest, generated=None):
    issues = []
    materials = catalog.get("itemMaterial")
    if not isinstance(materials, list):
        return ["The TGTT brew has no itemMaterial array."], [], []

    expected_count = manifest.get("materialCount")
    if len(materials) != expected_count:
        issues.append(f"Expected {expected_count} item materials; found {len(materials)}.")

    by_name = {}
    uids = set()
    for material in materials:
        name = material.get("name")
        source = material.get("source")
        if not name or not source:
            issues.append("Every material must have a name and source.")
            continue
        uid = f"{name.casefold()}|{source.casefold()}"
        if uid in uids:
            issues.append(f"Duplicate material UID: {uid}.")
        uids.add(uid)
        if name in by_name:
            issues.append(f"Duplicate material name in this catalog: {name}.")
        by_name[name] = material

        if material.get("materialCategory") not in MATERIAL_CATEGORIES:
            issues.append(f"{name}: unknown or missing materialCategory.")
        for axis in MATERIAL_AXES:
            value = material.get(axis)
            valid = (
                value is None
                or isinstance(value, (int, float)) and math.isfinite(value)
                or isinstance(value, str) and value in AXIS_VALUES
            )
            if not valid:
                issues.append(f"{name}.{axis}: invalid axis value {value!r}.")
        price = material.get("price")
        if not isinstance(price, dict) or not isinstance(price.get("unit"), str) \
                or not isinstance(price.get("display"), str) \
                or not isinstance(price.get("isPriceless"), bool):
            issues.append(f"{name}: price must include unit, display, and isPriceless.")
        elif price.get("gp") is not None and (
            not isinstance(price["gp"], (int, float)) or not math.isfinite(price["gp"])
        ):
            issues.append(f"{name}: price.gp must be a finite number or null.")
        applies_to = material.get("appliesTo")
        if not isinstance(applies_to, list) or any(value not in APPLIES_TO for value in applies_to):
            issues.append(f"{name}: appliesTo must use the known item-kind codes.")
        roles = material.get("roles")
        if not isinstance(roles, list) or any(value not in ROLES for value in roles):
            issues.append(f"{name}: roles must use the known material roles.")
        if material.get("effects") is not None and not isinstance(material.get("effects"), list):
            issues.append(f"{name}: effects must be an array.")

    if generated is not None:
        generated_materials = generated.get("itemMaterial")
        if not isinstance(generated_materials, list):
            issues.append("Generated crafting data has no itemMaterial array.")
        else:
            source_by_uid = {
                f"{material.get('name', '').casefold()}|{material.get('source', '').casefold()}": material
                for material in materials if material.get("name") and material.get("source")
            }
            generated_by_uid = {
                f"{material.get('name', '').casefold()}|{material.get('source', '').casefold()}": material
                for material in generated_materials if material.get("name") and material.get("source")
            }
            for uid in sorted(source_by_uid.keys() - generated_by_uid.keys()):
                issues.append(f"{uid}: missing from generated crafting data.")
            for uid in sorted(generated_by_uid.keys() - source_by_uid.keys()):
                issues.append(f"{uid}: generated crafting data has no authored source record.")
            for uid in sorted(source_by_uid.keys() & generated_by_uid.keys()):
                if not _matches(
                    _normalise_punctuation(source_by_uid[uid]),
                    _normalise_punctuation(generated_by_uid[uid]),
                ):
                    issues.append(f"{uid}: generated record differs from the authored material.")

    recipes = manifest.get("alloys", {})
    waivers = manifest.get("waivers", {})
    if not isinstance(recipes, dict) or not isinstance(waivers, dict):
        return issues + ["The alloy manifest must define alloys and waivers maps."], [], []

    constructed = {
        material["name"]
        for material in materials
        if material.get("materialCategory") == "constructed" and material.get("name")
    }
    covered = set(recipes) | set(waivers)
    for name in sorted(constructed - covered):
        issues.append(f"{name}: constructed material has no recipe or waiver.")
    for name in sorted(covered - constructed):
        issues.append(f"{name}: recipe/waiver does not refer to a constructed material.")
    if len(recipes) != manifest.get("alloyCount"):
        issues.append(f"Manifest declares {manifest.get('alloyCount')} alloys but lists {len(recipes)}.")

    reports = []
    for name, recipe in sorted(recipes.items()):
        material = by_name.get(name)
        if material is None:
            issues.append(f"{name}: recipe has no matching catalog entry.")
            continue
        recipe_text = recipe.get("recipe") if isinstance(recipe, dict) else None
        expected = recipe.get("expected") if isinstance(recipe, dict) else None
        if not isinstance(recipe_text, str) or not recipe_text.strip():
            issues.append(f"{name}: recipe description is missing.")
            continue
        if not isinstance(expected, dict) or not expected:
            issues.append(f"{name}: expected derived values are missing.")
            continue
        mismatches = [
            key for key, value in expected.items()
            if key not in material or not _matches(value, material.get(key))
        ]
        if mismatches:
            issues.append(f"{name}: differs from its reviewed recipe values at {', '.join(mismatches)}.")
        reports.append((name, recipe_text, len(expected) + sum(
            len(value) for value in expected.values() if isinstance(value, dict)
        ), not mismatches))

    for name, reason in sorted(waivers.items()):
        if not isinstance(reason, str) or not reason.strip():
            issues.append(f"{name}: waiver must have a reason.")
        if name not in by_name:
            issues.append(f"{name}: waiver has no matching catalog entry.")

    for name in manifest.get("siteOnly", []):
        material = by_name.get(name)
        if material is None:
            issues.append(f"{name}: site-only entry is missing.")
        elif material.get("appliesTo") != []:
            issues.append(f"{name}: site-only entries must have an empty appliesTo list.")

    red_mercury = by_name.get("Red Mercury")
    if red_mercury:
        public_text = _flatten_text(red_mercury.get("entries", [])) + " " + _flatten_text(red_mercury.get("effects", []))
        lowered = public_text.casefold()
        for marker in PRIVATE_RED_MERCURY_MARKERS:
            if marker in lowered:
                issues.append(f"Red Mercury: private draft detail leaked into public data ({marker!r}).")
    else:
        issues.append("Red Mercury: public reference entry is missing.")

    return issues, reports, sorted(waivers.items())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--report",
        action="store_true",
        help="print each alloy recipe check and every explicit legacy waiver",
    )
    args = parser.parse_args()

    try:
        catalog = _load_json(SOURCE_PATH)
        # JSON is a strict subset of YAML 1.2, so the recipe manifest stays dependency-free.
        manifest = _load_json(MANIFEST_PATH)
        generated = _load_json(GENERATED_PATH)
        sheet_catalog = _load_json(SHEET_CATALOG_PATH)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1

    issues, reports, waivers = validate(catalog, manifest, generated)
    if sheet_catalog != {key: generated.get(key) for key in ("itemMaterial", "draconicResonance")}:
        issues.append("Generated sheet materials and resonances differ from the full crafting catalog.")
    if args.report:
        for name, recipe, field_count, passed in reports:
            status = "PASS" if passed else "FAIL"
            print(f"[{status}] {name}: {recipe} ({field_count} reviewed fields)")
        for name, reason in waivers:
            print(f"[WAIVER] {name}: {reason}")
    if issues:
        for issue in issues:
            print(f"[materials-check] ERROR: {issue}", file=sys.stderr)
        return 1

    print(
        f"[materials-check] Passed: {len(catalog['itemMaterial'])} materials, "
        f"{len(reports)} recipe records, {len(waivers)} documented waivers."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
