# gen-counter-evidence

## Purpose

`scripts/resolvers/gen-counter-evidence.ts`：按调用方生成反证检查规则。

输入为 BuildContext.skillName。plan-review 检查方案成熟度；plan-eng-review 分别检查内置能力、现行实践和已知问题；plan-case-review 检查场景遗漏；implement 检查 API 和版本；review 检查建议的修法。其他调用方返回空。反证在外部复核前进行。工程评审直接使用泛化词搜索公开资料，不另问搜索许可，不发送项目名或内部标识；已有编排流程的搜索许可决定仍有效。其他四个调用方搜索前先确认隐私范围。

## Flow

```text
识别 Skill → 不支持 → 空文本
           → 支持 → 文档项目 → 标注跳过
                   → 软件或混合项目 → 工程评审 → 泛化词公开搜索，不额外提问
                                    → 其他调用方 → 隐私拒绝 → 标注跳过
                                                 → 同意 → 搜索
搜索 → 有结果 → 来源和证据层级
     → 无结果 → 仅说明本次未找到
     → 不可用 → 标注降级，不阻断
plan-review／plan-eng-review → 同一争议的支持与反证合成一个用户问题
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 不支持的 Skill | 不输出 | 返回空字符串 | 直接调用 |
| 工程评审 | 三类检索，不新增搜索许可问题 | 用泛化词逐架构项查内置、当前实践、问题；遵守已有编排许可 | 三类规则、无隐私提问及编排许可边界断言 |
| 其他四个调用方 | 保留隐私提问和一次针对性检索 | 输出相应检查对象 | 逐调用方输出不变 |
| 文档、隐私拒绝、不可用、无结果 | 分别标注，不声称不存在先例 | 由消费者执行 | 文字分支断言 |
| 规划评审的争议 | 合并为一个问题 | 支持与反证分别记录后提问 | 只在两种规划评审出现 |

## Dependencies

公共前言的证据分级、WebSearch 和 AskUserQuestion；不自行执行搜索。

## Tests

test/gen-counter-evidence.test.ts。付费检查应只给本生成器和一个检索情境，观察隐私提问或降级，不启动整条规划链。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `counter-evidence reports an unavailable search`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
