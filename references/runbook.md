# 如何复算或换一组条件

在仓库根目录，即 `SKILL.md` 所在目录运行。需要 Node.js 22 或更新版本，不用安装 npm 包。命令在 PowerShell、macOS 和 Linux 使用相同参数。默认数据是归档的 fUST 模型输入，无需联网。

## 从一笔利息开始

```sh
node scripts/funding.cjs quote --amount 50000 --hours 24 --daily-pct 0.0389
node scripts/funding.cjs quote --amount 50000 --hours 24 --apr-pct 14.1985
node scripts/funding.cjs quote --amount 10000 --hours 0.25 --daily-pct 0.06 --manual-return --fee-pct 18
```

前两行的 `net` 都是 16.5325。第三行按隐藏单费率、借方手动提前归还的 1 小时最低计息模拟，`net` 为 0.205。`quote` 只计算已借出的一段固定利率，不检查可成交性。浮动时按利率变化分段算，手动归还的最低计息规则只对整笔贷款判断一次。

## 复现与比较

```sh
node scripts/funding.cjs compare
node scripts/funding.cjs compare --days 30 --drop-extremes --json
node scripts/funding.cjs replay --plan enhanced --daily
node scripts/funding.cjs rank --capital 500000 --json
node scripts/funding.cjs rank --capital 100000 --fixed-days 30 --json
node scripts/funding.cjs rank --capital 500000 --max-long-pct 20 --json
```

- `compare` 计算八套预设，显示同场景相对 `frr` 的净息差。`--json` 返回完整数组。
- `replay` 默认回放 `enhanced`，始终输出 JSON。`--daily` 增加逐日净息和利用率。
- `rank` 需要 30 个完整自然日，按 [研究中的三项条件](study.md) 重算。默认使用 30 天浮动、120 天固定和两档预设固定报价。用 `--float-days`、`--fixed-days` 修改期限，`--max-long-pct 20` 限定超过 30 天的本金最多占 20%。前者限制借期，后者只排除不合要求的配比，不把长单自动改成短单。`rows` 按周净息排列，可能包含未通过的组合。读取 `winner` 和 `passed`，不要直接选第一行。`winner` 为空时说明没有通过者。`excludedBelowMinimum` 和 `excludedByLongCap` 分别列出因起挂额和长期额度被排除的组合。全部被排除时检查约束。另看 `monthWithoutExtremePct`，它不参与原排名。
- `quote`、`replay` 的结果，以及 `compare`、`rank` 的 JSON 均送往标准输出。错误写往标准错误，退出状态非零。`node scripts/funding.cjs --help` 列出入口。

## 匹配个人约束

```sh
node scripts/funding.cjs compare --capital 100000 --fixed-days 30
node scripts/funding.cjs compare --fixed-days 7 --float-days 7
node scripts/funding.cjs replay --weights 70,25,5 --regular-apr 14 --high-apr 219
node scripts/funding.cjs replay --plan-file examples/custom.json --capital 500000 --daily
node scripts/funding.cjs replay --plan frr --capital 1000
```

默认模拟本金为 500,000 个计价单位。`--weights` 依次是浮动、普通固定和高价固定百分数，总和必须为 100。`--regular-apr` 和 `--high-apr` 用毛年化百分数。0.5% 日息对应 `182.5`。固定报价须位于数据的 `levels` 中，缺少时用 `market.cjs --extra-apr` 重新生成数据。程序不会近似替换报价。

任意档数用 [本地配置示例](../examples/custom.json)。示例只分配 95%，其余 5% 留作现金。对每档指定唯一的 `name`、`kind`、`days` 和 `weightPct`。`weightPct` 以总本金为分母，合计可低于 100%。权重为零时删去该档。

| 项目 | 规则 |
|---|---|
| `kind: "frr"` | 零偏移浮动，2 到 30 天，省略 `aprPct` |
| `kind: "fixed"` | 普通固定，2 到 120 天，指定毛年化百分数 `aprPct` |
| `high: true` | 标记接受 `--high-hours` 的固定档，默认关闭 |
| `renew: false` | 该档归还本金留作现金。未成交部分继续排队。默认续挂 |
| `weightPct` | 每档初始本金至少 150，USDT 以 1 美元近似。多个浮动档按配置先后分配，固定档按报价从低到高分配 |

`--plan`、`--weights`、`--plan-file` 三选一。自定义文件的利率与借期由文件确定。若小额用户无法运行所有模板，用 `replay` 单独测试可行档位或 `rank` 自动排除未达最低金额的组合。超过 30 天的档位必须为固定利率且在贷净年化严格高于 10%。这条是研究约束，交易所允许的产品范围更广。

## 做压力测试

```sh
node scripts/funding.cjs compare --drop-extremes
node scripts/funding.cjs compare --share-pct 1
node scripts/funding.cjs compare --hours 24
node scripts/funding.cjs replay --plan enhanced --high-hours 1
node scripts/funding.cjs replay --plan enhanced --carry
node scripts/funding.cjs replay --plan enhanced --days 23 --skip-days 7
node scripts/funding.cjs replay --weights 80,10,10 --float-share-pct 0.5 --fixed-share-pct 2
```

| 参数 | 默认值和含义 |
|---|---|
| `--days` 与 `--skip-days` | 取末尾若干个北京时间自然日。默认取最后 7 天，数据不足 7 天时使用全部。先从末尾跳过指定天数，默认不跳过 |
| `--carry` | 从数据首日开始运行，仅统计指定观察区间。默认在区间起点全额现金启动 |
| `--share-pct` | 每笔符合条件成交量的最大模拟份额，填 `2` 表示 2%。两类报价可以分别覆盖。输入 0 会关闭该类获配 |
| `--hours` 与 `--high-hours` | 模拟借用时长，默认 72 小时，按各档期限封顶。后一项只覆盖标记为高价的档，允许 1 至 2,880 小时 |
| `--fee-pct` | 按利息收取的统一费用百分数，默认 15。设为 18 只改变费用，没有模拟隐藏单的排队差异 |
| `--lag-seconds` | 默认 1 秒。用于延后起息与预计归还时刻，不重建网络延迟导致的丢单 |
| `--same-term` | 只接受标签期限恰好等于报价期限的候选，默认允许标签更短 |
| `--narrow` | 浮动识别半径由 0.05 收窄为 0.005 个年化百分点，排除的记录不移给固定档 |
| `--drop-extremes` | 删除原市场毛年化达到 100% 的成交，保留 FRR 时序 |

## 刷新数据

先确定最近一个已结束的北京时间自然日。把下方 `--through` 后的示例日期换为目标末日，含该日。输出文件必须是新路径，父目录要存在。公开请求无密钥，30 天通常需要多次分页。若历史 FRR 已超出接口范围，请使用本地档案，或直接在仓库附带样本上回放。

```sh
node scripts/market.cjs --symbol fUST --days 30 --through 2026-12-26 --out sample.local.json.gz
node scripts/funding.cjs rank --data sample.local.json.gz --json
node scripts/market.cjs --symbol fUSD --days 7 --through 2026-12-26 --extra-apr 12.34,18.5 --out usd.local.json.gz
node scripts/funding.cjs compare --data usd.local.json.gz
```

`market.cjs` 支持 1 到 30 天。用于 `--source` 的本地输入为 UTF-8 JSON 或 gzip 压缩 JSON，对象包含 `symbol`、`trades`、`bars` 和 `frr`。三组数组格式如下。

| 输入 | 每行字段 | 官方来源 |
|---|---|---|
| `trades` | `[ID, MTS毫秒, 有符号数量, 日利率小数, 期限天数]`，按全部方向提供 | [公开逐笔](https://docs.bitfinex.com/reference/rest-public-trades) |
| `bars` | `[MTS毫秒, 开, 收, 高, 低, 总量]`。全期限 1 小时线，查询键 `trade:1h:fUST:a120:p2:p120` | [Candles](https://docs.bitfinex.com/reference/rest-public-candles) |
| `frr` | 每行对象含 `timestamp` 秒及 `rate` 毛年化百分数。含起点之前最近一条，逐小时覆盖至末日结束 | [V1 Lends](https://docs.bitfinex.com/v1/reference/rest-public-lends) |

```sh
node scripts/market.cjs --symbol fUST --days 30 --through 2026-12-26 --source raw.json.gz --out derived.local.json.gz
node scripts/funding.cjs replay --data derived.local.json.gz --plan frr
```

`--source` 是原始档案，`--data` 是编译后的回测输入。不要混用。下载程序校验时间边界、成交编号去重、逐小时绝对量与小时线、FRR 连续性。发现缺失会终止，不能把缺失时段当零成交或自行补未来利率。

## 验证安装

```sh
node --test tests/funding.test.cjs
node scripts/verify.cjs
```

第一条验证利率、现金守恒、提前还款、期限、重复成交与分页边界。第二条核对文件完整性，按历史参数重跑主要配比、报价、滚动窗口和压力情景。旧年度与信号实验保留原始结果表，验证脚本对其检查文件内容摘要，没有重新运行早期模型。
