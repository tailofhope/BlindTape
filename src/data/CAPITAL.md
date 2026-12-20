# 历史市值

内置快照覆盖 2019-01-02 至 2026-12-18 之间题库行情中的 101 只个股，共 166,843 个有效个股交易日。每条都有收盘总市值和流通 A 股市值。北交所按题库现用代码查询，起点与[行情快照](SOURCES.md)一致。

## 数据来源与核验

使用[东方财富估值分析](https://data.eastmoney.com/gzfx/detail/000858.html)的 [RPT_VALUEANALYSIS_DET 查询](https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_VALUEANALYSIS_DET&columns=SECURITY_CODE,TRADE_DATE,CLOSE_PRICE,TOTAL_MARKET_CAP,NOTLIMITED_MARKETCAP_A,TOTAL_SHARES,FREE_SHARES_A&filter=%28SECURITY_CODE%3D%22000858%22%29&sortColumns=TRADE_DATE&sortTypes=-1&pageSize=10&pageNumber=1&source=WEB&client=WEB)。只保留证券代码与交易日同时匹配原始日线的记录。

| 展示字段 | 来源字段，单位元 | 下载时逐行核对的同日数据 |
| --- | --- | --- |
| 总市值 | `TOTAL_MARKET_CAP` | 实际收盘价 × 总股本 `TOTAL_SHARES` |
| 流通市值 | `NOTLIMITED_MARKETCAP_A` | 实际收盘价 × 流通 A 股股本 `FREE_SHARES_A` |

实际收盘价取同一来源的 `CLOSE_PRICE`，相对误差上限为 0.01%。这是同一数据源内的一致性核对。总市值采用该数据源按 A 股收盘价和总股本计算的口径，涉及多地上市时会与各地股份分别计价后合计的值不同。流通市值仅计流通 A 股。历史数据可能被供应方事后修订。

## 盲测时点

仅使用已揭晓交易日的收盘市值。仅知道次日开盘时仍用前一交易日数据。停牌、无对应交易日、未覆盖的股票、指数不填值，不用相邻日期或当前市值补齐。

`capital.json` 的 `dates` 是有序交易日历。`bySymbol` 按股票六位代码存放数组，首项为首次交易在日历中的下标，后续每两项依次为一个交易日的总市值和流通市值，单位百万元，停牌用两个零占位。`capitalAt(symbol, day)` 按日期精确查询，返回亿元，精度 0.01 亿元。调用方仅对个股使用此查询。

## 校验与刷新

在仓库根目录离线运行以下检查。

```sh
python3 scripts/market_caps.py --verify
node --experimental-strip-types --test tests/capital.test.mjs
```

更新原始行情后，运行 `python3 scripts/market_caps.py --download` 联网重建快照。脚本仅查询公开估值数据，全部交易日通过校验后才写入。运行训练工具无需联网。行情数据用于本地练习，公开分发前需核实数据许可。
