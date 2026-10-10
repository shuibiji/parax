# gen-preamble

`scripts/resolvers/gen-preamble.ts`

## Purpose

把公共前言的各段按固定顺序拼起来，供 `{{PREAMBLE}}` 使用（`scripts/resolvers/index.ts` 的 `resolvePreamble`，等级只能是 1 或 2，否则报错）。21 个 Skill 带前言：learn、upgrade 用一级，其余 19 个用二级（等级表见 `scripts/gen-skill-docs.ts` 的 `SKILL_PREAMBLE_TIERS`）。plan-case-review 和 case-review 都登记为二级；前者替换旧公开入口，后者不因名称含 review 就写 Plan 页脚或主审报告。

## Flow

```text
一级前言（tier1，:40），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 模型补充规则 ─▶ 语气（按等级）─▶ AI 只是待验证的提议 ─▶ 自然表达
  ─▶ 工具选择 ─▶ 完成状态 ─▶ 先查证据 ─▶ 首次使用提示 ─▶ 升级提醒 ─▶ 回答详略

二级前言（tier2，:77）：
  一级前言的全部内容，但不放模型补充规则
  ─▶ 提问格式 ─▶ 模型补充规则 ─▶ 路由提议 ─▶ 做完整 ─▶ 重大歧义先问 ─▶ 写作风格
  ─▶ 中断恢复（只对 9 个长流程 Skill）─▶ 长会话健康 ─▶ 提问偏好

genPreamble（:113）：等级是 2 用二级，否则用一级；空段丢掉；整体用
<!-- PREAMBLE (tier N) --> 和 <!-- /PREAMBLE --> 包起来
```

模型补充规则在二级前言里放在提问格式之后，让提问格式先成为默认规则，模型补充规则只做补充。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级 | 只拼一级各段，包上等级标记 | `tier1`、`genPreamble` | `test/preamble-assembly.test.ts`：等级标记写实际等级；一级保留必需各段 |
| 二级 | 一级各段加二级各段，模型补充规则只出现一次且在提问格式之后 | `tier2` | `test/preamble-assembly.test.ts`：二级只有一段模型补充规则，位置在提问格式之后 |
| 没有指定模型 | 不放模型补充规则 | `genModelOverlay` 返回空 | `test/preamble-assembly.test.ts`：没有模型就不放补充规则 |
| 某段返回空（如不在长流程名单里的中断恢复） | 丢掉，不留空行 | `.filter(Boolean)` | `test/preamble-assembly.test.ts`：两个等级都过滤空段 |
| 等级不是 1 或 2 | 报错 | `resolvePreamble`（`scripts/resolvers/index.ts`） | `test/preamble-assembly.test.ts`：非法等级报错 |
| 计划模式规则的位置 | 紧跟启动脚本，在各种首次提示之前 | `tier1` 的顺序 | `test/preamble-assembly.test.ts`：计划模式规则在启动脚本之后、提示之前 |

## Dependencies

`scripts/resolvers/preamble/` 下的 21 个文件。

## Tests

`test/preamble-assembly.test.ts`。
