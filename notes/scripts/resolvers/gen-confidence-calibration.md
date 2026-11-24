# gen-confidence-calibration

`scripts/resolvers/gen-confidence-calibration.ts`

## Purpose

`{{CONFIDENCE_CALIBRATION}}`，由 plan-eng-review、plan-review、review、ship 使用：每个评审发现都要带 1-10 的置信度，并按置信度决定怎么展示。

## Flow

```text
消费方按置信度展示发现：
  9-10 引用的代码或计划原文直接证实了问题 ─▶ 正常展示
  7-8 与已知问题的特征吻合，判断较有把握 ─▶ 正常展示
  5-6 中等，可能误报 ─▶ 带提醒展示
  3-4 低 ─▶ 不进主报告，只放附录
  1-2 猜测 ─▶ 只有严重程度会到 P0 才报
发现进报告前：引用触发它的原文（代码评审：文件:行号 + 代码；计划评审：plan.md 小节 + 原句）；判断涉及多处时分别引用，竞态要引出两处操作
  引用不出 ─▶ 未核实，置信度强制为 4（只进附录）；不能编一个 7 以上的置信度绕过
框架生成的符号（Django Meta、Rails has_many、SQLAlchemy relationship、TypeORM 装饰器、Sequelize、Prisma）─▶ 引用实际生成该符号的定义，不要求类定义里直接出现这个名称
四类常见误报要引用决定它成不成立的定义：字段不存在 ─▶ 模型定义或生成它的来源；dict.get 可能为 None ─▶ 字典的初始化；save 丢字段 ─▶ ORM 签名或模型定义；update_fields 漏字段 ─▶ 字段集合
用户确认一个置信度低于 7 的发现确实是问题 ─▶ 收尾时交给现有经验步骤，由它判断是否值得记录
格式：[严重程度] (confidence: N/10) <来源:行> — 描述；有引文时附在发现下面
附录条目没有引文时，保留已知的文件、小节或行号，省略未知部分；位置全未知时省略来源位置
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五档置信度 | 分别正常、正常、带提醒、附录、只报 P0 | `genConfidenceCalibration`（`:11`） | `test/gen-confidence-calibration.test.ts`：五档的展示规则 |
| 发现进报告前 | 代码引原行，计划引原句；涉及多处就逐处引用，竞态须引用两处操作。缺引文时固定为 4，只进附录 | 同上 | `test/gen-confidence-calibration.test.ts`：报告前的引用要求和缺引文时的去向 |
| 框架生成的符号 | 引用生成它的构造 | 同上 | `test/gen-confidence-calibration.test.ts`：框架符号的引用方式 |
| 常见误报 | 引用模型或框架定义、字典初始化、ORM 签名或模型定义、更新的字段集合，判断对应的问题是否成立 | 同上 | `test/gen-confidence-calibration.test.ts`：四类发现对应的证据 |
| 低置信发现被确认 | 收尾时交给现有经验步骤，按可复用性决定是否记录 | 同上 | `test/gen-confidence-calibration.test.ts`：已确认的经验交给收尾步骤 |
| 输出格式 | 有引文时随发现附上，代码和计划各给一个例子；无引文的附录条目只填已知的来源位置 | 同上 | `test/gen-confidence-calibration.test.ts`：发现格式、示例引文和附录位置 |

## Dependencies

校准经验由消费方通过现有的 `CAPTURE_LEARNINGS` 按 [Capture Learnings](gen-capture-learnings.md#flow) 记录；本生成器只输出规则正文。

## Tests

`test/gen-confidence-calibration.test.ts` 检查评分、引用、经验触发和两种报告示例；`test/review-noise-floor.test.ts` 的校准用例检查档位覆盖、引用要求、四处成品内容，以及 review 和 ship 在 Claude 成品中的接线顺序。
