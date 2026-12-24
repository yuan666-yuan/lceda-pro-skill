"""Compare batch cash outlay from user-supplied quotes for technically eligible BOMs."""
import argparse
import json
from decimal import Decimal
from pathlib import Path


def number(x):
    if type(x) not in (int,float,str,Decimal):
        raise ValueError("Expected amount")
    d = Decimal(str(x))
    if not d.is_finite() or d < 0:
        raise ValueError("Use finite nonnegative amounts")
    return d


def units(x,minimum=0):
    if type(x) is not int or x < minimum:
        raise ValueError("Check lot size, quantities, MOQ and pack multiple")
    return x


def money(x):
    return str(x.quantize(Decimal("0.0001")))


def estimate(spec):
    boards = units(spec["boards"],1)
    currency = spec["currency"]
    if not isinstance(currency,str) or not currency.strip():
        raise ValueError("Specify common currency")
    results = []
    for option in spec["options"]:
        needed = {}
        for row in option["bom"]:
            if row.get("dnp",False) is True:
                continue
            part = row["part"]
            if not isinstance(part,str) or not part.strip():
                raise ValueError("Missing orderable part number")
            needed[part] = needed.get(part,0)+units(row["per_board"],1)
        if not needed:
            raise ValueError("Empty fitted BOM")
        fees = option.get("other_batch_cost")
        missing = [] if fees is not None else ["other_batch_cost"]
        cash = number(fees) if fees is not None else Decimal(0)
        details = []
        for part,count in sorted(needed.items()):
            quote = option.get("quotes",{}).get(part)
            line = dict(part=part,per_board=count)
            details.append(line)
            if quote is None:
                missing.append(part)
                continue
            demand = count*boards + units(quote.get("extra",0))
            net = max(0,demand-units(quote.get("on_hand",0)))
            multiple = units(quote.get("multiple",1),1)
            moq = units(quote.get("moq",1),1)
            qty = ((max(moq,net)+multiple-1)//multiple)*multiple if net else 0
            line.update(order=qty,required=demand,surplus_from_purchase=qty-net)
            if not qty:
                line.update(cash="0.0000",source="on_hand")
                continue
            tiers = {}
            for threshold,price in quote.get("tiers",[]):
                threshold=units(threshold,1)
                if threshold in tiers:
                    raise ValueError("Duplicate price break")
                tiers[threshold]=number(price)
            level=max((q for q in tiers if q<=qty),default=None)
            if level is None:
                missing.append(part)
                continue
            amount=tiers[level]*qty
            line.update(unit=str(tiers[level]),price_break=level,cash=money(amount))
            cash+=amount
        results.append(dict(name=option["name"],parts=details,missing=missing,
                            known_outlay=money(cash),batch=None if missing else money(cash),
                            per_board=None if missing else money(cash/boards)))
    if not results:
        raise ValueError("Supply an option")
    return dict(boards=boards,currency=currency,options=results,
                scope="仅核算给定报价下的本批支出。未检查选型、可采购库存、税费口径或实时报价。")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input",type=Path)
    args=parser.parse_args()
    try:
        data=json.loads(args.input.read_text(encoding="utf-8-sig"),parse_float=Decimal)
        print(json.dumps(estimate(data),indent=2,ensure_ascii=False,allow_nan=False))
    except (ArithmeticError,AttributeError,ValueError,TypeError,KeyError,OSError) as exc:
        parser.error(str(exc))
