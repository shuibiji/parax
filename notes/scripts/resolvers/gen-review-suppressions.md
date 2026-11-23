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
  带 `parax-shortcut(<决定 id>)` 的简化：沿用当前项目仍适用的有效决定快照；没有现成结果时，用 `bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active` 读取
    成功时使用返回的数组，stderr 有诊断就如实报告。准确 ID 对应用户仍有效的决定，理由确实涵盖眼前缺口、能力上限和补全条件，才免报这项缺口；简化检查也按这条规则处理
    查不到有效 ID 时指出标记没有对应决定；决定说的是另一项取舍时说明不匹配；本次改动或需求表明已到约定的补全条件时，照常评审缺口
    命令失败或输出不是有效 JSON 数组时，报告错误，说明标记尚未核实，根据独立证据评审缺口，继续其余检查
每一条都带条件（无害、已覆盖、不会出现）；具体情况不满足条件时（冗余掩盖了真错误、边界情况其实可达），照常报告，并说明这一处为什么不同
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 属于十类之一且满足条件 | 不报告 | `genReviewSuppressions`（`:14`） | `test/gen-review-suppressions.test.ts`：核对十类排除项的标题 |
| 未查到有效决定、取舍不符或补全条件已到 | 按实际依据评审缺口；区分无对应决定、决定不匹配和已到补全时机 | 评审者结合当前项目仍适用的决定快照和本次改动或需求判断；没有可用快照时才调用 `parax-decision.ts read-active` | `test/gen-review-suppressions.test.ts`：核对无有效 ID、取舍不符、补全条件已到时照常评审缺口的提示 |
| 有效数组伴随诊断 | 报告诊断，保留可用决定，按对应记录判断 | `parax-decision.ts read-active` | 生成规则检查成功时的诊断处理 |
| 读取失败或输出不是数组 | 报告真实错误，标记尚未核实；根据独立证据评审缺口，继续其余检查 | 检查 `parax-decision.ts read-active` 的退出状态；命令成功时检查 stdout 是否为有效 JSON 数组 | `test/gen-review-suppressions.test.ts`：读取失败规则 |
| 不满足条件 | 照常报告并说明不同 | `genReviewSuppressions`（`:14`） | `test/review-noise-floor.test.ts`：核对四条限定语是否属于对应条目，并检查条件不成立时照常报告的提示 |

## Dependencies

`parax-shortcut(<决定 id>)` 的生成规则按 [Question Format](preamble/gen-ask-user-format.md#flow)；本工具使用 `bin/parax-decision.ts read-active` 返回的有效决定核实标记，决定写入与有效快照回读接口按 [Capture Decisions](gen-capture-decisions.md#flow)。

## Tests

`test/gen-review-suppressions.test.ts` 验证十类条目的标题、标记对应的决定以及读取失败时的说明；从实际生成文本提取读取命令，在临时参数记录器中执行，核对普通和含空格安装路径的参数与输入。

文字断言和模拟命令只证明生成规则与参数传递，不证明模型遵从、真实决定后端或完整 Skill 执行。
