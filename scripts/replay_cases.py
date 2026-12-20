"""Build daily-to-intraday exercises. Download is explicit; rebuilding is offline."""
import argparse
from collections import Counter, defaultdict
import gzip
import json

import intraday as feed
import market_cases as m


CACHE = m.OUT.parents[2] / ".cache" / "five-minute"
DEST = m.OUT.with_name("replays.json")
TICKERS = [s for s in m.UNIVERSE if s not in m.INDICES]


def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)
    for i, ticker in enumerate(TICKERS, 1):
        path = CACHE / (ticker + ".json.gz")
        if path.exists():
            continue
        try:
            rows = feed.request(m.API, {"symbol": ticker, "scale": 5, "ma": "no", "datalen": 5001})
            if not rows or "day" not in rows[-1]:
                raise ValueError("No minute bars")
            with gzip.open(path, "wt") as stream:
                json.dump(rows, stream, separators=(",", ":"))
            print(i, ticker, len(rows), rows[0]["day"], rows[-1]["day"], flush=True)
        except (OSError, ValueError) as exc:
            print(i, ticker, type(exc).__name__, flush=True)


def extend(snapshot, quotes):
    rejected = Counter()
    for ticker in TICKERS:
        path = CACHE / (ticker + ".json.gz")
        with gzip.open(path, "rt") as stream:
            records = json.load(stream)
        grouped = defaultdict(list)
        for row in records:
            grouped[row["day"][:10]].append(row)
        daily = quotes[ticker]
        series = snapshot.setdefault(ticker[2:], {})
        for date, rows in grouped.items():
            if date not in daily:
                continue
            try:
                sample = feed.five_minutes(rows, daily[date])
            except ValueError as exc:
                rejected[str(exc)] += 1
                continue
            # Historical attempts must continue to use the same quotes, including
            # any independently verified 09:25 auction ticks.
            series.setdefault(date, sample)
    print("Excluded", rejected)


def label(past):
    found = m.classify(past, False)
    if found:
        return found
    # Give ordinary sessions a factual label without forcing a special setup.
    avg = sum(b[5] for b in past[-6:-1]) / 5
    price = past[-1][4]
    change = "上涨" if price > past[-2][4] else "下跌" if price < past[-2][4] else "平盘"
    return ("放量" if past[-1][5] > avg else "缩量" if past[-1][5] < avg else "平量") + change


def choose_starts(ticker, calendar, daily, series, occupied):
    """Maximize disjoint ten-day rounds before preferring useful daily setups."""
    limit = {"main": 10, "star": 20, "chinext": 20, "bse": 30}[m.board(ticker)]

    # A rough screen only. The app verifies the price increment and the
    # board's rounding rule separately before assigning the first-board drill.
    def capped(prev, bar):
        return bar[4] == bar[2] and abs((bar[4] / prev[4] - 1) * 100 - limit) <= .2

    first = max(119, calendar.index(min(series)))
    # Each entry stores the best score and starts through that date. Taking a
    # window excludes the preceding nine starts. Equal scores keep earlier dates.
    plans = [((0, 0, 0, 0), ())] * first
    for start in range(first, len(calendar) - 9):
        plans.append(plans[-1])
        future = calendar[start:start + 10]
        if occupied.intersection(future) or not all(d in series for d in future):
            continue
        if not all(d in daily for d in calendar[start - 119:start + 10]):
            continue
        past = [daily[d] for d in calendar[start - 60:start]]
        caps = [capped(a, b) for a, b in zip(past[-7:-1], past[-6:])]
        # Only whether an auction is available is used. No subsequent price,
        # return, or volume is used to score a candidate.
        priority = (1, int(caps[-1] and not any(caps[:-1])),
                    int(len(series[future[0]]) == 3), int(bool(m.classify(past, False))))
        previous, starts = plans[start - 10]
        score = tuple(a + b for a, b in zip(previous, priority))
        if score > plans[-1][0]:
            plans[-1] = (score, starts + (start,))
    return plans[-1][1]


def select(snapshot, quotes):
    calendar = list(quotes[m.INDEX])
    originals = json.loads(m.OUT.read_text())
    covered = [t for t in originals if t["kind"] == "stock" and
               all(b[0] in snapshot.get(t["symbol"], {}) for b in t["bars"][60:])]
    occupied = defaultdict(set)
    for tape in covered:
        occupied[tape["symbol"]].update(b[0] for b in tape["bars"][60:])
    extra = []
    for ticker in TICKERS:
        symbol = ticker[2:]
        daily, series = quotes[ticker], snapshot.get(symbol)
        if not series:
            continue
        for start in choose_starts(ticker, calendar, daily, series, occupied[symbol]):
            rows = [daily[d] for d in calendar[start - 119:start + 10]]
            day = calendar[start - 1]
            tape = dict(id=m.identifier(ticker, day), symbol=symbol, name=m.UNIVERSE[ticker],
                        kind="stock", theme=label(rows[59:119]), board=m.board(ticker),
                        warmup=[b[4] for b in rows[:59]], warmupVolume=[b[5] for b in rows[54:59]],
                        bars=rows[59:])
            if ticker in m.BSE:
                tape["legacySymbol"] = m.BSE[ticker][1]
            extra.append(tape)
    ids = [t["id"] for t in originals + extra]
    if len(set(ids)) != len(ids) or not extra:
        raise ValueError("Duplicate exercise identifier or no new valid exercise")
    pool = covered + extra
    dates = [t["bars"][59][0] for t in pool]
    print(f"{len(covered)} original + {len(extra)} added = {len(pool)} complete exercises, "
          f"{len({t['symbol'] for t in pool})} stocks, {min(dates)} to {max(dates)}")
    print(Counter(t["board"] for t in pool))
    print(Counter(t["theme"] for t in pool))
    return extra


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--fetch", action="store_true", help="Cache the public five-minute sessions locally")
    mode.add_argument("--import-cache", action="store_true", help="Validate cached bars and add missing sessions")
    mode.add_argument("--build", action="store_true", help="Rebuild from checked-in snapshots offline")
    mode.add_argument("--verify", action="store_true", help="Check the deck against the historical snapshots offline")
    args = parser.parse_args()
    if args.fetch:
        return fetch()
    snapshot = json.loads(feed.DEST.read_text())
    quotes = {s: {b[0]: b for b in rows} for s, rows in m.history(m.SNAPSHOT).items()}
    if args.import_cache:
        extend(snapshot, quotes)
    daily = {s[2:]: (s, quotes[s]) for s in TICKERS}
    feed.verify(snapshot, daily, {s[2:]: set(quotes[s]) for s in TICKERS})
    extra = select(snapshot, quotes)
    if args.verify:
        if extra != json.loads(DEST.read_text()):
            raise ValueError("Replay deck is out of sync with the checked-in data")
        return
    if args.import_cache:
        feed.DEST.write_text(json.dumps(snapshot, sort_keys=True, separators=(",", ":")) + "\n")
    DEST.write_text(json.dumps(extra, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
