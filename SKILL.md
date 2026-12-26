---
name: bitfinex-funding
description: "Explain Bitfinex margin lending, FRR Variable vs Fixed, fees and auto-renew. Simulate and compare USD or USDT offers, net APR, utilization, term risk and high-rate scenarios. 用于 Bitfinex 放贷、自动续挂、利息核算、拆单与回测。Research only."
license: MIT
---

# Bitfinex 放贷研究

用提问者的语言回答。先区分公开保证金融资、场外协议、杠杆借入和永续合约资金费。本 Skill 只回放公开保证金融资的出借侧。`fUST` 对应 USDT，`fUSD` 对应 USD。用户提到 OTC 时，先看产品页面或条款，别把公开资金簿当作双方的场外报价。

## 按问题选择资料

- 解释 FRR、固定与浮动、利息、费率、自动续挂、期限和提前还款时，读 [计息规则与官方出处](references/interest.md)。核对最新条款和用户实际费率。用用户的本金算一笔，注明日息或年化。
- 问“怎么配”“哪套最好”或想复现 50 万 USDT 案例时，读 [样本结果和筛选方法](references/study.md)。要找其他金额、年度 USD 对照、早期策略或时段规律，读 [研究档案](references/research.md)。
- 需要实际运行、换本金、设期限、改报价或刷新市场数据时，读 [命令与输入格式](references/runbook.md)。想复核撮合假设、扩展机器人或校准真实成交时，读 [模型和资金账本](references/model.md)。

## 先确定问题，再计算

1. 区分“借出期间至少 10%”与“全部本金至少 10%”。问清或明确标注币种、本金、资金最迟可取日、能接受的最长单笔期限和利息费。若只要复现案例，直接用样本参数。
2. 从本文件所在目录运行命令。Node.js 22 或更新版本即可。除 `market.cjs` 未指定本地输入时会读取公开数据，其他脚本均可离线。无需 API 密钥。不要读取私钥、连接账户、提交挂单、更改自动续挂或代管资金。
3. 先用同一市场、同一窗口、相同起始余额和成交假设比较全仓浮动 FRR、固定 14% 与候选方案。若期限不同，明示流动性代价。最长 30 天时用 `compare --fixed-days 30` 和 `rank --fixed-days 30`。超过 30 天的额度最多 20% 时给 `rank` 加 `--max-long-pct 20`。更短期限同时设置两类期限。小额资金达不到起挂下限时减少档数。
4. 同时报出剔除极端成交、获配减半、提前还款的结果。需要最新推荐时获取完整新样本，切勿将仓库的历史样本当作当前行情。若无法刷新，说明样本日期、缺失内容与限制。筛选无通过项时保留基准。
5. 列出净息、全部本金单利年化、利用率、相对基准增收、长期最大本金和主要风险。将观察事实、建模假设、模拟结果分开。公开逐笔缺少真实排队、合同类型与归还时间，不能识别对手身份、确认平台补贴或承诺收益。

## 常用入口

```sh
node scripts/funding.cjs quote --amount 50000 --daily-pct 0.0389 --hours 24
node scripts/funding.cjs compare --json
node scripts/funding.cjs replay --plan enhanced --drop-extremes
node scripts/funding.cjs replay --weights 80,10,10 --capital 500000 --share-pct 1 --high-hours 24
node scripts/funding.cjs rank --json
node scripts/verify.cjs
```

默认输入为北京时间 2026-11-27 至 2026-12-26 的已归档 USDT 模型数据。`compare` 与 `replay` 默认只计最后七天。`rank` 比较固定报价下最多 43 组配比。只读通过筛选的 `winner`，别把 `rows[0]` 当推荐。不能运行代码时，只引用 [原始比较表](data/results/comparison.csv) 中确有的场景，注明没有重跑。
