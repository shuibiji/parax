# gen-explain-prompt

`scripts/resolvers/preamble/gen-explain-prompt.ts`

## Purpose

生成 “Answer detail preference (one-time)” 一节，一级、二级前言都有：第一次使用时问一次，回答要保持详细还是改成简短。

## Flow

```text
SESSION_KIND 不是 interactive ─▶ 跳过整节，不写标记
EXPLAIN_PROMPTED=yes ─▶ 跳过
EXPLAIN_LEVEL_SET 未取得 ─▶ 按启动脚本的偏好失败规则跳过本次问题，不写标记，继续独立工作
EXPLAIN_PROMPTED=no 但 EXPLAIN_LEVEL_SET=true（用户已经用命令设过）─▶ 不问，只补写标记
EXPLAIN_PROMPTED=no 且 EXPLAIN_LEVEL_SET=false
 ─▶ 用提问工具问用户，问题和选项文字用用户当前的语言；选项键 A、B 和命令原样：
      A 保持详细（带 (recommended)）─▶ parax-config.ts set explain_level default
      B 改成简短 ─▶ parax-config.ts set explain_level terse
 ─▶ 问题还在等回答，或可能已经展示 ─▶ 保持等待，不执行设置命令，也不写标记
 ─▶ 得到选择后执行所选命令
      ├─ 成功 ─▶ touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted"
      │         ─▶ 告诉用户以后可以用这两条命令随时改
      └─ 失败 ─▶ 报告实际错误，说明设置没有保存；不写标记，以后按实际读到的状态再判断
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没问过、没设过、交互会话 | 问一次，执行所选命令；成功后写标记并告诉用户怎么改 | `genExplainPrompt`（`:14`） | `test/gen-explain-prompt.test.ts`：两个选项的命令和推荐标记；`test/preamble-assembly.test.ts`：同时看是否问过和是否设过 |
| 交互会话里没问过但已经设过 | 不问，只补写标记 | 同上 | `test/gen-explain-prompt.test.ts`：已设过时只写标记 |
| EXPLAIN_LEVEL_SET 未取得 | 跳过本次问题，不写标记，继续独立工作 | 消费[启动脚本的偏好结果](gen-preamble-bash.md#flow) | `test/gen-explain-prompt.test.ts`：未取得设置状态时跳过 |
| 问过 | 跳过 | 同上 | `test/gen-explain-prompt.test.ts`：跳过条件 |
| 不是交互会话 | 跳过整节，不写标记 | 同上 | `test/gen-explain-prompt.test.ts`：非交互会话先跳过 |
| 设置命令失败 | 报告错误，说明没保存，不写标记 | 同上 | `test/gen-explain-prompt.test.ts`：失败时不写标记 |
| 问题还在等回答或可能已展示 | 保持等待，不执行设置也不写标记 | 同上，提问失败的处理见[计划模式](gen-plan-mode.md)和[提问格式](gen-ask-user-format.md) | `test/gen-explain-prompt.test.ts`：没有选择前不写配置 |
| 标记文件位置 | 状态目录 | 同上 | `test/gen-explain-prompt.test.ts`：标记跟随状态目录 |

## Dependencies

[启动脚本](gen-preamble-bash.md#flow)打印的 `EXPLAIN_PROMPTED`、`EXPLAIN_LEVEL_SET`、`SESSION_KIND`；`bin/parax-config.ts set explain_level`。

## Tests

`test/gen-explain-prompt.test.ts`。
