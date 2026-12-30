import copy
import json
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import materials_check


class MaterialsCheckTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = json.loads((ROOT / "homebrew" / "TravelersGuidetoThelemar.json").read_text(encoding="utf-8"))
        cls.generated = json.loads((ROOT / "data" / "crafting.json").read_text(encoding="utf-8"))
        cls.manifest = json.loads((ROOT / "tools" / "config" / "alloy_recipes.yaml").read_text(encoding="utf-8"))

    def test_catalog_matches_recipe_manifest_and_generated_site_data(self):
        issues, recipes, waivers = materials_check.validate(self.catalog, self.manifest, self.generated)
        self.assertEqual(issues, [])
        self.assertEqual(len(recipes), 47)
        self.assertEqual(len(waivers), 15)

    def test_rejects_a_changed_reviewed_material_value(self):
        catalog = copy.deepcopy(self.catalog)
        next(material for material in catalog["itemMaterial"] if material["name"] == "Bell Metal")["protection"] = 99
        issues, _, _ = materials_check.validate(catalog, self.manifest, self.generated)
        self.assertTrue(any("Bell Metal" in issue and "protection" in issue for issue in issues))

    def test_requires_every_constructed_material_to_have_a_recipe_or_waiver(self):
        manifest = copy.deepcopy(self.manifest)
        manifest["alloys"].pop("Bell Metal")
        issues, _, _ = materials_check.validate(self.catalog, manifest, self.generated)
        self.assertTrue(any("Bell Metal: constructed material has no recipe or waiver" in issue for issue in issues))

    def test_rejects_private_red_mercury_draft_details(self):
        catalog = copy.deepcopy(self.catalog)
        next(material for material in catalog["itemMaterial"] if material["name"] == "Red Mercury")["entries"].append(
            "**DM: the truth about Red Mercury.**"
        )
        issues, _, _ = materials_check.validate(catalog, self.manifest, self.generated)
        self.assertTrue(any("Red Mercury" in issue and "private draft detail" in issue for issue in issues))


if __name__ == "__main__":
    unittest.main()
