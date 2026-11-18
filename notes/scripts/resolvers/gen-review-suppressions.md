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
  带 `parax-shortcut(<决定 id>)` 标记、写明能力上限和补全条件的已接受捷径：用 `bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active` 核实该决定仍有效后，不作为完整性缺口，简化检查同样遵守；决定查不到或已失效时照常报告缺口，并指出这个标记没有对应决定
  读取命令失败时，报告真实错误并说明标记尚未核实；不按决定缺失或失效处理，也不按已核实的捷径免报缺口
每一条都带条件（无害、已覆盖、不会出现）；具体情况不满足条件时（冗余掩盖了真错误、边界情况其实可达），照常报告，并说明这一处为什么不同
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 属于十类之一且满足条件 | 不报告 | `genReviewSuppressions`（`:14`） | `test/gen-review-suppressions.test.ts`：十类不报告 |
| 捷径标记的决定查不到或已失效 | 照常报告缺口，并指出标记没有对应决定 | `parax-decision.ts read-active` | `test/gen-review-suppressions.test.ts`：核实不了的捷径照常报告 |
| 决定读取命令失败 | 报告真实错误并说明标记尚未核实；不认定决定缺失或失效，不按已核实的捷径免报缺口 | `parax-decision.ts read-active` 的退出码和错误 | `test/gen-review-suppressions.test.ts`：读取失败规则 |
| 不满足条件 | 照常报告并说明不同 | `genReviewSuppressions`（`:14`） | `test/gen-review-suppressions.test.ts`：条件不满足时照常报告 |

## Dependencies

`parax-shortcut(<决定 id>)` 的生成规则按 [Question Format](preamble/gen-ask-user-format.md#flow)；本工具使用 `bin/parax-decision.ts read-active` 返回的有效决定核实标记，决定写入与有效快照回读接口按 [Capture Decisions](gen-capture-decisions.md#flow)。

## Tests

`test/gen-review-suppressions.test.ts` 验证十类规则、决定核实及读取失败时的说明；从实际生成文本提取读取命令，在临时参数记录器中执行，核对普通和含空格安装路径的参数与输入。

文字断言和模拟命令只证明生成规则与参数传递，不证明模型遵从、真实决定后端或完整 Skill 执行。
