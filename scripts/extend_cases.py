"""Preview, append and verify BlindTape exercises from the bundled offline snapshot."""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import random

if __package__:
    from . import market_cases as source
else:
    import market_cases as source


TICKERS = {t[2:]: t for t in source.UNIVERSE}
LEGACY = {old: t for t, (_, old, _) in source.BSE.items()}
BOARDS = ("main", "star", "bse", "chinext", "index")


def ticker_for(value):
    code = value.lower()
    if code in source.UNIVERSE:
        return code
    if code in TICKERS:
        return TICKERS[code]
    if code.removeprefix("bj") in LEGACY:
        return LEGACY[code.removeprefix("bj")]
    raise argparse.ArgumentTypeError("行情快照中没有这个证券代码")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


class Snapshot:
    def __init__(self):
        self.quotes = {t: {row[0]: row for row in rows}
                       for t, rows in source.history(source.SNAPSHOT).items()}
        self.days = sorted(self.quotes[source.INDEX])
        self.positions = {day: i for i, day in enumerate(self.days)}
        market = read_json(source.MARKET)
        for day in self.days:
            sh, sz = self.quotes[source.INDEX][day], self.quotes["sz399001"][day]
            if market.get(day) != [sh[5], sh[4], sz[4], sz[5]]:
                raise ValueError(f"大盘对照数据与快照不符，交易日 {day}")

    def case_at(self, ticker, cut):
        """cut is the last visible day. Future prices never enter classification."""
        if cut < 118 or cut + 10 >= len(self.days):
            return None
        data = self.quotes[ticker]
        days = self.days[cut - 118:cut + 11]
        if ticker in source.BSE and days[0] < source.BSE[ticker][2]:
            return None
        if not all(day in data for day in days):
            return None
        visible = [data[d] for d in days[59:119]]
        index = ticker in source.INDICES
        theme = source.classify(visible, index)
        if not theme:
            return None
        item = dict(id=source.identifier(ticker, self.days[cut]), symbol=ticker[2:],
                    name=source.UNIVERSE[ticker], kind="index" if index else "stock",
                    theme=theme, warmup=[data[d][4] for d in days[:59]],
                    bars=visible + [data[d] for d in days[119:]], board=source.board(ticker),
                    warmupVolume=[data[d][5] for d in days[54:59]])
        if ticker in source.BSE:
            item["legacySymbol"] = source.BSE[ticker][1]
        return item

    def validate(self, cases, prefix):
        """Verify source rows and reserve the 70-day windows, excluding warm-ups."""
        if not isinstance(cases, list) or not cases:
            raise ValueError("题库必须是非空 JSON 数组")
        if cases[:len(prefix)] != prefix:
            raise ValueError("原题顺序或内容发生变化，无法保证历史兼容")
        ids, cuts, blocked = set(), set(), defaultdict(set)
        for i, item in enumerate(cases, 1):
            try:
                ticker = TICKERS[item["symbol"]]
                cut = self.positions[item["bars"][59][0]]
                key = item["id"]
            except (KeyError, TypeError, IndexError):
                raise ValueError(f"第 {i} 题缺少有效的代码、日期或 ID") from None
            if item != self.case_at(ticker, cut):
                raise ValueError(f"第 {i} 题的行情、预热或元数据与快照不符")
            if key in ids or cut in cuts or cut in blocked[ticker]:
                raise ValueError(f"第 {i} 题重复使用 ID、判断日或同一标的的行情窗口")
            ids.add(key)
            cuts.add(cut)
            blocked[ticker].update(range(cut - 69, cut + 70))
        return cuts, blocked

    def candidates(self, reservations, boards, themes, symbols):
        cuts, blocked = reservations
        for ticker in source.UNIVERSE:
            if boards and source.board(ticker) not in boards:
                continue
            if symbols and ticker not in symbols:
                continue
            for cut in range(118, len(self.days) - 10):
                if cut in cuts or cut in blocked[ticker]:
                    continue
                item = self.case_at(ticker, cut)
                if item and (not themes or item["theme"] in themes):
                    yield cut, item


def select(candidates, count, seed):
    """Spread new questions over symbols and themes. Ties use stable seeded order."""
    pool = list(candidates)
    random.Random(seed).shuffle(pool)
    counts = Counter()
    selected = []
    while pool and len(selected) < count:
        cut, item = min(pool, key=lambda p: (counts[p[1]["theme"]], counts[p[1]["symbol"]]))
        selected.append(item)
        counts.update((item["theme"], item["symbol"]))
        pool = [(day, other) for day, other in pool if day != cut and
                (other["symbol"] != item["symbol"] or abs(cut - day) >= 70)]
    return selected


def main(argv=None):
    parser = argparse.ArgumentParser(description="基于内置行情快照追加题目。默认只预览，筛选项可重复。")
    parser.add_argument("--input", type=Path, default=source.OUT, help="已有题库，默认为应用题库")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--output", type=Path, help="输出包含原题的完整新文件，不覆盖已有文件")
    modes.add_argument("--verify", type=Path, nargs="?", const=True, metavar="FILE",
                       help="仅校验指定文件，省略路径时校验 --input")
    parser.add_argument("--board", choices=BOARDS, action="append", help="限定板块")
    parser.add_argument("--theme", choices=source.THEMES, action="append", help="限定盘面形态")
    parser.add_argument("--symbol", type=ticker_for, action="append", help="六位代码或含交易所前缀的代码")
    parser.add_argument("--count", type=int, default=20, help="最多新增题数，默认 20")
    parser.add_argument("--seed", type=int, default=0, help="固定同等候选的抽取顺序，默认 0")
    args = parser.parse_args(argv)
    if args.count < 1:
        parser.error("--count 必须为正整数")
    try:
        snapshot = Snapshot()
        cases = read_json(args.input)
        # Verify against the original reproducible set even after an extended
        # deck was moved into the application. Appending has no fixed size cap.
        prefix = []
        if args.verify:
            prefix, _ = source.build(source.SNAPSHOT)
        elif args.input != source.OUT:
            prefix = read_json(source.OUT)
        reservations = snapshot.validate(cases, prefix)
        if args.verify:
            if args.verify is not True:
                extended = read_json(args.verify)
                snapshot.validate(extended, cases)
                cases = extended
            print(f"校验通过，共 {len(cases)} 题。")
            return
        pool = snapshot.candidates(reservations, args.board, args.theme, args.symbol)
        new = select(pool, args.count, args.seed)
        if not new:
            raise ValueError("没有符合条件且不重叠的候选，未写入文件。请减少筛选条件。")
        extended = cases + new
        snapshot.validate(extended, cases)
        if len(new) < args.count:
            print(f"请求 {args.count} 题，本轮仅选出 {len(new)} 题，未放宽条件。")
        print(f"原有 {len(cases)} 题，新增 {len(new)} 题，合计 {len(extended)} 题。")
        for field in ("board", "theme"):
            counts = Counter(c[field] for c in new)
            print("  ".join(f"{k} {v}" for k, v in sorted(counts.items())))
        if args.output:
            text = json.dumps(extended, ensure_ascii=False, separators=(",", ":")) + "\n"
            with args.output.open("x", encoding="utf-8") as file:
                file.write(text)
            print(f"已保存至 {args.output}")
        else:
            print("仅预览。添加 --output 文件路径可保存。")
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
