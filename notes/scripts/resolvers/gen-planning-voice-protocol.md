# gen-planning-voice-protocol

## Purpose

`scripts/resolvers/gen-planning-voice-protocol.ts`：生成规划复核的输入边界、次序与结果解释。

导出三种 phase（plan-review、plan-eng-review、plan-case-review）、四种 source、只读文件系统边界、preflight 和 pass。Case 在实际用例准备和反证之后、完整行为主审之前使用原有双路流程；共同材料中的完整用例来自同一实际保存文件，Plan 内容来自最新严格修订。盲审不带主会话分析，带上下文的一路只补当时已经取得的准备观察、真实决定和待核问题，不伪造尚未形成的主审结论；不添加材料字段、复核轮次或结果字段。standalone plan-review 在 Claude 宿主上先尝试 Codex，仅不可用或失败时换一个全新 Claude，配置关闭或 Codex 宿主不执行；两种尝试使用同一份最新严格 Plan 修订和本轮适用的 Plan Direction，不带主审结论或另一份外审输出；standalone plan-eng-review 在 Claude 宿主上先尝试 Codex，仅不可用或失败时换全新 Claude，配置关闭或 Codex 宿主不执行；其余 Claude 宿主流程先盲审，再由 Codex 消费已有上下文；Case 只使用上述准备上下文，其余 Codex 宿主流程明确降为单宿主。工程外审使用当前严格修订的完整 Plan、准确路径和仓库边界，不带主审结论或 Plan Direction。

## Flow

```text
preflight → standalone Plan Review → Codex 宿主：空；Claude：关闭则整段跳过，否则 probe.exitCode 判断
          → standalone 工程评审 → Codex 宿主：空；Claude：关闭则整段跳过，否则 probe.exitCode 判断
          → 其他 Codex → 明示 unavailable
          → 其他 Claude → 配置关闭 → 不探测；否则 probe.exitCode 判断
pass → standalone Plan Review → Codex 宿主：空；Claude：同一输入先 Codex，不可用或失败才全新 Claude 一次
     → standalone 工程评审 → Codex 宿主：空；Claude：同一输入先 Codex，不可用或失败才 Claude
     → 其他 Codex → 单宿主复核、零共识
     → 其他 Claude → 完整共同基础（Case 使用最新 Plan 修订和同一实际 CASE）→ 盲审返回 → 上下文复核 → 两路尝试结束 → 综合
Case 上下文 → 仅当时已有准备观察、决定与待核问题 → 真实意见进入之后的完整主审
独立需求／工程结果 → 一份有效：codex-only 或 subagent-only，零共识；都不可用：说明并继续，不写外部记录
其他结果 → 双路有效：综合；单路：零共识
皆不可用 → Case：明确没有外部意见，继续之后的完整主审，不声称主审已完成
         → 其他流程：保留该流程已经取得的主审结果，不虚构证据
结束 → 清理提示文件；失败只报告，不抹掉证据
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review 预检 | 关闭或 Codex 宿主跳过，不换 Claude | Claude 宿主启用时 probe 一次并读取 exitCode | 两宿主、开关和字段断言 |
| 工程评审预检 | 关闭或 Codex 宿主跳过，不换 Claude | Claude 宿主启用时 probe 一次并读取 exitCode | 两宿主、开关和字段断言 |
| 工程评审执行 | 同一输入最多取得一份外部结果 | Codex 成功不再派 Claude；不可用、超时、失败或空输出才派新 Claude 一次 | 生成指令分支；独立模型调用证据另行验证 |
| Claude 其他预检 | 一次并复用 | disabled 不 probe；否则读 exitCode | 开关和字段断言 |
| Plan Review 执行 | 同一封闭输入最多取得一份外部结果 | 保留 30KB UTF-8 边界；先用现有 Codex 适配器调用一次，成功不再派 Claude；仅不可用、超时、失败或空输出时，用同一提示派全新 Claude 一次；每次最多五分钟，等待真实结果，不自动重试 | Codex 成功、不可用、失败、超时、空结果及 Claude 失败分支；输入、截断、顺序和等待 |
| 其他 Claude 执行 | 基础相同、上下文不同；Case 使用实际用例及准备上下文，不虚构主审已完成 | 盲审返回前不写 contextual 文件；Case 完整主审位于该复核之后 | 三阶段输出断言及 Case 时机、真实输入边界 |
| 其他 Codex 执行 | 单宿主、不假造外部声部 | 明确 unavailable 和零计数 | 三阶段输出断言 |
| 结果降级与清理 | Codex 只接受 ok 且非空，Claude 只接受完整非空结果；双路流程缺一路无共识，独立单份外审共识始终为零 | 解析实际结果、保留证据再清理；失败只报告，不抹掉证据 | 四种 source 和规则 |
| Case 两路皆不可用 | 说明没有外部意见，仍进入之后的完整主审 | 保留当时真实准备材料，不把未执行的主审说成已完成 | 时机、降级与后续主审三者一致 |

## Dependencies

BuildContext；已有配置、Codex 适配器和宿主 Claude 调用；本模块仅生成规则，不探测、不调用模型。

## Tests

test/gen-planning-voice-protocol.test.ts；现有适配器测试验证调用边界，本生成器免费测试不替代真实模型执行。
