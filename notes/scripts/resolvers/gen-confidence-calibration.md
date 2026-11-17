# gen-confidence-calibration

`scripts/resolvers/gen-confidence-calibration.ts`

## Purpose

`{{CONFIDENCE_CALIBRATION}}`，由 plan-eng-review、plan-review、review、ship 使用：每个评审发现都要带 1-10 的置信度，并按置信度决定怎么展示。

## Flow

```text
置信度和展示：
  9-10 读过具体代码、证明了问题 ─▶ 正常展示
  7-8 与已知问题的特征吻合，判断较有把握 ─▶ 正常展示
  5-6 中等，可能误报 ─▶ 带提醒展示
  3-4 低 ─▶ 不进主报告，只放附录
  1-2 猜测 ─▶ 只有严重程度会到 P0 才报
发现进报告前：引用触发它的源码行（代码评审：文件:行号 + 原文；计划评审：plan.md 小节 + 原句）
  引用不出 ─▶ 未核实，置信度强制为 4（只进附录）；不能编一个 7 以上的置信度绕过
框架生成的符号（Django Meta、Rails has_many、SQLAlchemy relationship、TypeORM 装饰器、Sequelize、Prisma）─▶ 引用实际生成该符号的定义，不要求类定义里直接出现这个名称
四类常见误报要引用决定它成不成立的定义：字段不存在 ─▶ 模型定义或生成它的来源；dict.get 可能为 None ─▶ 字典的初始化；save 丢字段 ─▶ ORM 签名或模型定义；update_fields 漏字段 ─▶ 字段集合
用户确认一个置信度低于 7 的发现确实是问题 ─▶ 把修正后的判断依据记成经验，供以后评审使用
格式：[严重程度] (confidence: N/10) <来源:行> — 描述
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五档置信度 | 分别正常、正常、带提醒、附录、只报 P0 | `genConfidenceCalibration`（`:11`） | `test/gen-confidence-calibration.test.ts`：五档的展示规则 |
| 引用不出源码 | 置信度强制为 4 | 同上 | `test/gen-confidence-calibration.test.ts`：引用不出时降为 4 |
| 框架生成的符号 | 引用生成它的构造 | 同上 | `test/gen-confidence-calibration.test.ts`：框架符号的引用方式 |
| 低置信发现被确认 | 记经验 | 同上 | `test/gen-confidence-calibration.test.ts`：确认后记经验 |
| 输出格式 | 固定格式，两种例子 | 同上 | `test/gen-confidence-calibration.test.ts`：发现格式 |

## Dependencies

校准经验由消费方通过现有的 `CAPTURE_LEARNINGS` 按 [Capture Learnings](gen-capture-learnings.md#flow) 记录；本生成器只输出规则正文。

## Tests

`test/gen-confidence-calibration.test.ts`。
