# gen-design-system-policy

## Purpose

`scripts/resolvers/gen-design-system-policy.ts`：生成设计规范的读取、预览、确认和发布规则。

支持 consultation、consumer、review、html 四种模式。根目录 `DESIGN.md` 经 `system check` 读取；consultation 在发布时沿用资料阶段取得的结果。`missing` 表示没有根规范；`canonical` 给出准确路径、完整正文和八个固定节。读取失败时报告原错，保留文件，不把失败当作缺失，不执行依赖这份规范的判断或写入；其余工作继续。已选 Plan 的设计数据取自同一份 `PLAN_SNAPSHOT` 的 `proposedDesign` 和 `approvedDesignDirection`，`null` 表示对应节点缺失。必需 Plan 读取失败只停依赖它的步骤，不改选输出目标。

DESIGN.md 的固定节依次是 Product Context、Aesthetic Direction、Typography、Color、Spacing、Layout、Motion、Decisions Log。三个写入模式使用相同的 JSON 字段，内外两层的字段顺序都不限。外层字段为 `project`、`product_context`、`aesthetic_direction`、`typography`、`color`、`spacing`、`layout`、`motion`、`decision`；内层 `decision` 的字段为 `date`、`decision`、`rationale`。各节只给正文，跟随用户语言。项目名和决定的三个字段各占一行，日期是有效的 `YYYY-MM-DD`，决定和理由不含表格分隔符 `|`。写入命令生成固定结构，按原顺序保留**写入目标自己**的决定记录，再追加本次决定。

- consumer：按当前步骤读取根规范，用于视觉简报、UI 规划与实现、视觉 QA 或前端设计检查。步骤明确要求读取时照做，包括在判定 UI 范围之前。准备视觉简报时按根规范约束风格；缺失时，在用户和已选 Plan 的约束内探索。前端设计检查按根规范判断偏差，保留规范认可的做法；缺失时按通用设计原则检查。代码审查遇到无视觉影响的改动，且当前步骤未要求读取时，跳过这次读取。全程不创建或覆盖根规范。
- consultation：沿用已确认的设计选择。最终提案实际采用获批图片时，根规范和 Plan 提案使用已核实或用户选定的字体、颜色和间距，估计值标为建议默认值，保留早期提案中仍有效的理由和约束；用户对最终稿另有明确指定时，采用指定值。两种输出都在最终预览旁指出稿中尚未经用户明确确认的默认值，随整份文档一次确认。根输出用 `system render` 生成预览，原样展示准确路径和完整正文；一次最终确认后，沿用同一份输入执行 `system write`。图片批准传准确的设计目录，文字确认用 `DESIGN_SYSTEM_TEXT_APPROVED=true`，二选一。文字确认不产生图片批准。
- consultation 写入 Plan 时，确认前展示准确 `PLAN_FILE`、完整提案、该 Plan 原有提案的决定历史和本次追加的决定，说明图片方向会更新还是沿用。用户要求修改时，先将修改写回同一 `DESIGN_PROPOSAL_INPUT`，再展示所选路径、修改后的完整提案和方向，再确认。确认后才 `prepare-revision`，只改返回的 `PLAN_TEMP`。先替换提案，最终提案实际采用有效图片批准才替换方向。适用写入完成后，`read-revision` 一次核对完整提案及方向；文字和 HTML 回退路径核对原方向（包括 `null`）。吻合才 `publish-revision`，再用 `read-published` 核对选定路径和两个节点。根文件不动。
- html：根规范已有时不提更新；缺失才问 Create 或 Skip。选 Create 后从已批准页面提取实际值，选 Skip 保留成品、结束导出。
- review：从实际页面提取规范后，沿用入口的根规范检查结果：`missing` 或 `canonical` 时才提议导出，检查失败就跳过询问和导出，继续页面审查与报告。接受提议后渲染，已有根规范时用原正文和实际渲染的候选稿生成完整差异，与准确目标、完整预览一起交最终确认；拒绝就继续审查。

所有根输出都用 `system render` 返回的 `target` 和完整 `content` 做预览；用户要求修改时重新渲染并展示再确认。`system write` 只返回 `changed` 和 `approvalMode`；收到本次写入回执后，由交付方用 `system check` 的 `canonical` 结果比对获批目标和全文。失败或不符时保留已经成功的步骤，不宣告该项发布完成。HTML 和 Review 的可选导出失败只停导出，保留已有页面、报告和独立交付。

只剩读回时就只补读回。写入结果未明时先读对应目标：根文件用 `system check`，工作稿节点用 `read-revision`，Plan 发布用 `read-published`；不自动重复写入。已写成提案而适用的图片方向尚未完成时，保留提案，只接着完成方向，再核对两节点。

## Flow

```text
校验模式 → 非法 → 构建失败
consumer 按当前步骤读取；代码审查无视觉影响且未明确要求读取 → 跳过；适用读取 → missing 跳过根规范／canonical 使用全文／读取失败报告原错并只停依赖项
适用且已选 Plan → 使用共享快照的设计节点
consumer → 用已有的根规范和 Plan 设计约束完成当前步骤，不写根文件
consultation → 汇总确认内容，最终提案实际采用有效批准图时才合入核实值 → 按目标展示完整预览，指出尚未明确确认的默认值（如有）→ 最终确认
             → 根文件：同一语义输入 + 图片或文字批准 → system write → system check 核对目标和全文
             → 选定 Plan：准备工作稿 → 更新提案 → 最终提案实际采用有效批准图才更新方向
                        → 一次读取工作稿核对两节点 → 发布 → 读正式 Plan 核对路径及两节点
html → 根规范已有：结束导出；缺失：Create 或 Skip → 仅 Create 进入根文件预览与发布
review → 实际页面提取 → 入口读取失败：跳过导出，继续审查与报告；missing／canonical：提议导出
       → 接受才渲染；已有根规范时同时展示完整差异 → 最终确认后写入并读回
上述最终确认：要求修改 → 根输出写回同一 DESIGN_SYSTEM_STAGED，重新渲染并展示目标和全文（Review 已有根规范时更新差异）；Plan 输出写回同一 DESIGN_PROPOSAL_INPUT，重新展示所选路径、完整提案和方向 → 返回最终确认
              拒绝发布 → 不写入；HTML／Review 继续独立交付
失败 → 保留已确认选择及已有产物；只恢复未完成的依赖步骤，可选导出不挡独立交付
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法模式 | 构建失败 | 抛错 | 空或未知参数 |
| 根规范／已选 Plan | 根规范区分缺失、可用和真错；必需 Plan 不可用时不换目标 | `system check`／复用资料阶段结果；读已有 `PLAN_SNAPSHOT` 字段 | 准确路径、全文、字段及失败范围 |
| consumer | 按视觉简报、UI 规划与实现、视觉 QA、前端设计检查的需要或步骤的明确要求读取 | 使用设计约束，不创建、不覆盖 | 明确要求时先读；代码审查无视觉影响且未要求读取时跳过，无写命令 |
| 固定结构 | 八个固定节，保留目标原有决定再追加 | 按内外两层的字段名提供 JSON，由写入命令生成 Markdown | 输出节点、顺序与决定历史 |
| consultation 根输出 | 展示完整预览后最终确认 | 同一份语义输入，一种批准方式，写后读回 | 核对目标和全文；文字批准不产生图片 |
| consultation Plan 输出 | 只改选定 Plan；文字路径保留原方向 | 准备工作稿、更新适用节点、一次读回比对、发布、读正式 Plan | 根文件不动，路径、完整提案、方向吻合 |
| html／review | HTML 仅对缺失的根文件提议创建；Review 仅在入口读取成功时提议，已有文件展示实际差异 | 接受提议后完整预览、最终确认、写入并读回 | 读取失败不提议，拒绝不写；保留页面或报告，继续独立交付 |
| 最终预览后要求修改或拒绝发布 | 根输出写回同一 `DESIGN_SYSTEM_STAGED`，Plan 输出写回同一 `DESIGN_PROPOSAL_INPUT`，再展示预览并确认；拒绝就结束发布 | 根输出重新渲染并展示，适用时更新差异；Plan 重新展示所选路径、完整提案和方向 | 只发布最终获批的稿件；拒绝不写，可选导出不挡独立交付 |
| 部分成功／结果未明 | 保留成功步骤 | 仅读回未完成时补对应 reader；写入未明先读目标，不重放 | 区分工作稿节点、正式 Plan 和根文件 |

## Dependencies

`parax-design.ts system check`、`system render`、`system write` 与既有图片批准；`parax-plan.ts` 的 `prepare-revision`、`replace-design-proposal`、`replace-design-direction`、`read-revision`、`publish-revision`、`read-published`。

## Tests

免费测试：`test/gen-design-system-policy.test.ts` 核对生成规则与实际命令，`test/design-system-consumption.test.ts` 核对调用步骤和 Plan 读写，`test/design-system.test.ts` 核对文档结构、批准方式和决定记录。

付费测试：`test/skill-e2e-design-system-export.test.ts` 用实际页面核对导出提议、预览、确认和发布结果。未获批准时只做类型检查，不运行。
