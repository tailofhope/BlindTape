"""Rebuild or check BlindTape's offline sample. Python 3.10+, no dependencies."""

import argparse
from collections import Counter
from datetime import date
import gzip
import hashlib
import json
import math
from pathlib import Path
import random
import time
from urllib.request import urlopen


OUT = Path(__file__).resolve().parents[1] / "src/data/cases.json"
MARKET = OUT.with_name("market.json")
SNAPSHOT = Path(__file__).with_name("quotes-2019-2025.json.gz")
UPDATE = SNAPSHOT.with_name("quotes-2026.json.gz")
LAST_SESSION = "2026-12-18"
LEGACY_COUNT = 1080
LEGACY_HASH = "a343c4bf60e51fcde2f3238c4c25a736e991afdf8b8dee917598d45faffe62dc"
FEATURED = "f12e82039d47"
ORIGINAL_HASH = "00bd4759a70c669e5f7065ef5548032a18f8e0bbb5c87bbd84668cbbc4dae04f"
API = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData"
FACTORS = "https://finance.sina.com.cn/realstock/company/{}/hfq.js"
INDEX = "sh000001"
INDICES = {
    INDEX: "上证指数", "sz399001": "深证成指", "sz399006": "创业板指",
    "sh000300": "沪深300", "sh000016": "上证50", "sh000905": "中证500",
    "sh000852": "中证1000", "sz399330": "深证100",
}
SYMBOLS = {
    "sh600519": "贵州茅台", "sh600036": "招商银行", "sh600030": "中信证券",
    "sh600900": "长江电力", "sh600276": "恒瑞医药", "sh600031": "三一重工",
    "sh601899": "紫金矿业", "sh601088": "中国神华", "sh601012": "隆基绿能",
    "sh603986": "兆易创新", "sh601318": "中国平安", "sh600309": "万华化学",
    "sz000333": "美的集团", "sz000063": "中兴通讯", "sz000858": "五粮液",
    "sz002594": "比亚迪", "sz002415": "海康威视", "sz002475": "立讯精密",
    "sz300750": "宁德时代", "sz300059": "东方财富", "sz300308": "中际旭创",
    "sz300760": "迈瑞医疗", "sz300274": "阳光电源", "sz300124": "汇川技术",
    "sh600028": "中国石化", "sh601857": "中国石油", "sh600406": "国电南瑞",
    "sh600887": "伊利股份", "sh601888": "中国中免", "sh600150": "中国船舶",
    "sh600111": "北方稀土", "sh600585": "海螺水泥", "sh600009": "上海机场",
    "sh600690": "海尔智家", "sh601166": "兴业银行", "sh600660": "福耀玻璃",
    "sz000651": "格力电器", "sz000725": "京东方Ａ", "sz000338": "潍柴动力",
    "sz002230": "科大讯飞", "sz002371": "北方华创", "sz002460": "赣锋锂业",
    "sz002352": "顺丰控股", "sz002027": "分众传媒", "sz300015": "爱尔眼科",
    "sz300033": "同花顺", "sz300122": "智飞生物", "sz300014": "亿纬锂能",
}

STAR = {
    "sh688981": "中芯国际", "sh688256": "寒武纪", "sh688041": "海光信息",
    "sh688012": "中微公司", "sh688008": "澜起科技", "sh688111": "金山办公",
    "sh688036": "传音控股", "sh688169": "石头科技", "sh688599": "天合光能",
    "sh688390": "固德威", "sh688223": "晶科能源", "sh688363": "华熙生物",
    "sh688180": "君实生物", "sh688029": "南微医学", "sh688050": "爱博医疗",
    "sh688017": "绿的谐波", "sh688009": "中国通号", "sh688188": "柏楚电子",
    "sh688122": "西部超导", "sh688777": "中控技术",
}
CHINEXT = {
    "sz300502": "新易盛", "sz300394": "天孚通信", "sz300413": "芒果超媒",
    "sz300316": "晶盛机电", "sz301029": "怡合达", "sz301269": "华大九天",
    "sz301168": "通灵股份", "sz301155": "海力风电", "sz301031": "中熔电气",
}
# BSE's public migration table: current symbol -> (name, legacy symbol, first
# usable BSE day). For transferred stocks never include pre-BSE sessions.
BSE_OPEN = "2021-11-15"
BSE_SWITCH = "2025-10-09"
BSE = {
    "bj920185": ("贝特瑞", "835185", BSE_OPEN),
    "bj920368": ("连城数控", "835368", BSE_OPEN),
    "bj920599": ("同力股份", "834599", BSE_OPEN),
    "bj920799": ("艾融软件", "830799", BSE_OPEN),
    "bj920077": ("吉林碳谷", "836077", BSE_OPEN),
    "bj920640": ("富士达", "835640", BSE_OPEN),
    "bj920047": ("诺思兰德", "430047", BSE_OPEN),
    "bj920946": ("森萱医药", "830946", BSE_OPEN),
    "bj920418": ("苏轴股份", "430418", BSE_OPEN),
    "bj920510": ("丰光精密", "430510", BSE_OPEN),
    "bj920167": ("同享科技", "839167", BSE_OPEN),
    "bj920819": ("颖泰生物", "833819", BSE_OPEN),
    "bj920735": ("德源药业", "832735", BSE_OPEN),
    "bj920239": ("长虹能源", "836239", BSE_OPEN),
    "bj920509": ("同惠电子", "833509", BSE_OPEN),
    "bj920826": ("盖世食品", "836826", BSE_OPEN),
    "bj920489": ("佳先股份", "430489", BSE_OPEN),
    "bj920808": ("曙光数创", "872808", "2022-11-18"),
    "bj920033": ("康普化学", "834033", "2022-12-21"),
    "bj920402": ("硅烷科技", "838402", "2022-09-28"),
    "bj920491": ("奥迪威", "832491", "2022-06-14"),
    "bj920533": ("骏创科技", "833533", "2022-05-24"),
    "bj920571": ("国航远洋", "833171", "2022-12-15"),
    "bj920139": ("华岭股份", "430139", "2022-10-28"),
}
EXTRA = STAR | CHINEXT | {ticker: value[0] for ticker, value in BSE.items()}

UNIVERSE = INDICES | SYMBOLS | EXTRA
BASE_COUNTS = {"index": 20, "stock": 100}
EXTRA_COUNTS = {"bse": 24, "star": 24, "chinext": 12}
UPDATE_COUNTS = {"main": 13, "star": 7, "chinext": 6, "bse": 7, "index": 2}
THEMES = ("放量突破", "缩量回踩", "冲高回落", "放量下破", "超跌反弹", "箱体震荡")


def download(folder):
    """GET public quotes and factors. Parse only JSON, never execute vendor JS."""
    folder.mkdir(parents=True, exist_ok=True)
    for ticker in UNIVERSE:
        path = folder / f"{ticker}.json"
        if path.exists():
            continue
        print(ticker, flush=True)
        time.sleep(0.25)
        with urlopen(f"{API}?symbol={ticker}&scale=240&ma=no&datalen=2500", timeout=20) as res:
            raw = json.load(res)
        factors = [("1900-01-01", 1.)]
        if ticker not in INDICES:
            time.sleep(0.25)
            with urlopen(FACTORS.format(ticker), timeout=20) as res:
                data = res.read().decode().split("=", 1)[1].strip()
            visible = json.JSONDecoder().raw_decode(data)[0]["data"]
            factors = sorted([(v["d"], float(v["f"])) for v in visible], reverse=True)
        start = BSE[ticker][2] if ticker in BSE else "2019-01-01"
        rows = []
        for row in raw:
            day = row["day"]
            if start <= day <= LAST_SESSION and int(row["volume"]) > 0:
                f = next(v for d, v in factors if d <= day)
                prices = [round(float(row[k]) * f, 4) for k in ("open", "high", "low", "close")]
                rows.append([day, *prices, round(int(row["volume"]) / 100)])
        if ticker in BSE:
            legacy = "bj" + BSE[ticker][1]
            time.sleep(0.25)
            with urlopen(f"{API}?symbol={legacy}&scale=240&ma=no&datalen=2500", timeout=20) as res:
                old = json.load(res)
            # Some legacy feeds stop before the migration date. Compare every
            # overlapping session, but never splice either source or fill gaps.
            match = {r["day"]: r for r in raw if start <= r["day"] < BSE_SWITCH}
            prior = {r["day"]: r for r in old if start <= r["day"] < BSE_SWITCH}
            overlap = match.keys() & prior.keys()
            if len(overlap) < 200 or any(match[d] != prior[d] for d in overlap):
                raise ValueError(f"Legacy code history does not match {ticker}")
            print("Verified overlapping sessions", len(overlap), flush=True)
        if len(rows) < 300 or (ticker not in EXTRA and rows[0][0] > "2019-01-31"):
            raise ValueError(f"Check coverage for {ticker}")
        path.write_text(json.dumps(rows), encoding="utf-8")


def history(source):
    if source.is_dir():
        return {t: json.loads((source / f"{t}.json").read_text()) for t in UNIVERSE}
    with gzip.open(source, "rt", encoding="utf-8") as stream:
        rows = json.load(stream)
    if source == SNAPSHOT:
        # Keep previous years byte-for-byte immutable. The incremental snapshot
        # contains only new sessions, in the same units and adjustment basis.
        with gzip.open(UPDATE, "rt", encoding="utf-8") as stream:
            fresh = json.load(stream)
        for ticker in UNIVERSE:
            rows[ticker].extend(fresh[ticker])
    return rows


def classify(past, is_index):
    """Only the 60 displayed daily bars, with smaller moves for broad indices."""
    _, o, h, l, c, v = past[-1]
    prev = past[-2][4]
    recent = past[-21:-1]
    top = max(b[2] for b in recent)
    bottom = min(b[3] for b in recent)
    relative_vol = 20 * v / sum(b[5] for b in recent)
    scale = 0.4 if is_index else 1
    if relative_vol >= (1.15 if is_index else 1.4) and c > top and c / prev >= 1 + 0.025 * scale:
        return "放量突破"
    if relative_vol >= (1.15 if is_index else 1.3) and c < bottom and c / prev <= 1 - 0.025 * scale:
        return "放量下破"
    if (h > top and h / prev >= 1 + 0.03 * scale and h / c >= 1 + 0.025 * scale
            and (h - max(c, o)) >= 0.5 * (h - l)):
        return "冲高回落"
    if (prev / top <= 1 - 0.15 * scale and prev / bottom <= 1 + 0.04 * scale
            and c / prev >= 1 + 0.035 * scale and c > o):
        return "超跌反弹"
    ma20 = sum(b[4] for b in past[-20:]) / 20
    ma20_before = sum(b[4] for b in past[-30:-10]) / 20
    if (ma20 / ma20_before >= 1 + 0.04 * scale and abs(c / ma20 - 1) <= 0.02 * scale
            and c < prev and c / top <= 1 - 0.05 * scale
            and relative_vol <= (0.9 if is_index else 0.75)):
        return "缩量回踩"
    if (0.07 * scale <= top / bottom - 1 <= 0.16 * scale and bottom < c < top
            and abs(c / recent[0][4] - 1) <= 0.03 * scale
            and abs(ma20 / ma20_before - 1) <= 0.02 * scale):
        mid = (top + bottom) / 2
        sides = [b[4] > mid for b in recent if abs(b[4] / mid - 1) > 0.01 * scale]
        if sum(a != b for a, b in zip(sides, sides[1:])) >= 3:
            return "箱体震荡"


def identifier(ticker, day):
    return hashlib.sha256(f"blind-tape/{ticker}/{day}".encode()).hexdigest()[:12]


def board(ticker):
    if ticker in INDICES:
        return "index"
    if ticker in BSE:
        return "bse"
    if ticker in STAR:
        return "star"
    return "chinext" if ticker.startswith("sz30") else "main"


def build(source):
    rows = history(source)
    quotes = {t: {b[0]: b for b in rows[t]} for t in UNIVERSE}
    calendar = list(quotes[INDEX])
    legacy = [day for day in calendar if day < "2026-01-01"]
    if (len(legacy) != 1699 or calendar != sorted(calendar) or calendar[-1] != LAST_SESSION
            or len(calendar) - len(legacy) != 233
            or any(list(quotes[t]) != calendar for t in INDICES)):
        raise ValueError(f"Check index trading calendars through {LAST_SESSION}")
    for ticker, data in quotes.items():
        if len(data) != len(rows[ticker]) or not data.keys() <= quotes[INDEX].keys():
            raise ValueError(f"Duplicate or off-calendar day for {ticker}")
    market = {}
    for day in calendar:
        sh, sz = quotes[INDEX][day], quotes["sz399001"][day]
        market[day] = [sh[5], sh[4], sz[4], sz[5]]

    # Freeze the original round. Its random stream must not depend on new symbols.
    base = select(quotes, legacy, INDICES | SYMBOLS, BASE_COUNTS, "BlindTape-2")
    extra = select(quotes, legacy, EXTRA, EXTRA_COUNTS, "BlindTape-3",
                   excluded={c["bars"][59][0] for c in base})
    previous = base + extra
    # January decisions can use 2025 bars, but must not reuse any previous
    # display or validation window for that instrument.
    first_end = {ticker: len(legacy) + 1 for ticker in UNIVERSE}
    tickers = {ticker[2:]: ticker for ticker in UNIVERSE}
    for case in previous:
        ticker = tickers[case["symbol"]]
        first_end[ticker] = max(first_end[ticker], legacy.index(case["bars"][-1][0]) + 61)
    update = select(quotes, calendar, UNIVERSE, UPDATE_COUNTS, "BlindTape-2026", first_end=first_end)
    return previous + update, market


def select(quotes, calendar, universe, quotas, seed, excluded=(), first_end=None):
    original = "stock" in quotas
    rng = random.Random(seed)
    pools = {(group, theme): [] for group in quotas for theme in THEMES}
    for ticker in universe:
        data = quotes[ticker]
        is_index = ticker in INDICES
        for end in range(first_end[ticker] if first_end else 119, len(calendar) - 9):
            if calendar[end-1] in excluded or not set(calendar[end-119:end+10]).issubset(data):
                continue
            theme = classify([data[d] for d in calendar[end-60:end]], is_index)
            if theme:
                group = ("index" if is_index else "stock") if original else board(ticker)
                pools[group, theme].append((ticker, end))
    for pool in pools.values():
        rng.shuffle(pool)

    # Keep every decision day distinct. Never reuse a bar on the same instrument
    # across the 70-day display + answer windows. Warm-up closes can overlap.
    picks = []
    by_symbol = Counter()
    by_year = Counter()
    remaining = {key: quotas[key[0]] for key in pools}
    while remaining:
        # Pick the scarcest class first. Preserve the opening case and index
        # priority of the original deck.
        group, theme = min(remaining, key=lambda k: (
            original and k[0] != "index", len(pools[k]) / remaining[k]))
        if original and not picks:
            group, theme = "stock", "缩量回踩"
        pool = pools[group, theme]
        if not pool:
            raise ValueError(f"Insufficient non-overlapping windows for {group} {theme}")
        if first_end:
            # In a single year most eligible dates must be used. Prefer the
            # least contested dates and symbols to leave other pools viable.
            dates = Counter(e for k in remaining for _, e in pools[k])
            symbols = Counter(s for k in remaining for s, _ in pools[k])
            ticker, end = min(pool, key=lambda x: dates[x[1]] + symbols[x[0]])
        else:
            ticker, end = min(pool, key=lambda x: (
                original and not picks and identifier(x[0], calendar[x[1]-1]) != FEATURED,
                by_symbol[x[0]], by_year[calendar[x[1]-1][:4]]))
        day = calendar[end-1]
        by_symbol[ticker] += 1
        by_year[day[:4]] += 1
        data = quotes[ticker]
        kind = "index" if ticker in INDICES else "stock"
        item = dict(id=identifier(ticker, day), symbol=ticker[2:], name=universe[ticker],
                    kind=kind, theme=theme, warmup=[data[d][4] for d in calendar[end-119:end-60]],
                    bars=[data[d] for d in calendar[end-60:end+10]], board=board(ticker),
                    warmupVolume=[data[d][5] for d in calendar[end-65:end-60]])
        if ticker in BSE:
            item["legacySymbol"] = BSE[ticker][1]
        picks.append(item)
        remaining[group, theme] -= 1
        if remaining[group, theme] == 0:
            del remaining[group, theme]
        for other in remaining:
            pools[other] = [(s, e) for s, e in pools[other]
                            if e != end and (s != ticker or abs(e - end) >= 70)]

    # Start with a swing, consolidation, rally and pullback visible in the first
    # 60 bars. Alternate exercises to limit immediate repetition in fixed order.
    rng.shuffle(picks)
    picks.sort(key=lambda item: item["id"] != FEATURED)
    ordered = []
    while picks:
        recent = ordered[-3:]
        item = min(picks, key=lambda p: (
            p["kind"] != ("index" if len(ordered) % 6 == 1 else "stock"),
            any(c["symbol"] == p["symbol"] for c in recent),
            any(c["theme"] == p["theme"] for c in recent)))
        ordered.append(item)
        picks.remove(item)
    return ordered


def verify(cases, market):
    # Existing history references the first deck. Reject changes in any
    # original field, order or identity, even when the generator also changes.
    original = [{k: v for k, v in case.items() if k not in {"board", "warmupVolume"}}
                for case in cases[:720]]
    blob = json.dumps(original, sort_keys=True, separators=(",", ":")).encode()
    if hashlib.sha256(blob).hexdigest() != ORIGINAL_HASH:
        raise ValueError("Original 720 cases changed")
    blob = json.dumps(cases[:LEGACY_COUNT], sort_keys=True, separators=(",", ":")).encode()
    if hashlib.sha256(blob).hexdigest() != LEGACY_HASH:
        raise ValueError("Original 1,080 cases changed")
    if (cases, market) != build(SNAPSHOT):
        raise ValueError("Data files differ from the frozen snapshot")
    data = {t[2:]: {r[0]: r for r in records} for t, records in history(SNAPSHOT).items()}
    calendar = sorted(market)
    for case in cases:
        source = data[case["symbol"]]
        start = calendar.index(case["bars"][0][0])
        prior = [source[day] for day in calendar[start-59:start]]
        assert case["warmup"] == [bar[4] for bar in prior]
        assert case["warmupVolume"] == [bar[5] for bar in prior[-5:]]
        assert case["bars"] == [source[day] for day in calendar[start:start+70]]
    print("Original deck unchanged. All bars, warm-ups and market rows match.")


def check(cases, market):
    calendar = sorted(market)
    assert calendar[-1] == LAST_SESSION
    assert all(c["bars"][59][0].startswith("2026-") for c in cases[LEGACY_COUNT:])
    assert all(len(row) == 4 and all(0 < v < math.inf for v in row) for row in market.values())
    names = {t[2:]: name for t, name in UNIVERSE.items()}
    tickers = {t[2:]: t for t in UNIVERSE}
    assert {c["symbol"] for c in cases} == set(tickers)
    for entries, key, quotas in ((cases[:720], "kind", BASE_COUNTS),
                                 (cases[720:LEGACY_COUNT], "board", EXTRA_COUNTS),
                                 (cases[LEGACY_COUNT:], "board", UPDATE_COUNTS)):
        assert Counter((c[key], c["theme"]) for c in entries) == {
            (group, theme): count for group, count in quotas.items() for theme in THEMES}
    ids, cuts, seen = set(), set(), set()
    for case in cases:
        symbol, bars = case["symbol"], case["bars"]
        ticker = tickers[symbol]
        assert case["kind"] == ("index" if ticker in INDICES else "stock")
        assert case["name"] == names[symbol] and len(bars) == 70
        assert case["board"] == board(ticker)
        assert len(case["warmupVolume"]) == 5
        assert all(isinstance(v, int) and v > 0 for v in case["warmupVolume"])
        assert len(case["warmup"]) == 59 and all(0 < c < math.inf for c in case["warmup"])
        assert classify(bars[:60], ticker in INDICES) == case["theme"] and case["theme"] in THEMES
        assert identifier(ticker, bars[59][0]) == case["id"] and case["id"] not in ids
        assert bars[59][0] not in cuts
        start = calendar.index(bars[0][0])
        assert start >= 59 and calendar[start:start+70] == [b[0] for b in bars]
        if ticker in BSE:
            assert calendar[start-59] >= BSE[ticker][2] and case["legacySymbol"] == BSE[ticker][1]
        ids.add(case["id"])
        cuts.add(bars[59][0])
        last = None
        for day, o, h, l, c, v in bars:
            current = date.fromisoformat(day)
            assert last is None or 0 < (current - last).days <= 12
            assert current.weekday() < 5 and "2019-01-01" <= day <= LAST_SESSION
            assert (ticker, day) not in seen
            if ticker == INDEX:
                assert market[day][:2] == [v, c]
            elif ticker == "sz399001":
                assert market[day][2:] == [c, v]
            seen.add((ticker, day))
            assert 0 < l <= min(o, c) <= max(o, c) <= h < math.inf
            assert isinstance(v, int) and v > 0
            last = current
    print(len(cases), "cases,", len(seen), "unique bars")
    print(Counter(c["board"] for c in cases))
    print(Counter((c["kind"], c["theme"]) for c in cases))
    print(Counter(c["bars"][59][0][:4] for c in cases))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--download", type=Path, metavar="FOLDER")
    actions.add_argument("--build", type=Path, nargs="?", const=SNAPSHOT, metavar="FOLDER",
                         help="Rebuild both data files using the frozen snapshot or a new cache")
    actions.add_argument("--verify", action="store_true",
                         help="Reproduce the entire dataset in memory and compare with the app")
    args = parser.parse_args()
    if args.download:
        download(args.download)
    elif args.build:
        cases, market = build(args.build)
        check(cases, market)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        for path, data in [(OUT, cases), (MARKET, market)]:
            path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n",
                            encoding="utf-8")
    else:
        cases, market = json.loads(OUT.read_text(encoding="utf-8")), json.loads(MARKET.read_text())
        check(cases, market)
        if args.verify:
            verify(cases, market)
