"""Build or verify the offline end-of-day market capitalizations (Python 3.10+)."""

import argparse
import json
import math
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from market_cases import INDEX, INDICES, OUT, SNAPSHOT, UNIVERSE, history

DEST = OUT.with_name("capital.json")
API = "https://datacenter-web.eastmoney.com/api/data/v1/get"
FIELDS = [
    "SECURITY_CODE", "TRADE_DATE", "CLOSE_PRICE", "TOTAL_MARKET_CAP",
    "NOTLIMITED_MARKETCAP_A", "TOTAL_SHARES", "FREE_SHARES_A",
]
STOCKS = sorted(set(UNIVERSE) - set(INDICES))


def valuations(code):
    params = {
        "reportName": "RPT_VALUEANALYSIS_DET", "columns": ",".join(FIELDS),
        "sortColumns": "TRADE_DATE", "sortTypes": "-1", "filter": f'(SECURITY_CODE="{code}")',
        "pageSize": 5000, "pageNumber": 1, "source": "WEB", "client": "WEB",
    }
    req = Request(API + "?" + urlencode(params), headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(3):
        try:
            with urlopen(req, timeout=20) as response:
                data = json.load(response)
            if not data.get("result") or not data["result"].get("data"):
                raise ValueError(f"No historical valuations for {code}")
            return data["result"]["data"]
        except (ValueError, OSError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def millions(row, value, shares):
    # Both inputs for this cross-check must be from the identical, unadjusted session.
    cap, price, count = row[value], row["CLOSE_PRICE"], row[shares]
    if not cap or not price or not count:
        return 0
    if not all(math.isfinite(x) and x > 0 for x in (cap, price, count)):
        raise ValueError(f"Invalid {value}")
    if not math.isclose(cap, price * count, rel_tol=0.0001):
        raise ValueError(f"Inconsistent units in {value}")
    return round(cap / 1_000_000)


def build(quotes, calendar):
    result = {}
    for index, ticker in enumerate(STOCKS, 1):
        code = ticker[2:]
        trading_days = {b[0] for b in quotes[ticker]}
        values = {}
        time.sleep(0.25)
        for row in valuations(code):
            day = row["TRADE_DATE"][:10]
            if day not in trading_days:
                continue
            if row["SECURITY_CODE"] != code or day in values:
                raise ValueError(f"Ambiguous valuation for {code} {day}")
            try:
                values[day] = (
                    millions(row, "TOTAL_MARKET_CAP", "TOTAL_SHARES"),
                    millions(row, "NOTLIMITED_MARKETCAP_A", "FREE_SHARES_A"),
                )
            except ValueError as error:
                raise ValueError(f"{code} {day}: {error}") from error
        start = calendar.index(min(trading_days))
        # Trading calendar offset followed by one pair per market day, including suspensions.
        series = [start]
        for day in calendar[start:]:
            series.extend(values.get(day, (0, 0)))
        result[code] = series
        print(f"{index}/{len(STOCKS)} {code}: {len(values)}/{len(trading_days)}", flush=True)
    return {"dates": calendar, "bySymbol": result}


def verify(snapshot, quotes, calendar):
    by_symbol = snapshot["bySymbol"]
    if snapshot["dates"] != calendar or sorted(by_symbol) != sorted(t[2:] for t in STOCKS):
        raise ValueError("Market calendar or stock coverage does not match")
    counts = [0, 0, 0]
    for ticker in STOCKS:
        days = {b[0] for b in quotes[ticker]}
        row = by_symbol[ticker[2:]]
        if row[0] != calendar.index(min(days)) or len(row) != 1 + 2 * (len(calendar) - row[0]):
            raise ValueError(f"Check date alignment for {ticker}")
        for i, day in enumerate(calendar[row[0]:]):
            total, floating = row[2 * i + 1:2 * i + 3]
            if not all(type(value) is int and value >= 0 for value in (total, floating)):
                raise ValueError(f"Invalid value for {ticker} {day}")
            if total and floating > total:
                raise ValueError(f"Float exceeds total for {ticker} {day}")
            if day not in days:
                if total or floating:
                    raise ValueError(f"Unexpected data for {ticker} {day}")
                continue
            counts[0] += 1
            counts[1] += total > 0
            counts[2] += floating > 0
    print(f"{len(STOCKS)} symbols, {counts[0]} quotes, {counts[1]} totals, {counts[2]} circulating A")
    if counts[0] != counts[1] or counts[0] != counts[2]:
        raise ValueError("Incomplete valuation coverage, keeping the existing snapshot")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--download", action="store_true", help="Fetch public valuations and rebuild capital.json")
    mode.add_argument("--verify", action="store_true", help="Check the committed snapshot offline")
    args = parser.parse_args()
    quotes = history(SNAPSHOT)
    calendar = [b[0] for b in quotes[INDEX]]
    snapshot = build(quotes, calendar) if args.download else json.loads(DEST.read_text())
    verify(snapshot, quotes, calendar)
    if args.download:
        DEST.write_text(json.dumps(snapshot, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
