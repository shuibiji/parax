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
发现进报告前：引用触发它的原文（代码评审：文件:行号 + 代码；计划评审：所选正式 Plan 引用 + 小节 + 原句）；判断涉及多处时分别引用，竞态要引出两处操作
  缺少引文 ─▶ 按未核实处理，固定为 4 分，只进附录；禁止编造 7 分及以上的评分绕过引用要求
框架生成的符号（Django Meta、Rails has_many、SQLAlchemy relationship、TypeORM 装饰器、Sequelize、Prisma）─▶ 引用实际生成该符号的定义，不要求类定义里直接出现这个名称
四类常见误报要引用决定它成不成立的定义：字段不存在 ─▶ 模型定义或生成它的来源；dict.get 可能为 None ─▶ 字典的初始化；save 丢字段 ─▶ ORM 签名或模型定义；update_fields 漏字段 ─▶ 字段集合
用户确认一个置信度低于 7 的发现确实是问题 ─▶ 收尾时交给现有经验步骤，由它判断是否值得记录
格式：`[SEVERITY] (confidence: N/10) <source:line> — description`；有引文时附在发现下面
附录条目没有引文时，保留已知的文件、小节或行号，省略未知部分；位置全未知时省略来源位置
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五档置信度 | 分别正常、正常、带提醒、附录、只报 P0 | `genConfidenceCalibration`（`:11`） | `test/gen-confidence-calibration.test.ts`：五档的展示规则 |
| 发现进报告前 | 代码引原行，计划引原句；涉及多处就逐处引用，竞态须引用两处操作。缺引文时固定为 4 分，只进附录；禁止编造 7 分及以上的评分 | 同上 | `test/gen-confidence-calibration.test.ts` 检查代码和计划的引用要求及缺引文时的去向；`test/review-noise-floor.test.ts` 检查禁止编造高分的要求 |
| 框架生成的符号 | 引用生成该符号的定义；即使 grep 没搜到名称，也要读源码核实 | 同上 | `test/gen-confidence-calibration.test.ts` 检查应引用的定义；`test/review-noise-floor.test.ts` 检查取证要求：读源码，避免把 grep 未命中当作符号缺失的证据 |
| 常见误报 | 引用模型或框架定义、字典初始化、ORM 签名或模型定义、更新的字段集合，判断对应的问题是否成立 | 同上 | `test/gen-confidence-calibration.test.ts`：四类发现对应的证据 |
| 低置信发现被确认 | 收尾时交给现有经验步骤，按可复用性决定是否记录 | 同上 | `test/gen-confidence-calibration.test.ts`：已确认的经验交给收尾步骤 |
| 输出格式 | 有引文时随发现附上，代码和计划各给一个例子；无引文的附录条目只填已知的来源位置 | 同上 | `test/gen-confidence-calibration.test.ts`：发现格式、示例引文和附录位置 |

## Dependencies

校准经验由消费方通过现有的 `CAPTURE_LEARNINGS` 按 [Capture Learnings](gen-capture-learnings.md#flow) 记录；本生成器只输出规则正文。

## Tests

`test/gen-confidence-calibration.test.ts` 检查五档评分和展示规则、代码和计划的引文、框架定义、四类误报的证据、收尾经验步骤及报告示例。`test/review-noise-floor.test.ts` 检查禁编高分和框架符号的取证要求，核对四处成品的完整校准正文，以及 review 和 ship 中抑制规则、校准正文和 Fix-First 的先后顺序。
