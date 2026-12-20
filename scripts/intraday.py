"""Fetch historical five-minute prices and exact opening auction ticks, or verify offline."""
import argparse
from collections import Counter, defaultdict
import gzip
import json
import math
import time
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import market_cases as m


DEST = m.OUT.with_name("intraday.json")
SINCE = "2026-10-12"
TICKS_SINCE = "2026-11-24"
TICK_ROOT = "https://vip.stock.finance.sina.com.cn/quotes_service/"
TIMES = [f"{t // 60:02d}:{t % 60:02d}:00" for start in (570, 780) for t in range(start + 5, start + 121, 5)]
VOLUME_TOLERANCE = 0.02


def targets(calendar):
    """Limit network requests to the original daily and comparison drills."""
    days = defaultdict(set)
    for tape in json.loads(m.OUT.read_text()):
        if tape["kind"] == "stock":
            for bar in tape["bars"][59:]:
                if bar[0] >= SINCE:
                    days[tape["symbol"]].add(bar[0])
    comparisons = json.loads(m.OUT.with_name("comparison.json").read_text())
    for day, _, trio in comparisons["groups"]:
        if day >= SINCE:
            pos = calendar.index(day)
            for code, *_ in trio:
                days[code].update(calendar[pos:pos + 4])
    return days


def request(url, params, ref=None):
    headers = {"User-Agent": "Mozilla/5.0"}
    if ref:
        headers["Referer"] = ref
    req = Request(url + "?" + urlencode(params), headers=headers)
    for attempt in range(3):
        time.sleep(0.2)
        try:
            with urlopen(req, timeout=15) as res:
                data = json.loads(res.read().decode("gb18030"))
            if not isinstance(data, list):
                raise ValueError("Unexpected market data")
            return data
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def auction_shares(ticker, day, opening, first_volume):
    # A tick has a time of day but no date field. Request the exact trading day explicitly.
    rows = request(TICK_ROOT + "api/json_v2.php/CN_Bill.GetBillList", {
        "symbol": ticker, "num": 5, "page": 1, "sort": "ticktime", "asc": 1,
        "volume": 0, "amount": 0, "type": 0, "day": day,
    }, TICK_ROOT + "view/cn_bill.php?symbol=" + ticker)
    if not rows:
        return None
    first = rows[0]
    if (first["symbol"] != ticker or not first["ticktime"].startswith("09:25:")
            or float(first["price"]) != opening
            or any(r["ticktime"] < "09:30:00" for r in rows[1:])):
        return None
    shares = int(first["volume"])
    return shares if 0 < shares <= first_volume else None


def five_minutes(rows, daily):
    # Never interpolate missing ticks, copy yesterday or carry the lunch break forward.
    if [row["day"][11:] for row in rows] != TIMES:
        raise ValueError("incomplete")
    bars = [[float(r[k]) for k in ("open", "high", "low", "close")] for r in rows]
    volumes = [int(r["volume"]) for r in rows]
    if any(not (0 < l <= min(o, c) <= max(o, c) <= h) for o, h, l, c in bars) or min(volumes) < 0:
        raise ValueError("bad bars")
    _, opening, high, low, close, lots = daily
    factor = close / bars[-1][3]
    ohlc = (bars[0][0], max(b[1] for b in bars), min(b[2] for b in bars), bars[-1][3])
    if not all(abs(v * factor - adjusted) <= 0.00015 for v, adjusted in zip(ohlc, (opening, high, low, close))):
        raise ValueError("OHLC")
    if abs(sum(volumes) / 100 - lots) > lots * VOLUME_TOLERANCE:
        raise ValueError("volume")
    return [[round(b[3] * factor, 4) for b in bars], volumes]


def download(quotes, wanted):
    result = {}
    rejected = Counter()
    for i, (code, days) in enumerate(sorted(wanted.items()), 1):
        ticker, daily = quotes[code]
        records = request(m.API, {"symbol": ticker, "scale": 5, "ma": "no", "datalen": 2400})
        grouped = defaultdict(list)
        for row in records:
            grouped[row["day"][:10]].append(row)
        series = {}
        for day in sorted(days):
            rows = grouped[day]
            try:
                sample = five_minutes(rows, daily[day])
            except ValueError as error:
                rejected[str(error)] += 1
                continue
            if day >= TICKS_SINCE:
                tick = auction_shares(ticker, day, float(rows[0]["open"]), sample[1][0])
                if tick:
                    sample.append(tick)
            series[day] = sample
        if series:
            result[code] = series
        print(f"{i}/{len(wanted)} {code}: {len(series)}/{len(days)}, {sum(len(v)==3 for v in series.values())} auctions", flush=True)
    print("Excluded", rejected)
    return result


def verify(snapshot, quotes, wanted=None):
    # Archived sessions also cover ordinary days outside the download window.
    # Replay generation may supply the full set of admissible trading dates.
    sessions = auctions = 0
    for code, series in snapshot.items():
        if code not in quotes or (wanted is not None and not series.keys() <= wanted.get(code, set())):
            raise ValueError(f"Unexpected symbol or day: {code}")
        for day, sample in series.items():
            daily = quotes[code][1].get(day)
            if daily is None or daily[0] != day:
                raise ValueError(f"Missing daily bar for {code} {day}")
            _, opening, high, low, close, lots = daily
            if (not all(math.isfinite(x) for x in daily[1:]) or
                    not (0 < low <= min(opening, close) <= max(opening, close) <= high) or lots <= 0):
                raise ValueError(f"Invalid daily bar for {code} {day}")
            prices, volumes, *auction = sample
            if (len(prices) != 48 or len(volumes) != 48 or prices[-1] != close
                    or not all(type(p) in (int, float) and math.isfinite(p)
                               and low - 0.00015 <= p <= high + 0.00015 for p in prices)
                    or not all(type(v) is int and v >= 0 for v in volumes)
                    or abs(sum(volumes) / 100 - lots) > lots * VOLUME_TOLERANCE):
                raise ValueError(f"Invalid five-minute data for {code} {day}")
            if auction:
                if len(auction) != 1 or type(auction[0]) is not int or not 0 < auction[0] <= volumes[0]:
                    raise ValueError(f"Invalid auction data for {code} {day}")
                auctions += 1
            sessions += 1
    if not sessions:
        raise ValueError("No validated intraday data")
    print(f"{len(snapshot)} stocks, {sessions} validated sessions, {auctions} auctions")


def verify_cached_bars(snapshot, quotes, cache):
    # The compact snapshot stores closes and volume only. If the source bars are
    # still available, reconstruct the daily OHLC and compare the entire path.
    matched = 0
    for code, series in snapshot.items():
        ticker, daily = quotes[code]
        path = cache / (ticker + ".json.gz")
        if not path.exists():
            continue
        grouped = defaultdict(list)
        with gzip.open(path, "rt") as stream:
            for row in json.load(stream):
                grouped[row["day"][:10]].append(row)
        for day, sample in series.items():
            if day not in grouped or len(grouped[day]) < len(TIMES):
                continue  # The rolling feed can cut off part of its earliest day.
            try:
                rebuilt = five_minutes(grouped[day], daily[day])
            except ValueError as exc:
                raise ValueError(f"Invalid source bars for {code} {day}: {exc}") from exc
            if rebuilt != sample[:2]:
                raise ValueError(f"Source path differs from saved session for {code} {day}")
            matched += 1
    total = sum(map(len, snapshot.values()))
    print(f"Source OHLC and volume rechecked: {matched}/{total} sessions. "
          f"Compact path checks only: {total - matched}.")


def merge_sessions(previous, downloaded):
    # Walks store a day and tick, not the execution price. Replacing even one
    # old sample would silently change a completed exercise on its next replay.
    for code, series in downloaded.items():
        saved = previous.setdefault(code, {})
        for day, sample in series.items():
            saved.setdefault(day, sample)
    return previous


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--download", action="store_true")
    mode.add_argument("--fill-missing", action="store_true", help="Update target coverage without refetching existing paths")
    mode.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    raw = m.history(m.SNAPSHOT)
    quotes = {s[2:]: (s, {b[0]: b for b in raw[s]}) for s in m.UNIVERSE if s not in m.INDICES}
    if args.verify:
        snapshot = json.loads(DEST.read_text())
        verify(snapshot, quotes)
        verify_cached_bars(snapshot, quotes, DEST.parents[2] / ".cache" / "five-minute")
        return
    wanted = targets([b[0] for b in raw[m.INDEX]])
    previous = json.loads(DEST.read_text()) if DEST.exists() else {}
    requested = wanted
    if args.fill_missing:
        requested = {code: days.difference(previous.get(code, {})) for code, days in wanted.items()}
        requested = {code: days for code, days in requested.items() if days}
    downloaded = download(quotes, requested)
    # Don't overwrite an archive changed by another import during the download.
    if DEST.exists() and json.loads(DEST.read_text()) != previous:
        raise ValueError("Intraday snapshot changed during download. Retry with the latest snapshot.")
    count = sum(map(len, previous.values()))
    data = merge_sessions(previous, downloaded)
    verify(data, quotes)
    if count == sum(map(len, data.values())):
        return
    # A failed write must not truncate the historical archive.
    with NamedTemporaryFile("w", dir=DEST.parent, delete=False) as stream:
        json.dump(data, stream, sort_keys=True, separators=(",", ":"))
        stream.write("\n")
    Path(stream.name).replace(DEST)


if __name__ == "__main__":
    main()
