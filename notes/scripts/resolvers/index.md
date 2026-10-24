# index

## Purpose

`scripts/resolvers/index.ts`：登记模板里的占位名和对应的生成函数，并规定构建上下文，也就是构建时交给生成函数的信息。

RESOLVERS 记录占位名和生成函数的对应关系；每一项把上下文或占位参数交给对应的生成器，具体 Skill 的业务规则由各生成器及其合同定义。BuildContext 包含 skillName、tier、runtimeRootVar、binDir、简洁模式（`default` 或 `terse`，由[构建入口](../gen-skill-docs.md)的 `--explain-level` 决定），可选 model、hostName；hostName 未提供时按 Claude 处理。分段沿用所属 Skill 的同一上下文。宿主屏蔽、未知占位和多轮解析由[构建入口](../gen-skill-docs.md)负责，注册表只处理交到它手上的注册名。

## Flow

```text
主构建器按构建入口合同先处理宿主屏蔽和未知占位 → 把注册名交给 RESOLVERS → 转交对应生成器
PREAMBLE → tier 必须整数1或2 → 连同简洁模式交给 genPreamble；否则抛错
有参数的占位 → 把 arg 原样交给对应生成器，由生成器按自身规则校验
宿主相关占位 → 转交 hostName，未提供时按 Claude
SECTION 可返回含占位的文本 → 交回主构建器按构建入口合同的多轮规则继续解析；生成器报错时构建失败
分段模板 → 主构建器沿用所属 Skill 的上下文（含简洁模式）渲染
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 前言等级 | 只允许整数 1/2，并把简洁模式交给前言生成器 | resolvePreamble 校验后调用 genPreamble | null/小数/越界/NaN 反例；terse 与 default 的生成结果按前言合同区分 |
| 传递上下文 | 原样转交 | Skill/宿主/模型/路径/简洁模式交生成器 | 用相同输入，比较经注册表调用和直接调用生成器的结果 |
| 未提供宿主 | 按 Claude 处理 | hostName 没传时按 claude 处理 | 直接调用时不传宿主得到 Claude 内容 |
| 占位参数 | 按原值转交；生成器报错时构建失败 | mode、fragment、phase、section 等 | 有效与非法参数 |
| 返回含占位的文本 | 交回主构建器继续替换 | 主构建器按[构建入口](../gen-skill-docs.md)的多轮规则 | 构建器测试 |
| 分段渲染 | 沿用所属 Skill 的上下文，含简洁模式 | 主构建器渲染分段时传入主 Skill 的上下文 | [构建入口](../gen-skill-docs.md)的分段分支 |
| 宿主屏蔽、未知占位 | 由主构建器在调用注册表之前处理 | [构建入口](../gen-skill-docs.md)的占位替换规则 | 构建器测试 |

## Dependencies

依赖本目录和 `preamble/` 下的生成函数；模板的解析和组装只在 `scripts/gen-skill-docs.ts` 里做。

## Tests

`test/gen-resolvers-index.test.ts`、`test/gen-skill-docs.test.ts`。
