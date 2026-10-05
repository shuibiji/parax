# gen-sections

## Purpose

`scripts/resolvers/gen-sections.ts`：按宿主生成分段指针、正文和索引。

genSection(ctx,id) 读取清单里的准确分段。Claude 返回全路径的 STOP/Read 指针，其他宿主内联 .tmpl 交主构建器继续替换占位。genSectionIndex 只给 Claude 展示自然语言触发条件和文件表，其他宿主为空。清单不承担自动决定业务的职责。

## Flow

```text
SECTION → 无 id → 拒绝 → 读取 manifest → JSON／skill／sections／字段／重复／机器条件校验
        → 找不到 id → 拒绝
        → Claude → 指针；其他 → 完整模板去末尾空白
SECTION_INDEX → 非 Claude → 空
              → Claude → 可选指定 Skill 或当前 Skill → 同样校验 → 自然语言索引
缺少清单或模板 → 构建失败
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 清单非法 | 拒绝而非猜测 | 检查 JSON 对象、匹配 skill、数组、四个非空字段、重复 id/file、禁止 applies_when/required_for | 真实隔离清单反例 |
| 缺 id 或找不到 | 抛错 | findSection | 独立反例 |
| Claude 分段 | 不内联正文 | runtimeRootVar/skills/skill/sections/file 指针 | 准确路径、STOP、禁凭记忆 |
| 其他宿主分段 | 内联原模板 | 读取 .tmpl，trimEnd | 正文和无指针 |
| 索引 | Claude 展示，其他为空 | 可选 skillArg 覆盖当前 Skill | 当前/指定/空索引 |

## Dependencies

现有 skills/<skill>/sections/manifest.json 和 .md.tmpl；主构建器负责递归解析。

## Tests

test/sections-resolver.test.ts 已独立覆盖生产函数，不再另建重复文件。
