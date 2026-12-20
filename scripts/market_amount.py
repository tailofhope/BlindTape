"""Download and verify Shanghai and Shenzhen composite-index turnover in RMB."""
import argparse
import json
import math
import time
from decimal import Decimal
from pathlib import Path
from urllib.request import Request, urlopen


DATA = Path(__file__).resolve().parents[1] / "src" / "data"
DEST = DATA / "marketAmount.json"
SH, SZ = "000001", "399106"
# Eastmoney daily f57 (RMB), SSE and SZSE Composite, sampled separately.
# Sohu publishes lower precision in 10,000 RMB. See src/data/SOURCES.md.
CHECKS = {
    "2019-01-02": (97592573952.00, 128669986816.00),
    "2024-10-08": (1510513250817.10, 1941425791423.90),
    "2025-12-31": (829511897494.90, 1215630485890.27),
    "2026-12-18": (620427172292.10, 726216304894.86),
}


def query(url):
    req = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(3):
        try:
            with urlopen(req, timeout=20) as response:
                return json.loads(response.read().decode("gb18030"))
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def shenzhen_closes():
    # market.json contains SZSE Component points, not SZSE Composite points.
    closes = {}
    for year in (2019, 2021, 2023, 2025):
        url = ("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?"
               f"param=sz399106,day,{year}-01-01,{year + 1}-12-31,640,qfq")
        for day, _, close, *_ in query(url)["data"]["sz399106"]["day"]:
            if day <= "2026-12-18":
                if day in closes:
                    raise ValueError(f"Duplicate Tencent session on {day}")
                closes[day] = float(close)
    return closes


def download(market):
    sh = {day: values[1] for day, values in market.items()}
    sz = shenzhen_closes()
    if sz.keys() != market.keys():
        raise ValueError("Tencent SZSE Composite calendar differs from market.json")
    amounts = {day: [] for day in market}
    for symbol, closes, volume_col in ((SH, sh, 0), (SZ, sz, 3)):
        url = (f"https://q.stock.sohu.com/hisHq?code=zs_{symbol}"
               "&start=20190101&end=20261218&stat=1&order=D&period=d&rt=json")
        rows = query(url)[0]["hq"]
        if len(rows) != len(market) or {row[0] for row in rows} != market.keys():
            raise ValueError(f"Trading calendar mismatch for {symbol}")
        price_error = volume_error = 0
        cent_diffs = 0
        for row in rows:
            day = row[0]
            diff = abs(float(row[2]) - closes[day])
            relative = abs(float(row[7]) / market[day][volume_col] - 1)
            # Sina quotes the SSE to three decimals. Both independent SZSE
            # feeds round to two decimals, so allow one last-digit difference.
            if not diff <= (0.0050001 if symbol == SH else 0.0100001) or not relative <= 0.000001:
                raise ValueError(f"Index close or volume mismatch for {symbol} on {day}: {diff}, {relative}")
            cent_diffs += int(diff > 0.0050001)
            price_error = max(price_error, diff)
            volume_error = max(volume_error, relative)
            # Sohu hq column 9 is the reported turnover in ten-thousand yuan.
            # Volume is only a consistency check. It never enters the amount.
            yuan = Decimal(row[8]) * 10_000
            if not yuan.is_finite() or yuan != int(yuan):
                raise ValueError(f"Unexpected turnover precision on {day}")
            amounts[day].append(int(yuan))
        print(f"{symbol}: {len(rows)} sessions, max close delta {price_error:.3f}, {cent_diffs} one-cent deltas, "
              f"max volume relative error {volume_error:.8%}")
    return amounts


def verify(amounts, market):
    if amounts.keys() != market.keys() or not amounts:
        raise ValueError("Turnover dates do not match market.json")
    for day, pair in amounts.items():
        if not isinstance(pair, list) or len(pair) != 2 or not all(
                type(x) is int and x > 0 for x in pair):
            raise ValueError(f"Invalid turnover on {day}")
    for day, expected in CHECKS.items():
        if not all(math.isclose(v, ref, rel_tol=1e-6) for v, ref in zip(amounts[day], expected)):
            raise ValueError(f"Check exchange order and turnover units on {day}")
    print(f"{len(amounts)} sessions, {min(amounts)} to {max(amounts)}, {len(CHECKS)} cross-checks")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--download", action="store_true", help="Download and validate historical turnover")
    mode.add_argument("--verify", action="store_true", help="Verify the saved snapshot without network access")
    args = parser.parse_args()
    market = json.loads((DATA / "market.json").read_text())
    amounts = download(market) if args.download else json.loads(DEST.read_text())
    verify(amounts, market)
    if args.download:
        DEST.write_text(json.dumps(amounts, separators=(",", ":"), sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
