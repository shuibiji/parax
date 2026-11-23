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
 ─▶ 前言已给出本题有效选项 A 或 B ─▶ 不再提问，直接按该选项处理
 ─▶ 尚无有效选项 ─▶ 用当前宿主可用的提问工具问一次；需要回退时，看这次选用的宿主工具是否可用、调用结果如何、问题是否可能已经展示，沿用本级前言的处理。问题和选项文字用用户当前的语言；选项键 A、B 和命令原样：
      A 沿用当前构建提供的默认详略（带 (recommended)）─▶ 保持 explain_level 未设置
      B 要求简短回答 ─▶ parax-config.ts set explain_level terse
 ─▶ 问题还在等回答，或可能已经展示 ─▶ 保持等待，不执行设置命令，也不写标记
 ─▶ 用户回答了 A 或 B，或前言按本题已有的有效偏好给出了选项，本次就按该选项回答：
      ├─ 选 A，或选 B 且保存成功 ─▶ 尝试写标记：touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted"
      │         ─▶ 告诉用户以后可用 set explain_level default 或 set explain_level terse 改设详略
      └─ 选 B 但保存失败 ─▶ 报告实际错误，说明设置没有保存；不写标记，不重试保存。本次仍按简短风格继续独立工作，下次按启动时读到的状态判断
上述任一处写标记失败 ─▶ 报告实际错误，说明标记未写入。首次选 A 时仍沿用默认详略；已有设置或 B 已保存时说明设置仍有效。不重试，继续工作
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 交互会话，`EXPLAIN_PROMPTED=no` 且 `EXPLAIN_LEVEL_SET=false` | 前言已按[本题已有偏好](gen-question-tuning.md#flow)给出有效选项时直接采用，否则问一次。取得选项后按对应详略回答。A 不写配置，直接尝试写标记；B 保存成功后尝试写标记。两种情况都告诉用户以后怎么改 | `genExplainPrompt` | `test/gen-explain-prompt.test.ts`：已有有效选项时不再问、A 保留默认值和推荐标记、B 保存简短设置；`test/preamble-assembly.test.ts`：同时看标记状态和显式设置状态 |
| 交互会话，`EXPLAIN_PROMPTED=no` 且 `EXPLAIN_LEVEL_SET=true` | 不问，只尝试补写标记 | 同上 | `test/gen-explain-prompt.test.ts`：已设过时跳过提问，尝试补标记 |
| EXPLAIN_LEVEL_SET 未取得 | 跳过本次问题，不写标记，继续独立工作 | 消费[启动脚本的偏好结果](gen-preamble-bash.md#flow) | `test/gen-explain-prompt.test.ts`：未取得设置状态时跳过 |
| `EXPLAIN_PROMPTED=yes` | 跳过 | 同上 | `test/gen-explain-prompt.test.ts`：跳过条件 |
| 不是交互会话 | 跳过整节，不写标记 | 同上 | `test/gen-explain-prompt.test.ts`：非交互会话先跳过 |
| B 的设置命令失败 | 报告实际错误，说明没保存；不写标记，不重试。本次仍按简短风格继续独立工作，下次按启动状态判断 | 同上 | `test/gen-explain-prompt.test.ts`：保存失败后的当次选择与下次判断 |
| 问题还在等回答或可能已展示 | 保持等待，不执行设置也不写标记 | 同上，对本次宿主工具按[一级前言](gen-plan-mode.md#flow)或[二级提问格式](gen-ask-user-format.md#flow)处理 | `test/gen-explain-prompt.test.ts`：没有选择前不写配置 |
| 补写标记、首次选 A 或 B 保存成功后写标记 | 标记写到状态目录；写入失败时报告实际错误，说明标记未写入。首次选 A 时仍沿用默认详略，其余两种情况保留已有设置。不重试，继续工作 | 同上 | `test/gen-explain-prompt.test.ts`：标记路径和写入失败指引 |

## Dependencies

[启动脚本](gen-preamble-bash.md#flow)打印的 `EXPLAIN_PROMPTED`、`EXPLAIN_LEVEL_SET`、`SESSION_KIND`；`bin/parax-config.ts set explain_level`。

## Tests

`test/gen-explain-prompt.test.ts`。
