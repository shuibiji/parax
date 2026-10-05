# index

## Purpose

`scripts/resolvers/index.ts`：登记模板占位与动态构建上下文。

RESOLVERS 是已存在占位的注册表；每个入口只把上下文或占位参数交给对应工具。BuildContext 包含 skillName、tier、runtimeRootVar、binDir，可选 model、hostName。注册表不承担具体 Skill 的业务流程。

## Flow

```text
模板发现占位 → 主构建器确认自有注册名 → RESOLVERS 转交对应函数
PREAMBLE → tier 必须整数1或2 → genPreamble；否则抛错
有参数占位 → 转交 arg，由对应工具校验
宿主相关占位 → 转交 hostName，既有默认 Claude
SECTION 可返回嵌套占位 → 主构建器继续解析；失败不吞掉
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 前言层级 | 只允许整数 1/2 | resolvePreamble 校验后调用 genPreamble | null/小数/越界/NaN 反例 |
| 透传上下文 | 不自作业务改写 | Skill/宿主/模型/路径交生成器 | 入口对直接函数输出 |
| 占位参数 | 按原值转交，不吞错 | mode、fragment、phase、section 等 | 有效与非法参数 |
| 嵌套占位 | 注册表不递归 | 主构建器最多六轮并拒绝残留 | 构建器测试 |
| 未知占位 | 注册表不提供兼容分支 | 主构建器 own-property 检查 | 构建器非法名反例 |

## Dependencies

本目录与 preamble 现有函数；scripts/gen-skill-docs.ts 是唯一模板解析装配层。

## Tests

test/gen-resolvers-index.test.ts；test/gen-skill-docs.test.ts；覆盖登记检查生产导出和对应测试。注册表本身无需付费模型。
