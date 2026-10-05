# gen-explain-prompt

`scripts/resolvers/preamble/gen-explain-prompt.ts`

## Purpose

生成 “Answer detail preference (one-time)” 一节，一级、二级前言都有：第一次使用时问一次，回答要保持详细还是改成简短。

## Flow

```text
EXPLAIN_PROMPTED=no 且 EXPLAIN_LEVEL_SET=false 且 SESSION_KIND=interactive
 ─▶ 用提问，问题和选项文字用用户当前的语言；选项键 A、B 和命令原样：
      A 保持详细（带 (recommended)）─▶ parax-config.ts set explain_level default
      B 改成简短 ─▶ parax-config.ts set explain_level terse
 ─▶ 执行所选命令，然后一定执行 touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted"
 ─▶ 告诉用户以后可以用这两条命令随时改
EXPLAIN_PROMPTED=no 但 EXPLAIN_LEVEL_SET=true（用户已经用命令设过）─▶ 不问，只写标记
EXPLAIN_PROMPTED=yes 或会话不是 interactive ─▶ 跳过
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没问过、没设过、交互会话 | 问一次，执行所选命令，写标记，告诉用户怎么改 | `genExplainPrompt`（`:14`） | `test/gen-explain-prompt.test.ts`：两个选项的命令和推荐标记；`test/preamble-assembly.test.ts`：同时看是否问过和是否设过 |
| 没问过但已经设过 | 不问，只写标记 | 同上 | `test/gen-explain-prompt.test.ts`：已设过时只写标记 |
| 问过或不是交互会话 | 跳过 | 同上 | `test/gen-explain-prompt.test.ts`：跳过条件 |
| 标记文件位置 | 状态根目录 | 同上 | `test/gen-explain-prompt.test.ts`：标记跟随状态根目录 |

## Dependencies

启动脚本打印的 `EXPLAIN_PROMPTED`、`EXPLAIN_LEVEL_SET`、`SESSION_KIND`；`bin/parax-config.ts set explain_level`。

## Tests

`test/gen-explain-prompt.test.ts`。
