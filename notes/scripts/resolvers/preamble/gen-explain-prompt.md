# gen-explain-prompt

`scripts/resolvers/preamble/gen-explain-prompt.ts`

## Purpose

生成 “Answer detail preference (one-time)” 一节，一级、二级前言都有：首次询问用户是沿用[当前构建提供的默认详略](../gen-preamble.md#purpose)，还是要求简短回答。

## Flow

```text
SESSION_KIND 不是 interactive ─▶ 跳过整节，不写标记
EXPLAIN_PROMPTED=yes ─▶ 跳过
EXPLAIN_LEVEL_SET 未取得 ─▶ 按启动脚本的偏好失败规则跳过本次问题，不写标记，继续独立工作
EXPLAIN_PROMPTED=no 但 EXPLAIN_LEVEL_SET=true（用户已经用命令设过）─▶ 不问，只尝试补写标记
EXPLAIN_PROMPTED=no 且 EXPLAIN_LEVEL_SET=false
 ─▶ 用当前宿主可用的提问工具问一次；需要回退时，看这次选用的宿主工具是否可用、调用结果如何、问题是否可能已经展示，沿用本级前言的处理。问题和选项文字用用户当前的语言；选项键 A、B 和命令原样：
      A 沿用当前构建提供的默认详略（带 (recommended)）─▶ parax-config.ts set explain_level default
      B 要求简短回答 ─▶ parax-config.ts set explain_level terse
 ─▶ 问题还在等回答，或可能已经展示 ─▶ 保持等待，不执行设置命令，也不写标记
 ─▶ 用户回答了 A 或 B，或前言按本题已有的有效偏好给出了选项，本次就按该选项回答，无论设置能否保存。执行对应命令：
      ├─ 成功 ─▶ 尝试写标记：touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted"
      │         ─▶ 告诉用户以后可以用这两条命令随时改
      └─ 失败 ─▶ 报告实际错误，说明设置没有保存；不写标记，不重试保存。本次按已确定的详略继续独立工作，下次按启动时读到的状态判断
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没问过、没设过、交互会话 | 采用用户的回答或前言按[本题已有偏好](gen-question-tuning.md#flow)给出的有效选项，按对应详略回答并执行设置命令；保存成功后尝试写标记，再告诉用户怎么改 | `genExplainPrompt` | `test/gen-explain-prompt.test.ts`：两个选项的命令和推荐标记；`test/preamble-assembly.test.ts`：同时看是否问过和是否设过 |
| 交互会话里没问过但已经设过 | 不问，只尝试补写标记 | 同上 | `test/gen-explain-prompt.test.ts`：已设过时跳过提问，尝试补标记 |
| EXPLAIN_LEVEL_SET 未取得 | 跳过本次问题，不写标记，继续独立工作 | 消费[启动脚本的偏好结果](gen-preamble-bash.md#flow) | `test/gen-explain-prompt.test.ts`：未取得设置状态时跳过 |
| 问过 | 跳过 | 同上 | `test/gen-explain-prompt.test.ts`：跳过条件 |
| 不是交互会话 | 跳过整节，不写标记 | 同上 | `test/gen-explain-prompt.test.ts`：非交互会话先跳过 |
| 设置命令失败 | 报告实际错误，说明没保存；不写标记，不重试。本次仍按已确定的详略继续独立工作，下次按启动状态判断 | 同上 | `test/gen-explain-prompt.test.ts`：保存失败后的当次选择与下次判断 |
| 问题还在等回答或可能已展示 | 保持等待，不执行设置也不写标记 | 同上，对本次宿主工具按[一级前言](gen-plan-mode.md#flow)或[二级提问格式](gen-ask-user-format.md#flow)处理 | `test/gen-explain-prompt.test.ts`：没有选择前不写配置 |
| 标记文件位置 | 状态目录 | 同上 | `test/gen-explain-prompt.test.ts`：标记跟随状态目录 |

## Dependencies

[启动脚本](gen-preamble-bash.md#flow)打印的 `EXPLAIN_PROMPTED`、`EXPLAIN_LEVEL_SET`、`SESSION_KIND`；`bin/parax-config.ts set explain_level`。

## Tests

`test/gen-explain-prompt.test.ts`。
