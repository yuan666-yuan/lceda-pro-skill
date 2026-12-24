"""Verify the CLI applies the user's copper weights to the correct physical layers."""
import json
from pathlib import Path
import subprocess
import sys
import unittest


class CopperDefaults(unittest.TestCase):
    def calc(self, *args, rc=0):
        tool = Path(__file__).resolve().with_name("pcb_calc.py")
        result = subprocess.run([sys.executable, "-X", "utf8", str(tool), "--json", *args],
                                capture_output=True, encoding="utf-8")
        self.assertEqual(result.returncode, rc, result.stderr or result.stdout)
        return json.loads(result.stdout) if rc != 2 else None

    def test_layer_defaults(self):
        for cmd, opt in (("width", "--current"), ("current", "--width"), ("path", "--current")):
            for layer, oz in (("outer", 1), ("inner", 0.5)):
                args = [cmd, opt, "0.25", "--layer", layer]
                if cmd == "path":
                    args.append("--complete")
                actual = self.calc(*args)
                self.assertEqual(actual["input"]["copper_oz"], oz)
                self.assertEqual(actual, self.calc(*args, "--oz", str(oz)))

    def test_override_and_reject_invalid(self):
        self.assertEqual(self.calc("current", "--width", "2", "--layer", "inner", "--oz", "1.5")
                         ["input"]["copper_oz"], 1.5)
        self.calc("width", "--current", "1", "--oz", "0", rc=2)
        self.calc("table", "--oz", "-0.5", rc=2)

    def test_stripline_default(self):
        for cmd in ("z0", "zdiff"):
            args = [cmd, "--type", "stripline", "--w", "0.12", "--h", "0.2"]
            if cmd == "zdiff":
                args += ["--s", "0.15"]
            self.assertEqual(self.calc(*args), self.calc(*args, "--t", "0.0175"))
            self.assertNotEqual(self.calc(*args), self.calc(*args, "--t", "0.035"))

    def test_table_by_layer(self):
        table = self.calc("table")
        custom = self.calc("table", "--oz", "1")
        self.assertEqual(table["copper_oz_by_layer"], {"outer": 1, "inner": 0.5})
        self.assertEqual(custom["copper_oz"], 1)
        for row, old in zip(table["rows"], custom["rows"]):
            self.assertEqual(row["outer_mm"], old["outer_mm"])
            self.assertAlmostEqual(row["inner_mm"], old["inner_mm"] * 2, delta=0.011)


if __name__ == "__main__":
    unittest.main()
