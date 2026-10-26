# gen-design-system-policy

## Purpose

`scripts/resolvers/gen-design-system-policy.ts`：生成设计规范的严格读写和完整预览确认规则。

只支持 consultation、consumer、review、html 四种模式。项目设计规范固定是仓库最上层的 `DESIGN.md`，必须经 `system check` 读取：返回 missing 表示项目还没有设计规范，可以继续，canonical 给完整内容和 8 个固定节，出错不得当没有。Plan 数据只用共享快照里的 `proposedDesign` 和 `approvedDesignDirection`。

DESIGN.md 的固定结构依次是 Product Context、Aesthetic Direction、Typography、Color、Spacing、Layout、Motion、Decisions Log。写入时调用方只提供项目名、各节正文和本次确认的决定：`project`、`product_context`、`aesthetic_direction`、`typography`、`color`、`spacing`、`layout`、`motion`，以及本次确认的 `decision`（`date`、`decision`、`rationale`）；各节只写正文，不写固定标题，正文跟随用户语言。项目名和决定的三个字段都只能写一行，`date` 是真实的 `YYYY-MM-DD` 日期，决定和理由里不能有 `|`，因为它们会写进标题行和 Decisions Log 表格。写入命令生成固定结构，原有 Decisions Log 的每一行按原顺序保留，再追加本次决定。DESIGN.md 每次整份原子重写，所以必须是普通文件、不能是链接，内容必须是有效的 UTF-8。批准方式二选一：采用图片批准方式时，传入获批图片所在的准确设计目录；采用文字确认方式时，声明为文字确认；文字确认不产生新的图片批准。

- consumer：只读，不创建、不覆盖。
- consultation：合并仍有效的内容和确认的决定，用同一份语义输入生成完整预览，取得最终确认后才写。写到仓库最上层时用 `system write`，写后 `system check` 读回，核对目标和完整内容与预览一致。写到选定 Plan 时只改这一个 Plan、不动 DESIGN.md：先准备修订工作稿，再更新完整设计提案；只有本轮取得有效图片批准时才更新 `approvedDesignDirection`，文字确认方式保留原有图片方向节点；然后读回比对、发布、再读回。
- html：仓库最上层已有 DESIGN.md 就不提更新；没有就问创建或跳过。选创建就用同一份输入生成完整预览，确认后写入并读回；选跳过就结束这一步。
- review：从实际页面提取的规范作为提议；已有 DESIGN.md 时先给完整差异，再完整预览，最终确认后写入并读回。

失败时停在实际错误，保留已经成功的步骤；只有写入已确认成功、只剩读回时才只补读回；写入结果未确认时先用现有读取核实，不自动重复发布。

## Flow

```text
模式校验 → 非法 → 拒绝
严格读取 DESIGN.md 和 Plan 快照 → 错误 → 停止；missing／canonical → 继续
consumer → 只读不写
consultation → 合并仍有效内容与确认决定 → 同一份语义输入生成完整预览 → 最终确认
             → 写到仓库最上层 → system write → system check 读回比对
             → 写到选定 Plan → 准备修订工作稿 → 更新完整设计提案；有本轮图片批准才更新 approvedDesignDirection，文字确认保留原图片方向
                            → 读回比对 → 发布 → 读回
html → 已有 DESIGN.md → 不提更新；没有 → 创建或跳过
     → 创建 → 完整预览 → 确认 → 写入并读回；跳过 → 结束这一步
review → 导出提议；已有 DESIGN.md 先给完整差异 → 完整预览 → 最终确认 → 写入并读回
失败 → 保留已成功步骤；写入已成功只剩读回 → 只补读回；写入结果未确认 → 先核实，不自动重复发布
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法模式 | 构建失败 | 抛错 | 空、未知、原型链上的属性名 |
| DESIGN.md 或 Plan 数据 | 严格同版本读取 | system check 和现有 PLAN_SNAPSHOT | 缺失／坏数据规则 |
| consumer | 禁止创建覆盖 | 只返回消费规则 | 不得有写命令 |
| 固定结构与语义输入 | 8 个固定节，调用方只给正文和本次决定 | 写入命令生成结构，保留原有 Decisions Log 行并追加本次决定 | 结构和保留规则 |
| consultation 写到仓库最上层 | 同一份输入完整预览，最终确认后写 | system write → system check 读回比对；图片和文字两种批准方式二选一 | 两种批准方式 |
| consultation 写到 Plan | 只改选中 Plan，不改 DESIGN.md | 准备修订工作稿→更新完整设计提案（有本轮图片批准才更新 approvedDesignDirection，文字确认保留原图片方向）→读回比对→发布→读回 | 节点更新条件和顺序 |
| html／review | html 仅在没有 DESIGN.md 时问创建或跳过；review 可提更新但须批准 | 同一份输入完整预览后写入并读回；review 已有文件先给完整差异 | 两模式区分 |
| 失败 | 保留已成功步骤 | 写入已成功只剩读回时只补读回；结果未确认先核实，不自动重复发布 | 失败分支 |

## Dependencies

parax-design.ts system check／write；parax-plan.ts 的修订、`replace-design-direction` 及发布；Plan 的 `proposedDesign`、`approvedDesignDirection` 两个节点；已有批准图。

## Tests

test/gen-design-system-policy.test.ts；底层 writer 验证字节与节点，此生成器不执行发布。
