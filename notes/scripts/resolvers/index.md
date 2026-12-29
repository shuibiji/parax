# index

## Purpose

`scripts/resolvers/index.ts` 的 `RESOLVERS` 将占位名对应到生成函数。每个回调接收 `BuildContext` 和一个可选的字符串参数 `arg`，按该项的签名调用生成器，返回替换文本。

[构建入口](../gen-skill-docs.md#purpose)提供当前 `skillName`、`tier`、`runtimeRootVar`、`binDir`，以及可选的 `model`、`hostName`。`binDir` 是带末尾斜杠的命令目录前缀，正式渲染传入 `${PARAX_ROOT}/bin/`。构建选项和分段如何取得所属 Skill 的上下文归构建入口。

## Flow

```text
三家宿主均直接调用已登记的占位，传入 ctx 及可选 arg
 ├─ REVIEW_HOST → 当前宿主，外审目标由运行时适配器选择
 ├─ REVIEW_ADVERSARIAL_STEP、OUTSIDE_VOICE → 按当前宿主生成复核步骤
 ├─ PREAMBLE → 等级为 1 或 2，依次传 tier、runtimeRootVar、binDir、skillName、可选的 model 和 hostName；其他等级抛错
 ├─ SHIP_COMPLETION_AUDIT → 逐行引用只读题面；SHIP_COMPLETION_GATE → 父流程成功分支的门禁和待办
 └─ 其他占位 → 按登记项取所需输入：无参、上下文或字段、占位参数，或由注册名指定固定值
注册回调返回 → 字符串原样交回构建入口，可以为空，也可以含待解析的占位
生成器抛错 → 原错误交回调用方
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 前言 | 只在调用 `PREAMBLE` 时检查等级 | 1 或 2 调用 [genPreamble](gen-preamble.md#flow)，其余等级报出值及 Skill 名；真实 `ctx.skillName` 紧跟命令目录，随后转交模型和宿主 | 合法与非法等级；比较指定模型和宿主时的输出 |
| 上下文与宿主 | 只传该项需要的值 | `BROWSE_CAPABILITY_GATE` 以 `browse` 和当前宿主调用[浏览器检查生成器](gen-browser-capability-probe.md#flow)，省略宿主时传 `claude`；`DESIGN_HTML_POLICY`、`DESIGN_REVIEW_POLICY` 和 `DESIGN_REVIEW_LITE` 使用传入的宿主，省略时传 `claude`；`REVIEW_PARALLEL_CHECKLISTS`、`ANTI_SHORTCUT` 和 `EXIT_PLAN_MODE_GATE` 依次传 `ctx.skillName`、`ctx.hostName`；`BENEFITS_FROM` 和 `PLAN_REVIEW_REQUIREMENT_CLARIFICATION` 传 `ctx.hostName`；`DESIGN_HTML_POLICY` 在宿主后传 `stage`；`QA_METHODOLOGY` 在模式后传 `ctx.hostName`；`SECTION`、`SECTION_INDEX` 原样转交 `ctx` 和 `arg`，参数规则见[分段生成器](gen-sections.md#flow) | 比较注册调用与直接调用；核对三家宿主的分段结果 |
| 外审 | 三家均生成独立复核步骤，只在构建时确定宿主，[预检回执](../../codex-doc.md#preflight)决定外审目标 | `REVIEW_HOST`、`REVIEW_ADVERSARIAL_STEP`、`OUTSIDE_VOICE` | `test/host-suppression.test.ts` 核对 Codex 保留 challenge，结构化步骤记 `gate: skipped` |
| Ship 完成度 | 子任务只读，父流程在派发或内联成功后处理门禁 | [审计与门禁](gen-review-completion-audit.md#flow) 分用 `SHIP_COMPLETION_AUDIT` 和 `SHIP_COMPLETION_GATE` | 核对题面逐行引用及门禁所在分支 |
| 参数与固定值 | 参数由使用它的生成器解释，无参项直接调用 | `PRIOR_LEARNINGS` 无参调用；`PLAN_SELECTION_POLICY` 只传 `arg`；Review、Ship 的完成度审计分别固定传 `review`、`ship` | 有效参数返回对应文本，非法值保留原错误；按注册名区分固定模式 |
| 返回或失败 | 成功时原样返回字符串，失败时传出原错误 | 空串是有效结果；带占位的文本交回[构建入口](../gen-skill-docs.md#flow)继续替换 | 核对空索引、内联分段的嵌套占位及生成器诊断 |

## Dependencies

各生成器负责自身业务。占位名识别和多轮替换见[构建入口的渲染流程](../gen-skill-docs.md#flow)。

## Tests

`test/gen-resolvers-index.test.ts` 检查三家宿主的直接分派、前言参数及 Codex 和 AGY 的空分段索引，`test/resolver-consumer-matrix.test.ts` 检查正式模板的登记和参数写法，`test/gen-skill-docs.test.ts` 检查渲染交接。
