"""Build or check sparse five-minute running highs and lows, entirely offline."""
import argparse
import json
import math

import intraday as feed
import lot_prices as lots
import market_cases as m
import replay_cases as replay


DEST = m.OUT.with_name("intradayExtremes.json")


def from_source(rows, daily, session, opening):
    """Record both extremes when the same completed bar crosses both bounds."""
    if feed.five_minutes(rows, daily) != session[:2] or lots.source_fen(rows[0]["open"]) != opening:
        raise ValueError("Original prices or volumes disagree with the replay")
    updates = {}
    high = low = opening
    for tick, row in enumerate(rows, 1):
        upper, lower = lots.source_fen(row["high"]), lots.source_fen(row["low"])
        if upper > high:
            updates[str(tick)] = high = upper
        if lower < low:
            updates[str(-tick)] = low = lower
    return updates


def check_session(updates, daily, session, opening):
    """Without raw bars we can verify the price envelope, not its exact times."""
    _, adjusted, top, bottom, *_ = daily

    def fen(price):
        return math.floor(price / adjusted * opening + 0.5)

    if not isinstance(updates, dict) or any(type(v) is not int or v <= 0 for v in updates.values()):
        raise ValueError("Expected integer fen")
    high = low = opening
    seen = 0
    for tick, close in enumerate(session[0], 1):
        if str(tick) in updates:
            if updates[str(tick)] <= high:
                raise ValueError("New high must increase")
            high = updates[str(tick)]
            seen += 1
        if str(-tick) in updates:
            if updates[str(-tick)] >= low:
                raise ValueError("New low must decrease")
            low = updates[str(-tick)]
            seen += 1
        if not low <= fen(close) <= high:
            raise ValueError(f"Close outside visible range at tick {tick}")
    if seen != len(updates) or (high, low) != (fen(top), fen(bottom)):
        raise ValueError("Invalid tick or final range differs from daily OHLC")


def process(snapshot, quotes, openings, cache, saved=None):
    if openings.keys() != snapshot.keys() or (saved is not None and saved.keys() != snapshot.keys()):
        raise ValueError("Symbol coverage differs from intraday.json")
    result = {}
    checked = count = records = 0
    for code, series in snapshot.items():
        if openings[code].keys() != series.keys() or (saved is not None and saved[code].keys() != series.keys()):
            raise ValueError(f"Session coverage differs for {code}")
        ticker, daily = quotes[code]
        source = lots.raw_sessions(ticker, cache)
        result[code] = {}
        for date, session in series.items():
            opening = openings[code][date]
            rows = source.get(date)
            try:
                original = from_source(rows, daily[date], session, opening) if rows else None
                if saved is None and original is None:
                    raise ValueError("Missing original five-minute bars")
                updates = original if saved is None else saved[code][date]
                check_session(updates, daily[date], session, opening)
                if original is not None:
                    if updates != original:
                        raise ValueError("High or low differs from the original time or price")
                    checked += 1
            except ValueError as error:
                raise ValueError(f"{code} {date}: {error}") from error
            result[code][date] = updates
            records += len(updates)
            count += 1
    print(f"{count} sessions, {records} price updates, source bars checked for {checked}/{count} sessions.")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--build", action="store_true", help="Requires the full five-minute source cache")
    mode.add_argument("--verify", action="store_true", help="Check the snapshot and any local source bars")
    args = parser.parse_args()
    snapshot = json.loads(feed.DEST.read_text())
    openings = json.loads(lots.DEST.read_text())
    raw = m.history(m.SNAPSHOT)
    quotes = {s[2:]: (s, {b[0]: b for b in raw[s]}) for s in replay.TICKERS}
    feed.verify(snapshot, quotes)
    saved = json.loads(DEST.read_text()) if args.verify else None
    if args.verify and not isinstance(saved, dict):
        raise ValueError("Invalid extremes snapshot")
    data = process(snapshot, quotes, openings, replay.CACHE, saved)
    if args.build:
        DEST.write_text(json.dumps(data, sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
