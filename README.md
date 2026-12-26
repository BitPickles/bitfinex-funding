# Bitfinex 放贷研究 Skill

一个可以离线运行的 Agent Skill。用它解释 FRR、计算净利息，把不同资金分配与 Bitfinex 原生自动续挂放在同一组假设下比较。

[交给 Agent 的说明](SKILL.md) · [利息怎么算](references/interest.md) · [读懂回测](references/study.md) · [运行手册](references/runbook.md) · [研究档案](references/research.md) · [English quick start](#english-quick-start)

**样本结论**　2026 年 12 月 20 日至 26 日，北京时间。50 万 USDT 的 80/10/10 组合模拟净息约 1,107.85 USDT，比全仓浮动 FRR 多 362.52。其中 355.53 来自同一轮极端成交。剔除这类成交后，一周只多约 6.99。把观察期拉到 30 天并同样剔除极端成交，组合落后于全浮动。

以上为公开市场情景回放。没有账户连接、私有 API、真实订单或收益保证。它研究公开保证金融资的出借侧，不覆盖场外协议、永续合约资金费或杠杆借入。

## 交给 Agent

可以直接给具备仓库读取和本地执行能力的 Agent 这段请求。

> 读取 https://github.com/BitPickles/bitfinex-funding 中的 SKILL.md 以及它引用的文件。用仓库附带的历史样本，按我的币种、本金和最长期限重新比较浮动 FRR、固定 14% 和三档报价。告诉我扣费后实际模拟净息、利用率、长期可能占用多少资金，以及剔除极端成交后谁更好。区分假设与公开事实。只做模拟。

如果 Agent 只能读网页，可以让它直接查 [主要结果表](data/results/comparison.csv)。如果要重算，请下载完整仓库，保留目录结构。

### 安装到 Codex

在支持 [Agent Skills](https://agentskills.io/specification) 的工具里，安装目录名用 `bitfinex-funding`。[Codex 用户级目录](https://developers.openai.com/codex/skills/) 的安装命令如下。若已有同名 Skill，先检查现有版本，避免重复安装。

```sh
git clone https://github.com/BitPickles/bitfinex-funding.git "$HOME/.agents/skills/bitfinex-funding"
```

然后在对话中输入 `$bitfinex-funding`，附上你的问题。只做研究时无需提供交易所密钥。

## 本地重跑

使用 Node.js 22 或更新版本。无需 npm 依赖。已安装 Skill 的用户直接进入上面的目录。也可以单独克隆到工作目录。

```sh
git clone https://github.com/BitPickles/bitfinex-funding.git
cd bitfinex-funding
node scripts/funding.cjs quote --amount 50000 --daily-pct 0.0389 --hours 24
node scripts/funding.cjs compare
node scripts/funding.cjs rank --capital 500000 --json
node scripts/funding.cjs compare --capital 100000 --fixed-days 30
node scripts/funding.cjs rank --capital 100000 --fixed-days 30
node scripts/funding.cjs rank --max-long-pct 20
node scripts/verify.cjs
node --test tests/funding.test.cjs
```

第一笔示例的毛息为 19.45 USDT，按 15% 标准费用扣 2.9175，净息 16.5325。普通固定报价成交后锁息，浮动 FRR 在借出后仍会变化。自动续挂决定资金归还之后是否再报价。[平台利率规则](https://support.bitfinex.com/hc/en-us/articles/60566554934553-Understanding-Funding-Terms) · [计息和收费](https://www.bitfinex.com/margin-lending/)

## 50 万 USDT 样本

| 方案 | 七天净息 USDT | 七天折算净年化 | 三十天净年化 | 三十天去极端 |
|---|---:|---:|---:|---:|
| 全浮动 FRR | 745.33 | 7.77% | 5.32% | 5.32% |
| 全固定年化 14% | 404.57 | 4.22% | 2.33% | 2.21% |
| 80/15/5 | 969.18 | 10.11% | 6.15% | 4.94% |
| 60/30/10 | 1,084.74 | 11.31% | 6.74% | 4.33% |
| **80/10/10** | **1,107.85** | **11.55%** | **7.20%** | **4.78%** |
| 60/25/15 | 1,238.80 | 12.92% | 7.83% | 4.21% |
| 全固定日息 0.70% | 2,529.41 | 26.38% | 7.21% | 0% |

三档按 30 天浮动 FRR、120 天固定日息 0.0389%、120 天固定日息 0.50% 的顺序表示。示例中最多 10 万能进入超过 30 天的贷款。借方可提前还，出借人无法主动召回。若所有档位最多只能 30 天，80/10/10 的同周模拟净年化降至 7.23%，低于全浮动。

每笔合格成交最多模拟获得 2%，假定借款维持 72 小时，按整笔本金折算，未复投。去极端指删除市场毛年化达到 100% 的成交，保留原 FRR 时序。样本内用 43 组配比筛选，5 组通过。本金改为 10 万，原筛选规则没有通过项。详见 [选择过程与反例](references/study.md)。

### 换一套参数

```sh
node scripts/funding.cjs replay --weights 80,10,10 --capital 500000 --share-pct 1 --high-hours 24
node scripts/funding.cjs replay --plan-file examples/custom.json --daily
node scripts/funding.cjs compare --days 30 --drop-extremes
```

如需刷新行情，按 [采集步骤](references/runbook.md) 指定市场和最后一个完整北京时间自然日。`fUST` 对应 USDT，`fUSD` 对应美元。公开成交没有披露真实队列、归还时刻或对手方身份。数据不能证明存在平台补贴。

## 查看原始研究结果

[数据目录](data/catalog.json) 收录 178 张模拟与研究结果表，按文件名、原表名、行数和 SHA-256 检索。建议从以下入口开始。

| 你关心的问题 | 对应资料 |
|---|---|
| 比全仓 FRR 多赚多少 | [七天与三十天](data/results/comparison.csv) · [按日净息](data/results/daily.csv) · [计息明细](data/results/accruals.csv) |
| 换本金、换报价或换日期会怎样 | [43 组配比](data/term-study/weights.csv) · [固定报价](data/term-study/quotes.csv) · [滚动七天](data/results/rolling.csv) |
| 最初怎么测试 USD 和 USDT | [年度 2,808 个情景](data/annual/scenarios.csv) · [每周目标](data/annual/targets.csv) |
| 大额借款集中在什么时间 | [两年时段研究](data/clock/two_years.csv) · [利率与 FRR 的距离](data/category/distance.csv) |
| 如何实现和核算 | [成交假设与账本](references/model.md) · [自定义参数](examples/custom.json) |

`verify.cjs` 核对归档完整性，重跑 3,128 个核心历史情景。早期年度、时钟与动态策略实验提供原结果和研究方法，不由当前静态模拟器重建。

## English quick start

Give your agent [SKILL.md](SKILL.md) and the complete repository. The tool models Bitfinex margin lending in USD and USDT. Use Node.js 22+ with no package installation. Run `node scripts/funding.cjs compare --json` for the dated USDT sample, `node scripts/funding.cjs rank --capital 500000 --json` for the constrained grid, and `node scripts/verify.cjs` for regression checks. For another market or time period, see [the runbook](references/runbook.md).

All earnings are simulations. A 2% fill share and 72-hour holding time are assumptions. The public feed cannot tell you who borrowed, how long a particular loan lasted, or where your order would have been in the queue. A null winner means no mix passed. The repository includes no exchange account integration or live trading capability.

## 许可与数据

[MIT](LICENSE) 适用于本项目原创代码、文档和作者享有权利的研究成果。引用的第三方内容、商标与 Bitfinex 原始行情不在授权范围内。公开数据来源和字段见 [模型说明](references/model.md)。本项目与 Bitfinex 无官方隶属关系。
