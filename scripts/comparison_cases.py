"""Derive synchronized, non-overlapping trios and peer returns from the frozen local snapshot."""
import argparse
from collections import Counter, defaultdict
import json
import random

import market_cases as m

OUT = m.OUT.with_name("comparison.json")
# Fixed industry baskets, not historical concept-stock rosters. Never use performance to assign members.
PEERS = {
    "光通信": "300308 300394 300502",
    "芯片设计": "603986 688008 688041 688256",
    "半导体设备": "002371 688012 300316",
    "光伏产业链": "601012 300274 688599 688390 688223 920368",
    "锂电产业链": "300750 300014 002460 920185",
    "家电": "000333 000651 600690",
    "金融": "600036 601166 601318 600030 300059 300033",
    "能源": "600028 601857 601088",
    "汽车产业链": "002594 600660 000338",
    "医疗器械": "300760 688050 688029",
    "医药": "600276 300122 688180 920047 920946",
    "电力设备": "600406 301168 301155 301031",
    "自动化": "300124 688017 688777 301029",
    "消费电子": "002475 688036 000725",
}


def build():
    quotes = {s: {b[0]: b for b in rows} for s, rows in m.history(m.SNAPSHOT).items()}
    calendar = list(quotes[m.INDEX])
    symbols = [s for s in m.UNIVERSE if s not in m.INDICES]
    peers = {k: v.split() for k, v in PEERS.items()}
    assert all(v in {s[2:] for s in symbols} for li in peers.values() for v in li)
    labels = {sym: k for k, li in peers.items() for sym in li}
    assert len(labels) == sum(map(len, peers.values()))
    # 0.01 percentage point resolution. Omit sessions with no comparable previous bar.
    moves = {}
    for i, day in enumerate(calendar[1:], 1):
        prev = calendar[i - 1]
        values = []
        for s in symbols:
            data = quotes[s]
            if day not in data or prev not in data or not data[day][5]:
                values.append(None)
            else:
                values.append(round((data[day][4] / data[prev][4] - 1) * 10000))
        moves[day] = values

    rng = random.Random("comparison-v1")
    groups = []
    used = {}
    counts = Counter()
    # Spread industry comparisons across vintages, leaving most dates to the pattern drills.
    start = 118
    peer_stride = 27
    for i in range(start, len(calendar) - 10):
        day = calendar[i]
        pools = defaultdict(list)
        for s in symbols:
            data = quotes[s]
            if i - used.get(s, -100) < 63 or not all(d in data for d in calendar[i-118:i+11]):
                continue
            theme = m.classify([data[d] for d in calendar[i-59:i+1]], False)
            if theme:
                pools[theme, m.board(s)].append(s)
            if s[2:] in labels:
                pools["同行对照", labels[s[2:]]].append(s)
        # Pick a scarce theme first. Never choose a trio by comparing subsequent returns.
        due = (i - start) // peer_stride + 1
        available = [k for k, v in pools.items() if len(v) >= 3 and (k[0] != "同行对照" or counts[k[0]] < due)]
        rng.shuffle(available)
        if not available:
            continue
        pick = min(available, key=lambda k: -1 if k[0] == "同行对照" else counts[k[0]])
        trio = rng.sample(pools[pick], 3)
        groups.append([day, pick[0], [
            [s[2:], m.UNIVERSE[s], m.board(s), [quotes[s][d][1:] for d in calendar[i-59:i+4]]]
            for s in trio
        ]])
        for s in trio:
            used[s] = i
        counts[pick[0]] += 1
    openings = {d: [quotes[s][d][1] for s in (m.INDEX, "sz399001")] for d in calendar}
    return dict(symbols=[s[2:] for s in symbols], boards=[m.board(s) for s in symbols],
                moves=moves, openings=openings, peers=peers, groups=groups)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    data = build()
    print(len(data["groups"]), Counter(t for _, t, _ in data["groups"]))
    if args.verify:
        if json.loads(OUT.read_text()) != data:
            raise SystemExit("Unexpected comparison data")
    else:
        OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
