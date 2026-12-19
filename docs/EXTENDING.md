# 扩充 BlindTape 题库

已有快照涵盖 2019–2025 年间 101 只股票和 8 个指数的历史日线。可以先从这批数据中寻找尚未使用的片段。要引入快照外的新股票或新年份，请看文末的维护步骤。

以下命令从仓库根目录执行，使用 Python 3.10 以上版本的标准库。构建网页前请先运行一次 `npm ci`。

## 1. 先看看有哪些题

```sh
python3 scripts/extend_cases.py --board star --count 12
python3 scripts/extend_cases.py --symbol 688981 --theme 放量突破 --count 1
python3 scripts/extend_cases.py --symbol 835185 --count 1
```

没有指定 `--output` 时，脚本只显示数量与分类。北交所支持当前代码和题库已收录的旧代码。

| 参数 | 用途 |
| --- | --- |
| `--board` | `main` 沪深主板、`chinext` 创业板、`star` 科创板、`bse` 北交所、`index` 指数 |
| `--symbol` | 指定单个标的，支持六位代码或交易所前缀，例如 `sh688981` |
| `--theme` | 放量突破、缩量回踩、冲高回落、放量下破、超跌反弹、箱体震荡 |
| `--count` | 本轮最多追加多少道题，默认 20 |
| `--seed` | 同等候选的随机种子，默认 0。数据和参数相同会得到相同结果 |
| `--input` | 已有完整题库，默认读取 `src/data/cases.json` |
| `--output` | 写入一份新的完整 JSON，原题保留在前，新题在后。已有同名文件会被拒绝覆盖 |
| `--verify` | 检查题目、行情和前序题库的一致性，不生成新题 |

同类条件可以重复指定，跨类条件必须同时满足。例如 `--board star --board chinext --theme 缩量回踩` 会选取科创板或创业板中符合缩量回踩条件的窗口。

## 2. 分两次新增 18 道题

用随仓库提供的初始快照按默认种子运行，第一步从 1,080 题扩到 1,092 题，第二步扩到 1,098 题。

```sh
python3 scripts/extend_cases.py --board star --count 12 --output cases.extra.json
python3 scripts/extend_cases.py --input cases.extra.json --board bse --count 6 --output cases.more.json
python3 scripts/extend_cases.py --input cases.extra.json --verify cases.more.json
npm run build -- --cases cases.more.json
```

打开 `dist/index.html`，在「训练说明」中核对总数。Mac 版还需再执行 `./macos/build.sh`。使用同一入口可保留已有训练历史。若重跑同一示例，请给输出文件换一个新名字。

构建时会先验证自定义题库。它必须完整保留内置题目的顺序与内容。扩题只影响指定的输出文件和本次构建，内置题库无需覆盖。仓库默认忽略 `cases.*.json` 和 `decks/` 目录。恢复内置题库时重新运行 `npm run build`，不要清理训练记录。

可选的浏览器回归测试要求本机已安装 Chrome。

```sh
npm run test:browser -- --cases cases.more.json
```

## 3. 怎样保证题目可用

| 区间 | 数据及用途 |
| --- | --- |
| T−118 至 T−60 | 59 根收盘价预热均线、MACD、RSI，其中最后 5 天的成交量用于计算量比 |
| T−59 至 T | 用户可见的 60 根日线。只用这个区间判断盘面形态 |
| T+1 至 T+10 | 留给 1、3、5、10 日的验证。选题只检查这些交易日的数据是否齐全 |

每题要求连续 129 个交易日。判断日须全库唯一，同一标的的 70 日展示及验证区间不得重复使用。预热区间允许重叠。若候选不足，脚本会少选并提示。完全没有候选时不创建输出文件。可以先减少筛选条件，不必放宽数据质量要求。

题库的 `id` 由带市场前缀的代码与判断日生成，训练记录与收藏都通过它关联。修改分类规则时应保留旧题的原始标签，避免把旧判断换成另一道题。数据字段、复权和筛选阈值见[题库口径](../src/data/SOURCES.md)。

## 4. 新增快照以外的标的、年份或形态

这部分需要更新数据和生成器。`--symbol` 只在本地快照中筛选，不能自动获取新股票。

1. **扩展标的清单**。在 [market_cases.py](../scripts/market_cases.py) 的标的表中登记代码和名称，确保 `UNIVERSE` 与 `board()` 能正确识别。北交所另核实新旧代码和最早可用交易日。为保留原有抽样序列，新增标的应独立于冻结的两轮抽样池，例如将新字典合入 `UNIVERSE`，同时保留 `build()` 中原有的两次 `select()` 输入。
2. **准备并核查日线**。每条记录按 `[日期, 开盘, 最高, 最低, 收盘, 成交手数]` 排列，日期使用 `YYYY-MM-DD`。股票统一后复权，指数沿用原始点位。核实来源许可、复权、单位、上市日和缺失交易日。优先在独立目录核验新数据，避免直接覆盖冻结快照。脚本中的 `download()` 受返回历史长度与截止日期限制。
3. **扩展快照**。离线快照是以带市场前缀的代码为键、按日期升序日线数组为值的 gzip JSON。将已验证的新行情合并到快照副本，保留旧记录，更新 `SNAPSHOT` 指向。跨年扩展还要同步完整交易日历、沪深两条指数、大盘对照文件、日期范围和基准校验。不要用填零或插值补交易日。
4. **追加并验证**。在独立版本中运行增量脚本的 `--symbol`、`--verify` 和自定义构建。若要纳入下一版内置题库，需同步更新 `build()`、`check()`、`verify()` 的抽样规则及题量约束，并保留旧版作为前缀的校验。固定快照的 `--build` 会写回默认数据，不能用它代替日常增量追加。
5. **新增形态**。扩充 `THEMES` 和 `classify()`，记录特征、阈值与匹配优先级，并同步成长分析的形态分组和测试。新规则只能读取 T 日及以前的数据，建议加入改动未来价格也不会影响选题的测试。

默认题库和增量工具的回归命令如下。

```sh
python3 scripts/market_cases.py --verify
npm run test:decks
npm test
```
