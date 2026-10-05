# gen-planning-voice-protocol

## Purpose

`scripts/resolvers/gen-planning-voice-protocol.ts`：生成规划复核的输入边界、次序与结果解释。

导出三种 phase、四种 source、只读文件系统边界、preflight 和 pass。standalone plan-review 使用统一 runner，同一证据先 Claude 后可用的 Codex，Codex 宿主不启动自身；其他 Claude 宿主流程先盲审，再带主审上下文的 Codex；其他 Codex 宿主流程明确降为单宿主。

## Flow

```text
preflight → standalone Plan Review → runner 管可用性
          → 其他 Codex → 明示 unavailable
          → 其他 Claude → 配置关闭 → 不探测；否则 probe.exitCode 判断
pass → standalone Plan Review → 同证据 runner → 等终态 → 解释两路结果
     → 其他 Codex → 单宿主复核、零共识
     → 其他 Claude → 完整共同基础 → 盲审返回 → 上下文复核 → 两路尝试结束 → 综合
结果 → 双路有效：综合；单路：零共识；皆不可用：保留主审，不虚构证据
结束 → 清理提示文件；失败只报告，不抹掉证据
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review 预检 | 不重复探测 | runner 管宿主、开关、可用性 | 两宿主断言 |
| Claude 其他预检 | 一次并复用 | disabled 不 probe；否则读 exitCode | 开关和字段断言 |
| Plan Review 执行 | 证据封闭且相同 | 30KB UTF-8 边界；Claude 后 Codex；宿主专用等待方式 | runner 命令、顺序、截断、等待 |
| 其他 Claude 执行 | 基础相同、上下文不同 | 盲审返回前不写 contextual 文件 | 三阶段输出断言 |
| 其他 Codex 执行 | 单宿主、不假造外部声部 | 明确 unavailable 和零计数 | 三阶段输出断言 |
| 结果降级与清理 | 只接受 ok 且非空；缺一路无共识 | 解析 JSON、保留证据再清理 | 四种 source 和规则 |

## Dependencies

BuildContext；已有配置、Codex 适配器、Plan Review runner；本模块仅生成规则，不探测、不调用模型。

## Tests

test/gen-planning-voice-protocol.test.ts；runner 的自身测试验证进程边界，本生成器免费测试不替代真实模型执行。
