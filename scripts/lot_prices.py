"""Restore unadjusted intraday prices from one opening price per session, offline."""
import argparse
from collections import defaultdict
from decimal import Decimal
import gzip
import json
import math

import intraday as feed
import market_cases as m
import replay_cases as replay


DEST = m.OUT.with_name("lotPrices.json")
CLOSES = m.OUT.with_name("previousCloses.json")


def source_fen(price):
    value = Decimal(str(price)) * 100
    if not value.is_finite() or value <= 0 or value != int(value):
        raise ValueError("Expected a positive source price in whole fen")
    return int(value)


def raw_sessions(ticker, cache):
    grouped = defaultdict(list)
    path = cache / (ticker + ".json.gz")
    if path.exists():
        with gzip.open(path, "rt") as stream:
            for row in json.load(stream):
                grouped[row["day"][:10]].append(row)
    return grouped


def check_prices(snapshot, quotes, cache, stored=None, saved_closes=None):
    """A build needs original bars. A verification can use the compact snapshots."""
    if stored is not None and (not isinstance(stored, dict) or stored.keys() != snapshot.keys()):
        raise ValueError("Symbol coverage differs from intraday.json")
    openings, closes = {}, {}
    largest = 0
    checked = 0
    for code, series in snapshot.items():
        ticker, daily = quotes[code]
        rows = raw_sessions(ticker, cache)
        # Yesterday's float cap needs yesterday's actual close, even when
        # a change in the adjustment factor makes today's scale different.
        # One final 15:00 print suffices. Never promote it to a full session.
        dates = sorted(daily)
        for prev, current in zip(dates, dates[1:]):
            if current not in series or prev in series:
                continue
            prior = rows.get(prev)
            original = (source_fen(prior[-1]["close"])
                        if prior and prior[-1]["day"] == prev + " 15:00:00" else None)
            price = original if saved_closes is None else saved_closes.get(code, {}).get(prev)
            if type(price) is not int or not 0 < price <= math.ceil(daily[prev][4] * 100):
                raise ValueError(f"Missing or invalid previous close for {code} {prev}")
            if original is not None and original != price:
                raise ValueError(f"Previous close differs for {code} {prev}")
            closes.setdefault(code, {})[prev] = price
        if stored is not None and (not isinstance(stored[code], dict) or stored[code].keys() != series.keys()):
            raise ValueError(f"Session coverage differs from intraday.json for {code}")
        openings[code] = {}
        for date, sample in series.items():
            source = rows.get(date)
            if source and [row["day"][11:] for row in source] != feed.TIMES:
                raise ValueError(f"Incomplete source for {code} {date}")
            if stored is None and not source:
                raise ValueError(f"Missing original five-minute cache for {code} {date}")
            opening = stored[code][date] if stored is not None else source_fen(source[0]["open"])
            _, adjusted, high, low, *_ = daily[date]
            if type(opening) is not int or not 0 < opening <= math.ceil(adjusted * 100):
                raise ValueError(f"Invalid opening price for {code} {date}")
            if source:
                if source_fen(source[0]["open"]) != opening:
                    raise ValueError(f"Opening price differs for {code} {date}")
                checked += 1
            # Match Math.round for positive prices. Rounding four-decimal daily
            # and adjusted minute prices introduces a small fraction of a fen.
            lower = math.floor(low / adjusted * opening + 0.5)
            upper = math.floor(high / adjusted * opening + 0.5)
            for i, price in enumerate(sample[0]):
                raw = price / adjusted * opening
                fen = math.floor(raw + 0.5)
                error = abs(raw - fen)
                if fen <= 0 or not lower <= fen <= upper or error > 0.02:
                    raise ValueError(f"Off-grid price for {code} {date} {feed.TIMES[i]}")
                if source and fen != source_fen(source[i]["close"]):
                    raise ValueError(f"Source price differs for {code} {date} {feed.TIMES[i]}")
                largest = max(largest, error)
            openings[code][date] = opening
    count = sum(map(len, openings.values()))
    print(f"{count} sessions, {checked} raw opens and {checked * len(feed.TIMES)} raw closes checked. "
          f"Maximum rounding residual: {largest:.6f} fen.")
    if saved_closes is not None and saved_closes != closes:
        raise ValueError("Unexpected previous closing price in snapshot")
    print(f"{sum(map(len, closes.values()))} supplementary previous closes.")
    return openings, closes


def factor_changes(openings, quotes):
    # Each adjusted open is rounded to 4 decimals. Count a change only when
    # the two possible adjustment intervals are disjoint.
    changes = set()
    for code, series in openings.items():
        previous = None
        for day, opening in sorted(series.items()):
            adjusted = quotes[code][1][day][1]
            low = (adjusted - 0.000050001) * 100 / opening
            high = (adjusted + 0.000050001) * 100 / opening
            if previous and (previous[1] > high or previous[2] < low):
                changes.add((code, previous[0], day))
            previous = day, low, high
    return changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--build", action="store_true", help="Build from the complete local five-minute cache")
    mode.add_argument("--verify", action="store_true", help="Check the stored prices and any available raw bars")
    args = parser.parse_args()
    snapshot = json.loads(feed.DEST.read_text())
    raw = m.history(m.SNAPSHOT)
    quotes = {s[2:]: (s, {b[0]: b for b in raw[s]}) for s in replay.TICKERS}
    feed.verify(snapshot, quotes)
    stored = json.loads(DEST.read_text()) if args.verify else None
    saved_closes = json.loads(CLOSES.read_text()) if args.verify else None
    if args.verify and (not isinstance(stored, dict) or not isinstance(saved_closes, dict)):
        raise ValueError("Invalid opening-price snapshot")
    openings, closes = check_prices(snapshot, quotes, replay.CACHE, stored, saved_closes)
    changes = factor_changes(openings, quotes)
    calendar = {b[0]: i for i, b in enumerate(raw[m.INDEX])}
    consecutive = sum(calendar[b] == calendar[a] + 1 for _, a, b in changes)
    print(f"{len(changes)} adjustment changes across {len({c for c, _, _ in changes})} stocks, "
          f"{consecutive} between consecutive trading days.")
    if args.build:
        DEST.write_text(json.dumps(openings, sort_keys=True, separators=(",", ":")) + "\n")
        CLOSES.write_text(json.dumps(closes, sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
