import unittest
from bom_cost import estimate


class CostTests(unittest.TestCase):
    def setUp(self):
        self.q=dict(tiers=[[1,"1.20"],[10,"0.80"]])
        self.x=dict(name="chip",bom=[dict(part="P",per_board=1)],quotes={"P":self.q},other_batch_cost="3")
        self.spec=dict(boards=5,currency="CNY",options=[self.x])

    def result_row(self):
        return estimate(self.spec)["options"][0]

    def test_merge_before_break(self):
        self.x["bom"]*=2
        self.assertEqual(self.result_row()["batch"],"11.0000")

    def test_pack(self):
        self.q.update(moq=11,multiple=4)
        self.assertEqual(self.result_row()["parts"][0]["order"],12)
        self.assertEqual(self.result_row()["batch"],"12.6000")

    def test_dnp_and_stock(self):
        self.x["bom"].append(dict(part="Y",per_board=90,dnp=True))
        self.q.update(on_hand=6,extra=1,moq=100)
        self.assertEqual(self.result_row()["batch"],"3.0000")

    def test_unquoted(self):
        self.q.update(tiers=[[10,"0.80"]])
        self.assertIsNone(self.result_row()["per_board"])
        self.assertIsNone(self.result_row()["batch"])
        self.assertEqual(self.result_row()["missing"],["P"])

    def test_no_fees(self):
        self.x.pop("other_batch_cost")
        self.assertIsNone(self.result_row()["batch"])

    def test_no_implicit_zero(self):
        self.x["quotes"]={}
        self.assertEqual(self.result_row()["missing"],["P"])
        self.assertIsNone(self.result_row()["batch"])

    def test_invalid_input(self):
        self.q.update(multiple=0)
        with self.assertRaises(ValueError):
            self.result_row()

    def test_fraction(self):
        self.q.update(tiers=[[1,"0.0215"]])
        self.assertEqual(self.result_row()["per_board"],"0.6215")
