# gen-design-review-policy

## Purpose

`scripts/resolvers/gen-design-review-policy.ts`：生成真实运行页面的设计审计规则。

占位不带参数；生成时从构建上下文取宿主名，只转交给 [Browser Capability Probe](gen-browser-capability-probe.md)，由它给出对应宿主的浏览器能力探测。运行页面必需，Plan 与原型不是前置要求，只读取用户实际选用的参考。审查模式只决定检查范围，不代表获得使用凭证、执行破坏性操作或修改源码的授权。逐页响应式检查使用 375×812、768×1024、1280×720 三个视口各截整页；问题和修复前后的截图按对应状态取证。

## Flow

```text
选择真实 URL；特性分支没给 URL 时按分支改动定范围（Diff-aware）→ 明确模式 → 读取选定参考
创建本次报告 → 逐页在三个视口截取整页并做真实交互
受阻 → 同一会话 handoff → 用户确认 → resume 成功才继续
每确认一个问题 → 分配本报告内唯一编号，连同实际截图立即写入 → 阶段正文和本轮修复前评分
Regression，或其他模式发现同一 URL 已有历史基准结果 → 本轮审查完成后读取并核对选定的历史基准结果（baseline，同一 URL）→ 比较各类等级变化、新增和已解决的问题
写本轮基准结果（baseline）
获准修复（修复用的工作区没有未提交改动）→ 逐项证据和修复 → 最终实际复查
  → 已生成目标与修复后实际页面截图 的两图核验 → 真实结果写回原 finding → final 分数
report-only → 不改源码，不做修复后复查；未修问题按实际原因记为 deferred，没有实际评估就不写 final 分数
→ finalize：主报告、Summary 和指向主报告的项目索引 → read 核对 → 报告主报告和索引的准确路径及结果
无目标 → 不强制核验；核验不可用／调用失败 → 记录未核验原因，不编造 pass/fail
坏元数据／报告／截图或仍受阻 → 停在实际错误，不换日期或伪造证据
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五种模式 | 覆盖范围不同，安全边界相同 | Full：5–8 页，全部维度、响应式截图和关键流程；Quick：首页加两个关键页，只做第一印象、设计系统提取和缩减清单；Deep：10–15 页，覆盖范围内每个交互流程；Diff-aware：特性分支没给 URL 时，按分支改动对应的页面和共享设计影响定范围；Regression：做完本轮完整审查后，与选定的历史基准结果（baseline）比较；其他模式发现同一 URL 已有历史基准结果时，同样在审查完成后比较 | 五分支和权限 |
| 响应式截图 | 逐页在三个视口截取整页；问题和修复前后按对应状态取证 | 375×812、768×1024、1280×720 | 视口、整页范围和截图路径 |
| 参考 | Plan、approval、finalized 各按其真实含义 | 严格读；原型源码不等于批准图 | 读取命令 |
| 登录受阻 | 不复制凭证或导出存储 | handoff、等待确认、resume；仍受阻继续等 | 认证边界 |
| 报告写入 | 先建报告，发现边查边写 | report-create/finding/section；实际截图且不覆盖引用 | 命令顺序和截图规则 |
| 评分与回归 | Regression，或发现同一 URL 已有历史基准结果时，在本轮审查完成后读取并比较选定的历史基准结果（baseline）；各模式随后写本轮基准结果（baseline）；修复并实际复查后写 final | baseline-read/write、report-scores | 时序断言 |
| 目标核验 | 已生成目标与修复后实际页面截图 成对输入；无目标不强制 | `parax-design.ts verify --mockup --screenshot`；结果进入原 finding 的 Fix Result | 无 Plan 独立调用、通过/失败及实际差异 |
| 核验失败 | 区分真实不符合与未完成调用 | 正常返回的 pass false 是不符合；不可用/调用失败/无效数据记未核验原因 | 不以命令完成冒充通过，不造比较结果 |
| 获准修复 | 不凭编辑宣称修好 | 最终实际复查、两图核验、final 分数 | 修复后才复查和评分 |
| report-only | 不写源码，不做修复后复查，未评估的 final 不编造 | 完成审查、本轮 baseline 和正式报告 | 不授权修复和复测 |
| 结束 | 主报告和项目索引用同一份结果 | finalize 写主报告、Summary 和项目索引，再 read 核对；只在已有的 TODOS.md 里新增延期问题或标注已修复 | 报告与索引一致 |

<a id="target-verification"></a>

## Target Verification

两图核验使用 `bun "${PARAX_ROOT}/bin/parax-design.ts" verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"`。输入只有准确目标图与真实截图。

接口复用 Codex 图片比较执行逻辑和真实认证边界，读取两张实际图片，比较布局、字体、颜色、间距和元素，忽略抗锯齿等渲染微差；使用 Codex 比较执行器，调用时使用缓存搜索（`web_search="cached"`），不在本工具复制凭证。

成功时返回 `pass`、`matchScore`、`diff`；`diff` 保留 `differences`、`summary`、`matchScore`，差异项为 `area`、`description`、`severity`。使用实际模型结果，分数为 0–100，严重程度为 high、medium、low；仅当分数至少 70 且没有 high 差异时 pass 为 true，否则为 false。TS 校验分析结构并计算同一条件，不由主模型另报一个通过结论。未取得有效分析时走错误出口，不填假分数、空差异或伪造的 pass。

调用发生在最终页面复查时，输入必须属于同一问题和对应页面状态。调用这一步的流程把准确两图路径、实际通过/失败与具体差异写入已有 finding 的 Fix Result；没有目标时不强制调用，实际不可用、调用失败或无效返回时写明未核验原因。结果不代替浏览器复测、最终评分和用户授权。

## Dependencies

gen-browser-capability-probe.ts；parax-design.ts audit/verify；Codex 图片比较执行逻辑；parax-browser.ts；共享设计系统 writer。

## Tests

test/gen-design-review-policy.test.ts，以及设计 CLI 与两图比较的定向测试。覆盖准确两图输入、无 Plan/CASE/QA 独立调用、70 分边界、高严重度差异、正常不符合与调用失败的区分、结果进入原 finding；QA 行为由 QA 的验证覆盖。真实浏览器、图片生成和模型比较不在免费文本断言内，实际付费场景另行批准。
