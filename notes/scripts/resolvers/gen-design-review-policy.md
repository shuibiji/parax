# gen-design-review-policy

## Purpose

`scripts/resolvers/gen-design-review-policy.ts`：生成真实运行页面的设计审计规则。

无参数。运行页面必需，Plan 与原型不是前置要求，只读取用户实际选用的参考。Full、Quick、Deep、Diff-aware、Regression 的深度不会授权凭证、破坏操作或修改源码。

## Flow

```text
选择真实 URL／特性分支 diff 范围 → 明确模式 → 读取选定参考
创建本次报告 → Regression 先读旧 baseline → 浏览器四宽度和真实交互
受阻 → 同一会话 handoff → 用户确认 → resume 成功才继续
发现 → 即时写唯一 ID 与实际截图 → 阶段正文／baseline 分数与文件
修复授权 → 干净目标、逐项证据和修复；report-only → 不改源码
最终实际复查 → 已生成目标与实际 after 的两图核验 → 真实结果写回原 finding
  → final 分数 → finalize → read → 报告准确路径和结果
无目标 → 不强制核验；核验不可用／调用失败 → 记录未核验原因，不编造 pass/fail
坏元数据／报告／截图或仍受阻 → 停在实际错误，不换日期或伪造证据
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五种模式 | 覆盖范围不同，安全边界相同 | Full 5–8、Quick 首页加两页、Deep 10–15、Diff-aware、Regression | 五分支和权限 |
| 参考 | Plan、approval、finalized 各按其真实含义 | 严格读；原型源码不等于批准图 | 读取命令 |
| 登录受阻 | 不复制凭证或导出存储 | handoff、等待确认、resume；仍受阻继续等 | 认证边界 |
| 报告写入 | 先建报告，发现边查边写 | report-create/finding/section；实际截图且不覆盖引用 | 命令顺序和截图规则 |
| 评分与回归 | 保留 baseline 再写 final | baseline-read/write、report-scores | 时序断言 |
| 目标核验 | 已生成目标与真实 after 成对输入；无目标不强制 | `parax-design.ts verify --mockup --screenshot`；结果进入原 finding 的 Fix Result | 无 Plan 独立调用、通过/失败及实际差异，不使用 Board 或 QA 绑定记录 |
| 核验失败 | 区分真实不符合与未完成调用 | 正常返回的 pass false 是不符合；不可用/调用失败/无效数据记未核验原因 | 不以命令完成冒充通过，不造比较结果 |
| 授权修复与结束 | report-only 不写源码；不凭编辑宣称修好 | 最终审计、finalize/read；只更新已有 TODO | 边界与终态 |

<a id="target-verification"></a>

## Target Verification

两图核验使用 `bun ${PARAX_ROOT}/bin/parax-design.ts verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"`。输入只有准确目标图与真实截图，不要求 Plan、CASE、QA owner 或 run 记录；现有 `compare` 仍只负责 Board 展示，不承担核验。

接口复用既有 Codex 图片比较执行逻辑和真实认证边界，读取两张实际图片，比较布局、字体、颜色、间距和元素，忽略抗锯齿等渲染微差；不换 provider，不在本工具复制凭证。原有 QA 的调用、绑定、产物和判定规则保持不变，独立核验不建立 QA 记录、快照、指纹或额外报告。

正常结果沿上游 `design/src/diff.ts:11–15,94–104` 返回 `pass`、`matchScore`、`diff`；`diff` 保留 `differences`、`summary`、`matchScore`，差异项为 `area`、`description`、`severity`。使用实际模型结果，分数为 0–100，严重度沿既有 high/medium/low；仅当分数至少 70 且没有 high 差异时 pass 为 true，否则为 false。TS 校验既有分析结构并计算同一条件，不由主模型另报一个通过结论。未取得有效分析时走错误出口，不填假分数、空差异或伪造的 pass。

调用发生在最终页面复查时，输入必须属于同一问题和对应页面状态。消费者把准确两图路径、实际通过/失败与具体差异写入已有 finding 的 Fix Result；没有目标时不强制调用，实际不可用、调用失败或无效返回时写明未核验原因。结果不新增 finding 状态、报告节点或第二份 JSON 产物，也不代替浏览器复测、最终评分和用户授权。

## Dependencies

gen-browser-capability-probe.ts；parax-design.ts audit/verify；既有 Codex 图片比较执行逻辑；parax-browser.ts；共享设计系统 writer。

## Tests

test/gen-design-review-policy.test.ts，以及设计 CLI 与两图比较的定向测试。覆盖准确两图输入、无 Plan/CASE/QA 独立调用、70 分边界、高严重度差异、正常不符合与调用失败的区分、结果进入原 finding；保留既有 QA 行为验证。真实浏览器、图片生成和模型比较不在免费文本断言内，实际付费场景另行批准。
