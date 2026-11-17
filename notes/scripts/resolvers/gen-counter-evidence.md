# gen-counter-evidence

## Purpose

`scripts/resolvers/gen-counter-evidence.ts`：按调用方生成反证检查规则。

输入为 BuildContext.skillName。plan-review 检查方案成熟度；plan-eng-review 分别检查内置能力、现行实践和已知问题，发现已有内置能力而计划在自建时，指出哪些自建工作可以删掉，并说明适用条件；plan-case-review 检查场景遗漏；implement 检查 API 和版本，出现疑点时在依赖这个选择之前先展示证据并取得决定，证据已经能定的直接按证据处理；review 检查建议的修法：是否适合当前使用的框架版本、新版本是否已有内置做法、建议的 API 签名是否和当前文档一致。其他调用方返回空。反证在外部复核前进行，各调用方的时机：plan-review 在范围审查前；plan-eng-review 在进入正式工程评审前的范围检查里；review 在建议或采用相关修法前；implement 在依赖该选择前；plan-case-review 在用例准备好之后、外部复核之前。五个调用方都直接用不含项目名称和内部标识的通用关键词搜索公开资料，不另问搜索许可；已有编排流程的搜索许可决定仍有效。

## Flow

```text
识别 Skill → 不支持 → 空文本
           → 支持 → 文档项目 → 标注跳过
                   → 软件或混合项目 → 按调用方规定的时机，用通用关键词公开搜索，不额外提问
搜索 → 有结果 → 来源和证据层级
          → 工程评审：计划存在可由适用内置能力替代的自建工作 → 列出可缩减的范围及依据
          → implement 仍有需要用户决定的疑点 → 依赖该选择前展示证据并取得决定
     → 无结果 → 仅说明本次未找到
     → 不可用 → 说明搜索不可用，继续后续检查
plan-review／plan-eng-review → 分别记录支持、反证和各自适用条件
  ├─ 指向同一结果 → 直接处理，不提问
  └─ 重大未决争议 → 合成一道题，展示双方证据、决定条件和推荐，不拆成两题
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 不支持的 Skill | 不输出 | 返回空字符串 | 直接调用 |
| 工程评审 | 进入正式工程评审前的范围检查里做三类检索，不另问搜索许可；计划存在可由适用内置能力替代的自建工作时指出可以删掉的部分及依据 | 用通用关键词逐架构项查内置、当前实践、问题；遵守已有编排许可 | 三类规则、缩减发现、检查是否遵守编排流程已经确定的搜索许可 |
| 其他四个调用方 | 按各自时机围绕当前疑点用通用关键词搜索，不另问搜索许可：plan-review 在范围审查前，review 在建议或采用修法前，implement 在依赖该选择前，plan-case-review 在用例准备好之后、外部复核之前 | 输出相应检查对象；review 查版本适用、新版内置做法和 API 签名；implement 仍有需要用户决定的疑点时先取得决定 | 逐调用方核对实际检查对象、时机和结果分支 |
| 文档项目、不可用、无结果 | 分别标注，不声称不存在先例 | 由调用这段规则的 Skill 执行 | 文字分支断言 |
| 规划评审的支持与反证 | 结论一致不提问；重大未决争议合并为一个问题 | 分别记录证据和适用条件；提问时展示双方、决定条件和推荐 | 只在两种规划评审出现 |

## Dependencies

证据分级遵守 [Search Before Building](preamble/gen-search-before-building.md#purpose)，提问工具与格式遵守 [AskUserQuestion Format](preamble/gen-ask-user-format.md#flow)；检索使用 WebSearch，本生成器不自行执行搜索。

## Tests

test/gen-counter-evidence.test.ts。付费检查应只给本生成器和一个检索情境，观察降级，不启动整条规划链。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `counter-evidence reports an unavailable search`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
