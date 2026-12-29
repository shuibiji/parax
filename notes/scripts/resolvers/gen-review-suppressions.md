# gen-review-suppressions

`scripts/resolvers/gen-review-suppressions.ts`

## Purpose

`{{REVIEW_SUPPRESSIONS}}`，由 review 和 ship 使用：哪些情况不算评审发现、不要报告。implement 不用它，因为它产出代码，不产出评审发现。

## Flow

```text
不报告：
  无害且有助于阅读的冗余
  “加注释说明为什么选这个阈值或常量”
  断言已经验证了目标行为，仅以“还能更严格”为由提出的修改
  只为和旁边写法一致、行为不变的改动
  输入受限、所有可达路径上都不会出现的边界情况
  “这个测试同时覆盖了多个拦截条件或提前返回条件”
  按实际评测结果调整的阈值（如问题数上限、分数下限），不因调整本身报告
  不会影响结果的操作（永远不会出现的值的过滤、永远不会触发的拦截条件）
  差异里已经处理掉的问题（先读完整个差异）
  带 `parax-shortcut(<决定 id>)` 的简化：复用本轮评审已取得的当前项目 `read-active` 完整结果；Context Recovery 只列最近五条。没有完整结果时，运行 `bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active`
    使用返回的 JSON 数组；即使读取成功，stderr 有诊断也要报告。按准确 ID 找到有效决定，核对 `scope=repo`、`source=user`，且理由涵盖眼前缺口、约定上限和补全条件，才免报这项缺口；简化检查沿用同一规则
    查不到有效 ID 时指出标记没有对应决定；范围、来源或取舍不符时说明差异；本次改动或需求表明已到约定的补全条件时，照常评审缺口
    读取失败时报告错误，说明标记尚未核实，根据独立证据评审缺口，继续其余检查
每一条都带条件（无害、已覆盖、不会出现）；具体情况不满足条件时（冗余掩盖了真错误、边界情况其实可达），照常报告，并说明这一处为什么不同
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 属于十类之一且满足条件 | 不报告 | `genReviewSuppressions` | `test/gen-review-suppressions.test.ts`：核对十类条目和简化标记的匹配条件 |
| 未查到有效决定，范围、来源或取舍不符，或补全条件已到 | 按实际依据评审缺口；区分无对应决定、决定不匹配和已到补全时机 | 结合本轮完整的 `read-active` 结果和本次改动或需求判断；缺完整结果时执行读取命令 | `test/gen-review-suppressions.test.ts`：核对完整结果的选取、标记不匹配和补全条件已到时的处理 |
| 有效数组伴随诊断 | 报告诊断，保留可用决定，按对应记录判断 | `parax-decision.ts read-active` | `test/gen-review-suppressions.test.ts`：核对生成文字要求读取成功时仍报告诊断，并使用返回的数组 |
| 读取失败 | 报告真实错误，标记尚未核实；根据独立证据评审缺口，继续其余检查 | 检查 `parax-decision.ts read-active` 的退出状态 | `test/gen-review-suppressions.test.ts`：读取失败规则 |
| 不满足条件 | 照常报告并说明不同 | `genReviewSuppressions` | `test/review-noise-floor.test.ts`：核对五条限定语是否属于对应条目，并检查条件不成立时照常报告的提示 |

## Dependencies

简化标记的写入条件见 [Question Format](preamble/gen-ask-user-format.md#flow)。恢复时展示的五条决定见 [Decision Queries](preamble/gen-context-recovery.md#decision-queries)；完整的有效决定由 [`bin/parax-decision.ts`](../../../bin/parax-decision.ts) 的 `read-active` 返回。

## Tests

`test/gen-review-suppressions.test.ts` 核对十类条目的标题、简化标记的匹配条件、诊断及读取失败的处理。从生成文本提取命令交给 Bash 执行，用临时脚本记录参数和标准输入：Claude 用普通和含空格的安装路径，Codex 和 AGY 都测含空格的 `PARAX_ROOT`，也测未设置时的默认路径，分别为 `$HOME/.parax/runtimes/codex` 和 `$HOME/.parax/runtimes/agy`。

`test/review-noise-floor.test.ts` 核对条目的限定条件；在 Claude 入仓产物及 Codex、AGY 构建结果中，核对 review 和 ship 的完整规则及其与后续步骤的顺序，并检查 implement 不含这段规则。

本工具没有专门的付费 E2E 用例。
