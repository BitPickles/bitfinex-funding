# 一笔利息是怎么算出来的

规则核对日期为 2026 年 12 月 27 日，北京时间。适用范围是 Bitfinex 公开保证金融资的出借侧。涉及真实资金时，先核对账户资格、当时费率、页面单位和合同条款。[产品说明](https://www.bitfinex.com/margin-lending/) · [服务条款](https://www.bitfinex.com/legal/exchange/terms/)

## 先看利率在哪个时点确定

FRR 是 Flash Return Rate。Bitfinex 按活跃固定利率资金的金额加权形成参考利率，每小时更新。直接读取平台发布的序列，不能把最近一笔成交或个人账户收益当成 FRR。[官方术语](https://support.bitfinex.com/hc/en-us/articles/60566554934553-Understanding-Funding-Terms)

| 挂单方式 | 等待成交时 | 成交之后 | 本工具 |
|---|---|---|---|
| 普通固定利率 `LIMIT` | 自己定价 | 在归还前按成交固定利率计息 | 支持，模拟按自己的报价成交 |
| 浮动 FRR，零偏移 | 跟随 FRR | 每小时随 FRR 更新 | `frr` 的含义 |
| FRR Delta Variable | FRR 加日利率偏移 | 每小时继续调整 | 只模拟偏移为零 |
| FRR Delta Fixed | FRR 加日利率偏移 | 成交时锁定，以后不随 FRR 变 | 解释规则，不回放 |
| Auto-Renew 自动续挂 | 依预设重新向市场报价 | 利率由所选报价类型决定 | 回款回原档是模拟近似 |

假设日 FRR 挂单时为 0.030%，成交时为 0.040%，次小时降到 0.020%，偏移为每日加 0.001 个百分点。Variable 从成交时的 0.041% 降到 0.021%。Fixed 维持 0.041%。普通固定日息 0.0389% 从一开始就按该价等待。官方帮助页与 API 对浮动偏移方向的描述有差异。API 明示零偏移可用 `FRRDELTAVAR` 加 `rate=0`。有非零偏移需求时先核对相应界面和接口，不假定负浮动偏移可用。[FRR Delta](https://support.bitfinex.com/hc/en-us/articles/115003284729-What-is-the-Bitfinex-Funding-FRR-Delta) · [报价类型字段](https://docs.bitfinex.com/reference/rest-auth-submit-funding-offer)

## 一笔 5 万 USDT 固定单

假设全部借出，日息 0.0389%，满 24 小时。普通公开挂单的标准费用为利息的 15%。按秒累计，计算中保留精度，最后再舍入。[官方计息示例](https://support.bitfinex.com/hc/en-us/articles/360024039494-How-are-the-Funding-interest-earnings-and-fees-calculated-at-Bitfinex)

| 项目 | 计算 | 结果 |
|---|---|---:|
| 日利率小数 | 0.0389 ÷ 100 | 0.000389 |
| 挂单毛年化 | 0.0389% × 365 | 14.1985% |
| 毛利息 | 50,000 × 0.000389 × 86,400 ÷ 86,400 | 19.45 USDT |
| 平台费用 | 19.45 × 15% | 2.9175 USDT |
| 净利息 | 19.45 − 2.9175 | 16.5325 USDT |
| 在贷净年化 | 14.1985% × 85% | 12.068725% |

```sh
node scripts/funding.cjs quote --amount 50000 --daily-pct 0.0389 --hours 24
```

若 50 万本金只有这 5 万借满一天，余款整天闲置，按全本金折算约 1.21%。如果借款 6 小时就还，只算这 6 小时。借方在 1 小时内**手动归还**，适用至少 1 小时利息的规则。要演算这条规则，给 `quote` 加 `--manual-return`。观察期提前结束时只截取已过去的时段，不能用这条例外预支尚未发生的利息。[提前归还 FAQ](https://support.bitfinex.com/hc/en-us/articles/214441485-Provided-Funding-Lending-on-Bitfinex-Frequently-Asked-Questions-FAQ)

若浮动日息前 12 小时为 0.04%，后 12 小时为 0.02%，同一笔 5 万的毛息是 10 加 5，共 15，扣费净息 12.75 USDT。跨小时或部分归还时，按余额和利率都不变的区间逐段算。用最后一个小时的 FRR 套整段会错。

## 费用、期限与流动性

- **费用**。普通出借扣利息的 15%，隐藏报价通常为 18%。LEO 权益可能影响个人费率。官方 [费用表](https://www.bitfinex.com/fees/) 和 [自动续挂说明](https://support.bitfinex.com/hc/en-us/articles/214441465-What-is-the-Funding-Auto-renew-feature-at-Bitfinex) 未列出 Auto-Renew 另收一层管理费。回测对手动、自动续挂及机器人使用同一放贷费率，只扣一次。第三方软件费、税费、汇兑和损失另计。交易零手续费的宣传不能直接用于放贷。
- **自动续挂**。资金归还或有可用余额时，按币种、上限和参数再次挂出。成功挂出不代表成交。历史产品 [Lending Pro 已停止](https://www.bitfinex.com/post/bitfinex-to-wind-down-lending-pro/1054/)。本文基准指设置为 30 天、零偏移浮动 FRR 的 Auto-Renew 模拟。
- **起挂与撮合**。每笔新报价至少 [150 美元等值](https://support.bitfinex.com/hc/en-us/articles/213918949-What-is-the-minimum-offer-for-Funding)。分笔成交可以小于起挂金额。通常可选 2 至 120 天。出借期限至少覆盖借方要求的期限，还要满足利率和类型条件。普通固定与 FRR 之间不能任意互配。历史成交标签只说明已成交的期限。[资金撮合规则](https://support.bitfinex.com/hc/en-us/articles/214441185-What-is-Margin-Funding)
- **回款**。资金在贷期间出借人无法主动召回，借方可以提前归还。120 天代表可能占用的最长期限。按每次续挂重新计算最晚归还日。若有提款日，每次新报价都要核实到期日不超限，预留提现时间。到期不保证平台一定可即时提现。

## 怎样读年化

- 单段毛息 = 借出额 × 毛年化百分数 ÷ 100 × 计息秒数 ÷ 31,536,000。
- 单段净息 = 毛息 × (1 − 实际费率)。全期净息是各段之和。
- 利用率 = 各段“借出额 × 在贷秒数”之和 ÷ (全部本金 × 观察秒数)。
- 全本金净年化百分数 = 净息 ÷ 全部本金 × 365 ÷ 观察天数 × 100。利率变化时，使用金额与时间共同加权的在贷净年化乘以利用率也能核对。
- 收益差额用净息相减。年化差用百分点。相对增幅用净息差除以基准净息，基准为零时不计算。七天折算无法保证接下来一年能持续获得相同回报。

本研究把“净年化超过 10% 才允许超过 30 天”解释为单笔在贷利率约束。15% 费用下，固定毛年化须严格高于 10% ÷ 0.85，报价保留两位小数时至少 11.77%。18% 费用下至少 12.20%。浮动报价不能保证该下限。若用户要求 50 万本金七天净年化达到 10%，实际需要七天净息至少 958.90411 USDT。单笔过线无法满足整个组合的收益保证。
