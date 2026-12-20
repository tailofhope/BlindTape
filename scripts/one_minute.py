"""Fetch public monthly minute tapes, then build or verify BlindTape's offline data."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import math
import re
import subprocess
import time
from urllib.request import Request, urlopen

import intraday as feed
import lot_prices as lots
import market_cases as market
import replay_cases as replay

CACHE = feed.DEST.parents[2] / '.cache' / 'one-minute'
DEST = feed.DEST.with_name('oneMinute.json')
URL = 'https://finance.sina.com.cn/realstock/company/{}/hisdata/{}.js'


def months(snapshot):
    for ticker in replay.TICKERS:
        for month in sorted({day[:7] for day in snapshot.get(ticker[2:], {})}):
            yield ticker, month


def monthly_path(ticker, month):
    return CACHE / f'{ticker}-{month}.txt'


def fetch(job):
    ticker, month = job
    path = monthly_path(ticker, month)
    if path.exists():
        return 'cached'
    url = URL.format(ticker, month.replace('-', '/'))
    request = Request(url, headers={'User-Agent': 'Mozilla/5.0', 'Referer': 'https://finance.sina.com.cn/'})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=12) as response:
                data = response.read(500000).decode('ascii')
            # Save only data, never run downloaded JavaScript.
            prefix = 'MLC_' + ticker + '_' + month.replace('-', '_')
            field = re.search(r'var\s+' + prefix + r'\s*=\s*"([a-zA-Z0-9+/,=]+)"', data)
            if not field:
                return 'missing'
            path.write_text(field[1])
            return 'downloaded'
        except (OSError, ValueError) as exc:
            if attempt == 2:
                return type(exc).__name__
            time.sleep(2 ** attempt)


def download(snapshot):
    CACHE.mkdir(parents=True, exist_ok=True)
    jobs = list(months(snapshot))
    results = Counter()
    with ThreadPoolExecutor(max_workers=3) as pool:
        requests = []
        for i, job in enumerate(jobs, 1):
            if not monthly_path(*job).exists():
                time.sleep(.28)
            requests.append(pool.submit(fetch, job))
            if i % 40 == 0:
                print(f'{i}/{len(jobs)} scheduled', flush=True)
        for request in requests:
            results[request.result()] += 1
    print(results)


# Use AKShare's installed data formatter with Node. No remote code is evaluated.
# The time series carries a pre-open placeholder, 09:30, 120 morning points,
# an empty 13:00 slot and 120 afternoon points.
READER = r"""
const fs = require('node:fs')
const {jobs, root} = JSON.parse(fs.readFileSync(0, 'utf8'))
for (const [ticker, month] of jobs) {
  const file = root + '/' + ticker + '-' + month + '.txt'
  for (const record of fs.readFileSync(file, 'ascii').split(',').filter(Boolean)) {
    const row = d(record)
    if (!row[0]?.date) throw Error('Missing date in ' + file)
    const date = row[0].date.toISOString().slice(0,10)
    if (!date.startsWith(month)) throw Error('Wrong date in ' + file)
    const points = row.map(item => [item.price, item.volume])
    console.log(JSON.stringify([ticker.slice(2), date, points]))
  }
}
"""


def monthly_rows(snapshot):
    # Only source rebuilds require AKShare. Verification works without it.
    from akshare.stock.cons import hk_js_decode
    with subprocess.Popen(['node', '-e', hk_js_decode + READER], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as proc:
        json.dump(dict(jobs=list(months(snapshot)), root=str(CACHE)), proc.stdin)
        proc.stdin.close()
        for line in proc.stdout:
            code, day, points = json.loads(line)
            if day in snapshot[code]:
                yield code, day, points
        if proc.wait():
            raise ValueError('Could not read source months')


def sina_day(rows, opening):
    if len(rows) != 243 or rows[0][1] or rows[122][1]:
        raise ValueError('Unexpected session layout')
    first = rows[1][1]
    if first and lots.source_fen(rows[1][0]) != opening:
        raise ValueError('Bad opening price')
    data = [[lots.source_fen(price), volume] for price, volume in rows[2:122] + rows[123:]]
    data[0][1] += first
    return first, data


def supplement_path(code, date):
    return CACHE.parent / 'tdx-minute' / f'{code}-{date}.json'


def fetch_supplements(pairs):
    """Only for dates rejected by the monthly source. Values are whole lots."""
    from tdxpy.hq import TdxHq_API
    from tdxpy.constants import hq_hosts
    host = next(row[1:] for row in hq_hosts if row[0] == '上海电信主站Z80')
    api = TdxHq_API(heartbeat=False, auto_retry=False, raise_exception=True)
    try:
        api.connect(*host, time_out=7)
        for code, day in pairs:
            path = supplement_path(code, day)
            if path.exists():
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            exchange = 2 if code.startswith('9') else int(code.startswith('6'))
            time.sleep(.25)
            rows = api.get_history_minute_time_data(exchange, code, day.replace('-', ''))
            if not rows or len(rows) != 240:
                raise ValueError(f'Missing minute history for {code} {day}')
            path.write_text(json.dumps(rows, separators=(',', ':')))
    finally:
        api.disconnect()


def validate(opening, pre, points, old, wicks, daily, alternate):
    if len(points) != 240 or type(pre) is not int or not 0 <= pre <= points[0][1]:
        raise ValueError('Bad minute count or opening volume')
    if len(old) == 3 and pre and pre != old[2]:
        raise ValueError('Bad auction shares')
    if any(type(v) is not int or v < 0 or type(p) is not int or p <= 0 for p, v in points):
        raise ValueError('Invalid minute quote')
    if abs(sum(v for _, v in points) / 100 - daily[5]) > daily[5] * feed.VOLUME_TOLERANCE:
        raise ValueError('Minute/day volume mismatch')
    hi = lo = opening
    for end in range(5, 241, 5):
        k = end // 5
        group = points[end - 5:end]
        hi = wicks.get(str(k), hi)
        lo = wicks.get(str(-k), lo)
        if any(not lo <= p <= hi for p, _ in group):
            raise ValueError('Minute outside visible range')
        expected = math.floor(old[0][k - 1] / daily[1] * opening + .5)
        # TDX uses different print boundaries and whole lots. It must agree
        # with the session close but is never spliced into a Sina session.
        if (not alternate or end == 240) and group[-1][0] != expected:
            raise ValueError('Closing print mismatch')
        if not alternate and sum(v for _, v in group) != old[1][k - 1]:
            raise ValueError('Five-minute volume mismatch')
    if alternate and (pre or any(v % 100 for _, v in points)):
        raise ValueError('Invalid TDX units')


def pack(opening, pre, points, alternate):
    # One string per day keeps TypeScript and the offline page from creating
    # millions of numeric array elements before a replay is even selected.
    series = ' '.join(f'{p - opening}:{v}' for p, v in points)
    return [pre, series] + (['tdx'] if alternate else [])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    for name in ['fetch', 'fetch-supplements', 'build', 'verify']:
        mode.add_argument('--' + name, action='store_true')
    args = parser.parse_args()
    snapshot = json.loads(feed.DEST.read_text())
    if args.fetch:
        download(snapshot)
        return
    openings = json.loads(lots.DEST.read_text())
    extremes = json.loads(feed.DEST.with_name('intradayExtremes.json').read_text())
    history = {s[2:]: {b[0]: b for b in rows} for s, rows in market.history(market.SNAPSHOT).items()}
    expected = {(code, day) for code, series in snapshot.items() for day in series}
    out = {code: {} for code in snapshot}
    supplements = []
    if args.verify:
        out = json.loads(DEST.read_text())
        for code, series in out.items():
            for day, record in series.items():
                pre, raw, *source = record
                if source not in ([], ['tdx']):
                    raise ValueError('Unknown source')
                opening = openings[code][day]
                points = [[opening + int(a), int(b)] for a, b in (x.split(':') for x in raw.split(' '))]
                if source:
                    supplements.append((code, day))
                validate(opening, pre, points, snapshot[code][day], extremes[code][day], history[code][day], bool(source))
    else:
        for code, day, rows in monthly_rows(snapshot):
            opening = openings[code][day]
            if day in out[code]:
                raise ValueError('Duplicate day')
            try:
                pre, points = sina_day(rows, opening)
                validate(opening, pre, points, snapshot[code][day], extremes[code][day], history[code][day], False)
            except ValueError:
                supplements.append((code, day))
                continue
            out[code][day] = pack(opening, pre, points, False)
        if args.fetch_supplements:
            fetch_supplements(supplements)
            return
        for code, day in supplements:
            rows = json.loads(supplement_path(code, day).read_text())
            opening = openings[code][day]
            # TDX exposes yuan as binary floats. Permit only sub-nanoyuan
            # representation noise when restoring integer fen.
            if any(abs(row['price'] - round(row['price'], 2)) > 1e-9 for row in rows):
                raise ValueError('Invalid TDX price precision')
            points = [[lots.source_fen(round(row['price'], 2)), row['vol'] * 100] for row in rows]
            validate(opening, 0, points, snapshot[code][day], extremes[code][day], history[code][day], True)
            out[code][day] = pack(opening, 0, points, True)
    if expected != {(code, day) for code, series in out.items() for day in series}:
        raise ValueError('One-minute coverage differs from replay history')
    if args.build:
        DEST.write_text(json.dumps(out, sort_keys=True, separators=(',', ':')) + '\n')
    print(f'{len(out)} stocks, {len(expected)} days, {len(expected)*240} minutes. '
          f'{len(supplements)} whole-day supplements, {sum(bool(v[0]) for s in out.values() for v in s.values())} opening volumes.')


if __name__ == '__main__':
    main()
