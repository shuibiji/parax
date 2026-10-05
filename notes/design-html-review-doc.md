# Design HTML 与 Design Review 重构合同

## 先看结论

这份文件是两个 Skill 的**重构方案**，不是完成报告。当前 `/design-html` 和 `/design-review` **都没有完整对齐 gstack**；已写好的文件读写命令，不能证明模型用过设计正文、看过图片，或审查过运行页面。

- `/design-html`：确定本次页面及来源后，读取选中的完整正文、实际图片和适用的根设计系统；把这些内容交给分析与 Pretext 选择，再生成、真实预览和按反馈修改；用户确认后保存成品，并重新读取十字段元数据和实际页面文件。没有读到的候选不算生成依据。
- `/design-review`：以真实运行页面为主体，仅在用户选用参考时读对应的 Plan、批准图或 HTML 正文/像素；把浏览器证据交给六阶段审查、问题分类和获授权的修复/复测；终审后写主报告并回读、写索引，最后才处理已有 TODO。只要报告时跳过修复，不跳过正式报告。
- **HTML 没给来源时按 gstack 自动发现**：按既定规则选择当前分支的正式 Plan，并分别发现最近的批准记录、设计图和旧成品，再按 Case A/B/C 处理，不先列全部候选请用户挑。用户给出的准确 Plan 或流程带入的 `PLAN_FILE` 优先，正式 Plan 不按文件修改时间选。不同来源可能不是同一页面；先核对目标，不自动拼接，见第 4.4 节。

先看第 1.1 节的同一步对照；具体读取上游产物见第 3.1 节；两个流程见第 5 节；当前代码到底有些什么、还缺什么见第 6.5、6.6 节。第 2、6.1–6.4 节保留旧机制的清理依据；第 9 节是以后实施时的验证安排，本阶段不运行测试。

## 状态与范围

`design-html` 和 `design-review` 原属与 `plan-design-review` 同批的重构工作，并非后来新增。PDR 结束时只推荐这两个可选步骤，不要求先执行。这里单独写两个消费者的合同，原 PDR 合同仍在 `/media/wjq/WUS4BB076D7P3E3/Documents/Library/skills/parax/notes/plan-deisgn-review-doc.md`；不改其六阶段、正式 Plan 结构或发布方式。

本合同对照只读 gstack 和当前 ParaX 生产代码。**“已有”**只表示能找到对应命令或生成规则；**“目标”**是未来应实现的行为；**“已验证”**必须有实际调用和结果。第 6.1–6.4 节明确标注清理前的历史代码，不能当成当前工作树状态。

范围仅包括 `/design-html`、`/design-review` 本身，以及它们对正式 Plan、批准目录和 PNG、根 `DESIGN.md`、所选 HTML 成品、适用旧基线和真实运行页面的读取与实际消费。Design Review 在报告后更新项目根已有 `TODOS.md` 属于自身收尾；共享 TODO 接口的全仓删除、其他 Skill 的业务与验收均不纳入本合同。本阶段只修合同，不实施生产代码或测试，不改认证状态，不运行 Browser、模型或付费流程，不提交推送。

## 1. 已确认要求

以下来自用户已明确要求，而非助手新增设计：

1. 先去掉明确是助手未经确认加进去的东西，再按实际 gstack 和 ParaX 已确定合同对齐。发现业务逻辑、缺陷、场景冲突时，说明证据、原因和影响，不自行增加机制、场景、产物、字段或默认分支。
2. 做完整方案的最小实现；不漏功能，也不为一处问题新建一套框架。最终依据是实际实现，不是长文看起来完整。
3. 对齐产物目录、命名、固定结构和字段、reader/writer、上游产物消费、执行骨架、共享机制、动态构建和业务接线时机。自然语言散文按实际接线表达，不机械翻译或复制上游产品定位。
4. ParaX 面向需求或任务的实现，使用技术维度和检查清单；不引入人物、角色、专家、角度、视角体系。
5. 判断某个函数是否真被生产流程使用，只看正式 Skill、生成器、CLI 和库的调用。只被单元测试/E2E 引用的生产函数仍是孤儿候选；测试自身的 helper、断言和文件也要核查。
6. 遵守项目代码和注释规范；完整读取将修改的文件再改。中文注释，英文代码、日志、错误、断言和固定机器结构；语义正文跟随用户语言。函数 JSDoc、每参数的 @param、控制语句大括号和最短有效 import 按既有规则执行。
7. 测试按业务先后与职责拆分，不把不同职责塞成长付费链，不把提示正文或网页路径误当文件操作，不靠不断加时或改提示碰运气。
8. 原 Plan/PDR 的固定结构不因旧消费者而改变。Codex `$imagegen` 后端和认证边界不变；gstack 只读；不做 gbrain、iOS、额外 hook、权限系统或宿主发布工具。
9. 沿用原合同 `:7,2131–2187` 的通用对齐办法：先读对应上游完整步骤，再记录“上游依据 → 对齐内容 → 有意适配 → 生产者/消费者 → 执行时机 → 验证”。正常对齐直接落实；只有需要增加业务或改变已确认规则的真实冲突才单列，不让用户重复决定是否遵守上游。
10. 本轮开发不用 Agent、Workflow 或 worktree，不新建分支；生产 Skill 中的独立核对机制与当前开发会话的工具授权分开。

### 1.1 对照 gstack：同一步哪里不同

下面按同一业务步骤对照。目录和正式读取方式是 ParaX 已确定的实现差别；缺少上游步骤就是尚未对齐；未经用户确认的来源选择方式不能写成有意差异。当前代码有命令，不等于模型已经使用来源或浏览器已经完成审查。

**HTML 找设计来源**

- **gstack 的做法：** Step 0 分别取最新 CEO plan、批准记录、变体和旧成品，按 Case A/B/C 处理（`design-html/SKILL.md.tmpl:62–152`）
- **ParaX 目前的做法：** 已指定路径优先；未指定时自动发现批准记录、未批准变体和旧成品，正式 Plan 由 `PLAN_SELECTION_POLICY:standalone` 选取，再按 Case A/B/C 处理（`gen-design-html-policy.ts:12–58`、`skills/design-html/SKILL.md.tmpl:35–39`）；没有读取对应 CEO plan 的 Plan Direction，Case C 只写了“先做设计工作或直接描述”
- **这次要怎么处理：** 保留现有发现与 Case A/B/C；使用正式 Plan 时补读 Plan Direction，Case C 按上游四个选项提问，见第 5.3 节，待改代码

**HTML 读来源并生成**

- **gstack 的做法：** 看实际 PNG 或 Plan/描述，提取设计，再从五种页面排版类型选 Pretext API，生成可预览页面（上游 `:156–290`）
- **ParaX 目前的做法：** 有正式 Plan、批准目录、旧成品 reader 指令；按五种页面类型列出真实 0.0.8 API，首次生成前加载 patterns 分段（`gen-design-html-policy.ts:66–102`、`skills/design-html/sections/pretext-patterns.md.tmpl`）；另加了生成前验收检查和 Review 的页面硬规则与十一项 AI Slop，缺 gstack 的 Freeform 提问、实现说明、必含清单和十项模板化清单
- **这次要怎么处理：** 用已选正式 Plan 的完整正文/方向和准确 PNG 像素作输入，按五种页面类型和真实 0.0.8 API 生成；生成规则换成 gstack design-html 自己的清单，见第 5.3 节；命令字面不算模型已消费

**HTML 预览并交付**

- **gstack 的做法：** 运行页面、读截图、根据反馈局部修改，十字段保存，Copy/Iterate/Done（上游 `:293–431`）
- **ParaX 目前的做法：** 有浏览器门禁、四宽截图、反馈和 finalized 严格读写散文/CLI（`gen-design-html-policy.ts:104–146`）；浏览器不可用时停止，框架组件要求编译渲染，另查 Console、键盘焦点等多项，保存前和 Copy 前各多一次确认，结尾推荐 `/design-review`
- **这次要怎么处理：** 按 gstack Step 3.5–5 改为本机预览服务、三宽截图和三项检查、浏览器不可用或组件输出时跳过并说明、gstack 反馈循环、done 后直接保存，删除多出的步骤，见第 5.3 节；后续验证页面、图片、成品内容及选择动作，不把元数据存在说成完成

**Review 准备**

- **gstack 的做法：** 以 URL、范围、深度、认证、系统和浏览器/测试准备为入口；标准 Setup **没有**默认读取旧 Plan/批准图/HTML（`design-review/SKILL.md.tmpl:36–104`）
- **ParaX 目前的做法：** 运行页面为主体，五种模式；Plan、原型都是可选参考，只读用户选定的，选定 Plan 用一次 `read-published`，目录批准用 `approval read` 再读 PNG，不默认搜旧原型（`gen-design-review-policy.ts:16–40`、`skills/design-review/sections/intake-and-browser.md.tmpl:3–16`）；浏览器不可用时直接停止，没有 gstack 的一次性安装提议，也没有图片后端检查（`DESIGN_SETUP`）
- **这次要怎么处理：** 页面始终为主体；不主动找旧成品。**只在用户明确选参考时**按对应正式 reader 读完整内容/PNG；没有 Plan 合法；浏览器没装时征得同意再安装，Setup 补 `DESIGN_SETUP`，见第 5.7 节，待改代码

**Review 审查与修复**

- **gstack 的做法：** 六阶段浏览器证据、独立源码核对、问题分类、逐项修复与复测、最终报告/TODO（上游 `:110–296`）
- **ParaX 目前的做法：** 报告/baseline/index writer、六阶段完整清单、独立源码核对、逐页截图、风险与终审都已写进生成文本（`skills/design-review/sections/audit-and-fix.md.tmpl`、`scripts/resolvers/gen-design-runtime.ts:247–337`）；与 gstack 的差别在截图视口、每页 `perf`、硬规则只有精简版、外部检查的名称/标题/输入和联网参数、DESIGN.md 导出的时机与确认，见第 6.6 节
- **这次要怎么处理：** 按上游原有顺序补缺，只复用 ParaX 已确定的正式产物 writer 与宿主；不另造审计身份或后续流程

**之前的产物怎样进入这两个流程：** `/plan` 的正式 Plan 和 PDR 写入的 Approved Mockups、`/design-shotgun`／`/design-consultation` 的目录批准图、根 `DESIGN.md`、已选 HTML 成品与旧 regression baseline 各有不同的写入者和读取命令。第 3.1 节逐项给出“什么条件读取 → 返回什么 → 实际图像/正文怎样进入判断 → 产物怎样如实记录”。gstack `scripts/resolvers/design.ts:508` 允许下游 Review 参考已有 wireframe 截图，但其 Review 标准 Setup 没有必读先前设计的命令；
ParaX 只有在用户选了 Plan 作参考时才读它，不能要求先有 Plan 才能审查。HTML 未指定来源时按上游 Case A/B/C 处理，3770ea36 已实现；发现的来源不适用于同一目标时，按第 4.4 节请用户确认准确输入，不自行合并。

## 2. 已撤回的草案决定

本节是本次文档撤回记录，不是要写进 Skill 的业务规则，也不是新增反面测试清单。

**给 finalized.json 新增 `input` 对象**

- **为什么撤回：** gstack `design-html/SKILL.md.tmpl:410–420` 的十字段中没有它；不能因担心丢描述就自拟字段
- **现在怎么处理：** 已从目标 schema 撤回；十字段的读写消费见第 4.1、4.5 节

**自定义 Pretext 档位枚举及迭代次数含义**

- **为什么撤回：** 上游 `pretext_tier` 只写 selected tier；`iterations` 明确是 refinement iterations，不是助手定义的总生成轮数
- **现在怎么处理：** 不再自行定义 enum 或把首次生成算作 refinement

**自定一整套 Review Markdown 顶层标题与表列**

- **为什么撤回：** 没有逐项找到上游及现有 writer 的对应，就把建议写成固定结构
- **现在怎么处理：** 此前无依据的模板已撤回；第 4.6 节仅将已核实的上游报告内容落实成 TS 可准确定位的结构，并逐项列依据

**以报告取代 design-baseline.json**

- **为什么撤回：** 上游明确用该 JSON 做 regression，见 `scripts/resolvers/design.ts:372–420`
- **现在怎么处理：** 保留正式 baseline；准确来源和读写顺序见第 4.3 节

**只保留主报告而省掉 project index summary**

- **为什么撤回：** 上游 `design-review/SKILL.md.tmpl:267–271` 明确要求索引摘要和报告指针
- **现在怎么处理：** 保留索引摘要；目录、命名和消费见第 4.2、4.5 节

**直接禁止两个入口导出 DESIGN.md，并一律转给 Consultation**

- **为什么撤回：** 上游 HTML `:387–404` 和 Review `:312` 都有用户接受后的导出；旧 ParaX 也会调用 Review 的写入命令
- **现在怎么处理：** 保留导出；用户选 Create 或接受保存就是文字批准，复用现有语义输入和 writer，写后回读并展示，见第 5.5 节

**未询问就把 Review 默认定成 report-only，或引用旧 ParaX intake 为必须先选择模式的依据**

- **为什么撤回：** gstack `design-review/SKILL.md.tmpl:32–49,181–216` 是 Audit → Fix → Verify；旧 intake 不能替代对应上游依据
- **现在怎么处理：** 对齐正常审查修复流程；用户明确只要报告时遵守该限制，实际修改/提交/回退仍受授权约束，不另增必答模式门

**无论上下文都只交 TSX，以及只在用户另提时支持深浅主题**

- **为什么撤回：** 上游有 TS/JS 选择和 dark-mode 要求，不能自己删；它的语言选择与文件扩展名本身也需核对
- **现在怎么处理：** 保留上游 TS/JS 选择与主题要求；对应扩展名按第 4.1.1 节落地，不再作为业务待决

**把上游评分公式/修复风险停止规则改成纯定性说明**

- **为什么撤回：** 上游有明确权重、降档规则、风险计算和停止阈值
- **现在怎么处理：** 撤回随意弱化；有歧义时指出具体歧义，不自造取整或替换公式

**以“共享模块”概括保留 audit.json / visual-comparisons.json 整套机制**

- **为什么撤回：** 其他入口调用某个函数，只能证明不能误删那个调用方，不证明设计入口应保留 CASE、身份或摘要前置
- **现在怎么处理：** HTML/Review 新链按第 6.4 节移除对应前置；范围外的真实共享调用保持原状，不以共享为由把旧业务带回新合同

**为完整 Design Review 保留额外汇总账本，并要求将四类修复结果映射到旧字段**

- **为什么撤回：** 上游最终结果写主报告、项目索引和 TODO；实际 review-log 调用记录的是 问题分类前的独立源码复核，不是修复汇总
- **现在怎么处理：** 撤回完整 Review 收尾写账本及其分类映射要求；保留有上游依据的独立复核记录，见第 6.3 节

本节撤回的是合同决定。源码是否删除须看第 6.4、11.4 节的实际清理范围，不能用文档撤回代替生产链整改。

## 3. 已确认的 PDR 边界

原合同 `/media/wjq/WUS4BB076D7P3E3/Documents/Library/skills/parax/notes/plan-deisgn-review-doc.md:1575–1580` 把 HTML 和运行页面 Review 列为 Handoff 推荐，并写明“Handoff 只显示选项并完成当前 Skill”。因此二者必须交付，但不插回 PDR 的六阶段，PDR 结束时只推荐这两个可选步骤，不要求先执行它们。

原合同 `:1049–1053` 的 Approved Mockups 结构保持不变：

```markdown
## Approved Mockups

| Screen/Section | Mockup Path | Direction | Notes |
|----------------|-------------|-----------|-------|
| <screen> | <absolute-image-path> | <direction> | <constraints> |
```

正式 reader 返回 `screen`、`path`、`direction`、`notes`。原合同 `:1107` 明确：“Approved Mockups 的正式身份是当前 PLAN_FILE 中的准确图片路径和文字约束。”两个消费者不能要求 PDR 补回旧 run ID、CASE 身份或图片摘要链。

有正式 Plan 时通过现有 `parax-plan.ts read-published` 取得完整严格快照，同时消费需求、流程、设计系统提案、批准方向和批准图文字约束；不是只截一张表，也不是多次读取拼接不同版本。两个消费者不为读取而创建 Plan 修订，不直接 Edit 正式 PLAN_FILE。

批准图片目录读取沿用 `parax-design.ts approval read <design-dir>`。Plan 指向的准确图片不能被目录当前批准的另一张图替换，依据原合同 `:1560–1566` 的精确来源规则。若出现两者不一致，先说明具体事实和影响，不自拟重绑定、复制历史图或新身份机制。同一 screen/day 的上游图片可能被下一轮覆盖；准确路径只能确定现在读取的是哪个文件，不能证明该文件像素仍是正式 Plan 写入时的旧图。读不到图或发现实际内容冲突就如实停止使用该视觉参考，不伪称已看过原图。

根 DESIGN.md、TODOS.md 固定在项目根目录；其余项目产物使用 slug 状态目录。`designs/` 是当前工作区，不是按 Plan 留存历史的快照库。Shell 不管理正式 Plan、Review Log/Report、阶段任务 JSONL 的固定结构。

HTML 支持 Plan 之外的图片、原型、描述来源；Review 针对真实运行页面。这既有当前 ParaX 模板证据，也有 gstack 的独立入口证据。不得将“PDR 的后续选项”解释为“没有 PDR 就一律不能调用”。

PDR 审设计计划，HTML 把选定设计做成页面，Review 检查已经运行的页面。PDR 完成时推荐适用选项并结束，不自动串行执行 HTML 和 Review，也不要求先运行 HTML 才能 Review。上游 `plan-design-review/sections/review-sections.md.tmpl:139,204–215`、`design-consultation/sections/proposal-and-preview.md.tmpl:289–291`、`design-shotgun/SKILL.md.tmpl:326–339` 均有直接依据；
后两个已重构入口也可推荐 HTML，所以两个消费者不是 PDR 的专属子步骤。本轮不继续扩查未重构入口的推荐关系。

### 3.1 已完成设计 Skill 的直接交接

本节只谈两个消费者**怎么读取已经完成的上游产物**，不因为有上游 Skill，就要求先运行它。以下“已有”指当前源码/模板有相应生产命令或 writer，不等于模型实际读取/使用已经验收；“待接”指出当前新入口仍缺的命令或真实消费。gstack 的 CEO plan 对应 ParaX 的正式需求 Plan 和 Plan Direction，mockup 对应 PDR 准确批准图，承担对应的输入职责；用户未指定来源时按上游自动发现，不把“各类最近”直接推断为同一页面。正式 Plan 仍依用户指定路径→已带入的准确 `PLAN_FILE`→当前分支规范文件名的既定顺序选择、严格读取并核对目标，而非照搬上游的修改时间命令。Review 的标准上游 Setup 不要求自动找 CEO plan 或旧批准图，ParaX 仅在用户明确选用相关参考时走下列准确读取，不要求先有可选参考才能审查。

**正式 Plan 与 Approved Mockups**

- **已有产物：** `/plan` 的正式 Plan 与 `/plan-design-review` 写入的 `Approved Mockups`
- **目前有的、还缺的：** HTML 主模板加载 `PLAN_SELECTION_POLICY:standalone`（`skills/design-html/SKILL.md.tmpl:35–39`），`scripts/resolvers/gen-design-html-policy.ts:12–15,26,49–51` 要求一次 `parax-plan.ts read-published`，保留完整 `PLAN_SNAPSHOT` 并读取选中行准确 PNG；
  Review 只在用户选定 Plan 时读取：`gen-design-review-policy.ts:17–19` 和 `skills/design-review/sections/intake-and-browser.md.tmpl:9–11` 要求一次 `parax-plan.ts read-published`，并读取适用行的准确 PNG；
  共享 `gen-design-system-policy.ts:147–150` 消费同一次快照的 `PLAN_SNAPSHOT`。模型是否真正读取完整 Plan 和图片仍需执行证据，不能凭散文宣称已读
- **今后怎么使用：** gstack HTML Step 0 读计划/批准图，Review 以运行页面为主体；ParaX 选定正式 Plan 时一次严格重新读取完整快照，取设计约束和准确批准图并读实际 PNG，不要求旧 run、CASE 或目录当前批准等于 Plan 所记图片；没有 Plan 仍可单跑

**Plan Direction**

- **已有产物：** `/plan-review` 的 Expansion 类模式写入的 Plan Direction（plan-review 合同第六节）
- **目前有的、还缺的：** `bin/parax-plan-direction.ts:786–793` 已有 `latest` 和 `read`，`/plan-review` 第一步在用（`skills/plan-review/SKILL.md.tmpl:92–96`）；HTML 还没有读取这一步，待改代码。gstack Review 的标准 Setup 不读 CEO plan，ParaX Review 也不读
- **今后怎么使用：** 对应 gstack HTML Step 0 读取的最新 CEO plan（`design-html/SKILL.md.tmpl:66–67,94,114`）。HTML 本次使用正式 Plan 时读取当前 Repo、Branch 最新的一份，只把 Vision、Accepted Scope 和对应理由当作约束，Deferred、Skipped 不算已批准范围，Reviewer Concerns 只作风险提示；没有时照常继续（plan-review 合同第十七节）

**目录批准图**

- **已有产物：** `/design-shotgun` 或 `/design-consultation` 的 screen/date 目录、`approved.json`、`variant-<approved_variant>.png`
- **目前有的、还缺的：** HTML `gen-design-html-policy.ts:17–24,34–36` 已列目录并要求 `approval read` 加真实 PNG；Review 选定目录批准时用 `approval read` 再读准确 PNG（`gen-design-review-policy.ts:19–20`、`intake-and-browser.md.tmpl:11–12`），不把 basename 或 mtime 当身份
- **今后怎么使用：** gstack HTML 检出 `approved.json` 后读批准图；ParaX 用五字段 reader 和实际像素，若引用来自正式 Plan，则以 Plan 记录的准确路径和文字约束为准；
  Review 的上游标准 Setup 无这条必读批准目录的步骤，ParaX 只在用户选作页面参考时执行，不创建新 approval、Taste 或方向

**项目根 DESIGN.md**

- **已有产物：** `/design-consultation` 等入口确认写出的项目根 `DESIGN.md`
- **目前有的、还缺的：** 两入口均加载 `DESIGN_SYSTEM_POLICY`（HTML 模板 `:31`，Review 模板 `:33`）；`gen-design-system-policy.ts:136–150` 已要求 `system check` 返回 canonical 全文/节点，缺失与损坏分开；
  `:106–129` 已提供两入口各自的导出时机和 render/write/check，其中写入前的全文确认按第 5.5 节删除
- **今后怎么使用：** gstack HTML/Review 先消费已存在系统，用户接受后可导出；ParaX 的系统目录固定项目根，用户接受即为文字批准，交 TS writer 写入并全文重新读取；不再要求另有已批准设计 run。Review 实际是否按 Phase 2 使用提取结果仍需流程证据

**HTML 成品**

- **已有产物：** `/design-html` 的 `finalized.*` 与十字段 `finalized.json` → `/design-review` 可选参考
- **目前有的、还缺的：** `lib/design-finalized.ts:147–169` 严格读元数据与实际完整内容，Review 的 `gen-design-review-policy.ts:20–26` 已要求选准目录后调用 `finalized read`；
  Review `intake-and-browser.md.tmpl:12–14` 明说它是实现上下文，不是自动批准的目标图片
- **今后怎么使用：** gstack HTML 在 Case A 同时发现批准图和旧成品时可选 evolve 并读取旧成品，Review 审的是运行页面；ParaX 只在明确选为参考时读成品，不要求先跑 HTML，不把组件源码冒充浏览器截图或批准图；内容如何进入具体页面判断仍需真实执行证据

**项目根 TODOS.md**

- **已有产物：** 项目根 `TODOS.md`（存在时）；`/design-html` 不写 TODO
- **目前有的、还缺的：** Review 模板已不加载 `TODOS_POLICY`；`skills/design-review/sections/report-and-followup.md.tmpl:22–28` 在报告和索引严格回读后，只对已存在的项目根 `TODOS.md` 直接加入延期问题、核对原条目后标 Fixed、写后回读，不创建文件，不用 Add/Skip/sourceKey。共享 TODO CLI 的来源键和派生 ID 仍在，其他消费者不在本合同范围
- **今后怎么使用：** 按 gstack `design-review/SKILL.md.tmpl:291–296` 的 Phase 11，正式报告写完并严格回读后，只有项目根已存在 `TODOS.md` 才读取原条目，直接加入本次延期问题，标记确实已修好的原条目，不逐项询问 Add/Skip；文件缺席则不创建。写后回读，确认更新及无关内容保留；是否是同一旧问题按条目内容和实际修复证据判断，不拿报告路径、Plan、轮次或 finding 编号构造身份，也不自动合并相似问题。Design Review 此步骤直接操作已有 Markdown，不要求专用 TODO 命令或新 reader/writer。当前共享 CLI 的来源键、派生 ID、严格格式及其其他消费者仍存在；本合同只调整 Design Review 的接线，不承诺删除或迁移全仓接口，也不把它的存在当作 Review 已完成对齐的证据

### 3.1.1 `/design-html`：选择、读取、分析与发布

**正式 Plan 与 PDR 批准图**

- **来源：** `/plan` 发布正式 Plan；
  `/plan-design-review`（`skills/plan-design-review/sections/review-sections.md.tmpl:191–225`）或经批准的 `/design-shotgun`（`skills/design-shotgun/sections/feedback-and-approval.md.tmpl:13–57`）写入 Approved Mockups
- **正式读取的结果：** 一次执行 `bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"`（`bin/parax-plan.ts:832–865,1055–1057`），返回 `planPath`、完整 `body`、含 14 个需求节点的 `planBase`、`failureModes`、`engFailureModes`（`/plan` 合同第十一节，2026-10-03 新增）、`implementationTasks`、`caseReport`、每行含 `screen/path/direction/notes` 的 `approvedMockups`、`proposedDesign`、`approvedDesignDirection`。
  返回中有 `caseReport` 不代表两个消费者必须运行 CASE。JSON 只包含选中行的图片路径；须另读该 PNG 才能取得像素
- **生成前怎样使用：** 输入识别时选准确 Plan 和适用页面；生成前结合需求、设计文字和该行路径的**真实图像**分析布局、颜色、字体与约束。没有选中适用图片时仍可从 Plan 生成（`plan-driven`）。只将实际使用的 Plan/图片路径记入 `source_plan`/`source_mockup`；
  不从候选推断，也不要求目录当前批准与 Plan 图相同（`gen-design-html-policy.ts:12–15,26,49–51,123–131`；`lib/plan-artifact.ts:270–282,828–863`）

**目录批准图**

- **来源：** `/design-shotgun` 或 `/design-consultation` 发布准确 screen/date 目录内的 `approved.json` 与批准的变体 PNG（`lib/design-artifact.ts:973–992`）
- **正式读取的结果：** `approval list` 仅发现候选；选定后执行 `bun ${PARAX_ROOT}/bin/parax-design.ts approval read "<exact-design-dir>"`，返回 `approved_variant`、`feedback`、`date`、`screen`、`branch`。
  reader **校验** `variant-<approved_variant>.png` 是 PNG，但不返回图片像素；还须另读准确图片
- **生成前怎样使用：** 生成前结合反馈和真实图像提取设计，将准确图片路径记入 `source_mockup`。目录当前批准与选定 Plan 行是不同来源，不相互替换（`gen-design-html-policy.ts:17–24,34–36,49–51`；`lib/design-artifact.ts:973–1003`）

**项目根 DESIGN.md**

- **来源：** `/design-consultation` 或先前获准导出发布项目根 `DESIGN.md`（`gen-design-system-policy.ts:39–66,106–129`）
- **正式读取的结果：** `bun ${PARAX_ROOT}/bin/parax-design.ts system check`：合法存在返回 `{status:"canonical",target,project,content,sections}`，包含八个固定节点；合法缺席返回 `{status:"missing",target}`；
  损坏或不可读是错误，不是缺席。若选定 Plan，`proposedDesign` 与 `approvedDesignDirection` 必须取自上述**同一次**快照
- **生成前怎样使用：** Setup/输入识别时将根系统正文和 Plan 特定方向用于生成；Plan 中的提案不是已发布的根系统。已有系统是约束，HTML 不提出导出；根系统缺席时的导出见第 5.5 节（`gen-design-system-policy.ts:134–157`；`gen-design-html-policy.ts:121–123`）

**旧原型或 HTML 成品**

- **来源：** 用户选定的旧原型或此前 `/design-html` 成品
- **正式读取的结果：** 先读实际完整源码；若选定已发布成品，还执行 `bun ${PARAX_ROOT}/bin/parax-design.ts finalized read "<exact-design-dir>"`，返回 `{designDir,metadata,content}`。
  `finalized list` 虽严格读取每个候选，**列候选不等于模型已选定并分析内容**。用户直接提供的原型不强制有 metadata
- **生成前怎样使用：** evolve 改动前理解旧源码、保留用户修改；历史 Plan/图只在本次实际读取并继续采用时才沿用。保存并重新读取新的 `finalized.*` 和十字段 `finalized.json`（`gen-design-html-policy.ts:37–40,52–54,136–139`；
  `lib/design-finalized.ts:147–233`）。`finalized write` 校验来源文件及元数据形状；`source_plan` 检查和 `source_mockup` 图片检查不能证明页面真的按 Plan 或图片生成

**用户提供的图片或描述**

- **来源：** 用户直接提供的 PNG 或自由描述
- **正式读取的结果：** 读取选中 PNG 的真实像素，或消费用户的实际文字；不伪造批准或 Plan 读取
- **生成前怎样使用：** 生成前分析输入，只用既有 mode/十字段元数据记录实际来源；未使用的来源写 null（第 4.1.2 节；`gen-design-html-policy.ts:51–52,123–131`）

### 3.1.2 `/design-review`：读取参考、审查运行页面与报告

**正式 Plan 与批准图**

- **来源：** 正式 Plan 和 `/plan-design-review`／`/design-shotgun` 写入的 Approved Mockups，**仅当明确选定 Plan**
- **正式读取的结果：** 使用上文同一次 `read-published` 的完整返回；按实际 `screen` 和被审页面选择适用行，另读该行准确 PNG 像素，并使用 `direction/notes`。现有 `gen-design-review-policy.ts:17–19` 和 `intake-and-browser.md.tmpl:9–11` 已写出这一读取；
  `PLAN_SNAPSHOT` 由这一次读取产生，共享 `gen-design-system-policy.ts:147–150` 只消费它
- **审查时怎样使用：** Setup 阶段、`audit report-create` 之前取快照并判断图片是否适用；页面审查及最终核验时，将图中可观察约束与**真实浏览器截图**比较。图片不是截图，不靠文件名推断适用性，独立审查也不强制选 Plan。
  报告 `Scope/References` 只记实际读过的 Plan/图片，观察正文对应截图并写明比较限制（`gen-design-review-policy.ts:44–57,104–109,172–174`）

**目录批准图**

- **来源：** 明确选定且适用于被审页面的 `/design-shotgun` 或 `/design-consultation` 目录当前批准
- **正式读取的结果：** 与上文相同，先 `approval read` 获取五字段，**另读**准确变体 PNG 的像素。现有 `gen-design-review-policy.ts:19–20` 和 `intake-and-browser.md.tmpl:11–12` 已写出这一读取；不能用它静默替换 Plan 所选图片
- **审查时怎样使用：** 实际页面视觉审查时，以已选图片和反馈作为对照；报告写真实图片路径、相关截图及具体观察，不宣称图片自动获批或已完成可执行比较（`intake-and-browser.md.tmpl:9–14`；`gen-design-review-policy.ts:172–174`）

**项目根 DESIGN.md**

- **来源：** 已发布的项目根 `DESIGN.md` 与已选 Plan 的设计文字
- **正式读取的结果：** `system check` 返回 canonical 状态的 `content` 和八个 `sections`，合法缺席返回 missing，损坏则报错；若选 Plan，其 `proposedDesign/approvedDesignDirection` 必须来自同一次 Plan 快照
- **审查时怎样使用：** Setup 时读取，在 Phase 2 页面系统提取及 Phase 3–5 一致性判断中作为任务约束，对照对象仍是**运行页面**。Phase 2 仍从页面提取系统，不用根系统或 Plan 文字替代观察；Phase 2 提出保存为 DESIGN.md，用户接受即写入（第 5.5 节；`gen-design-system-policy.ts:106–129`；
  `skills/design-review/sections/audit-and-fix.md.tmpl:3–9`）

**HTML 成品**

- **来源：** 明确选定的 `/design-html` 成品
- **正式读取的结果：** `finalized list` 只用于发现候选；`finalized read "<exact-design-dir>"` 返回完整 `metadata` 和实际 `content`（`lib/design-finalized.ts:147–169`；`gen-design-review-policy.ts:20–26`）
- **审查时怎样使用：** 仅在用户要求使用原型参考时于审查准备阶段读取源码，用于理解运行页面；**不能**把源码当浏览器截图或新批准的目标图。gstack 的标准 Review Setup 不会自动搜索旧 HTML；现有 ParaX policy 也不默认搜索（`gen-design-review-policy.ts:16–17`）。
  未选择时不主动找原型，报告 References 只列实际读过的文件（`intake-and-browser.md.tmpl:9–16`；`gen-design-review-policy.ts:44–50`）

**旧审查基线**

- **来源：** Regression 模式明确选定的**上次**审查基线（`lib/design-audit.ts:686–709`）
- **正式读取的结果：** `audit baseline-read "<selected-old-baseline.json>"` 返回 `date`、`url`、`designScore`、`aiSlopScore`、十类 `categoryGrades` 和每项含 `id/title/impact/category` 的 `findings`
- **审查时怎样使用：** 在**本轮** `baseline-write` 之前读取，用旧问题内容和等级对比当前页面证据，再写 Regression 结果和本轮基线。不同报告同名 FINDING-NNN 不自动等同；reader 成功也不证明做过差异分析（`gen-design-review-policy.ts:58–64,135–145`；第 4.3 节）

`audit report-create` 只检查 `Scope/References` 是实际存在的准确绝对文件路径（`lib/design-audit.ts:458–478`），**不会**替模型读取文件。HTML 的 finalized writer/readback 与 Review 的报告/基线 writer 检查结构和文件，也**不会**保证模型理解来源或比较了正确页面。两个消费者都要区分五层证据：正式 producer/reader 存在；
生成的 Skill 散文要求调用；实际调用返回完整数据；模型在具体判断中使用正文和像素；浏览器证据及获准后的真实模型执行确认结果。当前代码只证实前两层和部分模板调用，不能冒充后三层。第 6.6、8.1、9.7 节规定缺失的消费步骤；不改上游 writer，不加身份、hash 或兼容层，也不扩到后续 Skill。

## 4. 正式产物保存在哪里、包含什么

以下是本轮对齐目标。目录和字段来自上游；固定项目位置、准确读取已选 Plan/批准图、TypeScript 读写、Codex 图片后端和宿主差异遵守已确认 ParaX 合同。**没有明确指定来源时怎样发现并选中来源**是第 4.4 节单列的当前行为差异，不把它混进“准确读取已选来源”，也不把当前实现自动当成已批准目标。

### 4.1 HTML 成品

依据 gstack `design-html/SKILL.md.tmpl:258–264,406–421`：

```text
~/.gstack/projects/<slug>/designs/<screen-name>-YYYYMMDD/finalized.html
~/.gstack/projects/<slug>/designs/<screen-name>-YYYYMMDD/finalized.[tsx|svelte|vue]
~/.gstack/projects/<slug>/designs/<screen-name>-YYYYMMDD/finalized.json
```

对应 ParaX 的目录根使用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/`。元数据十字段原文：

```json
{
  "source_mockup": "<approved variant PNG path or null>",
  "source_plan": "<plan path or null>",
  "mode": "<approved-mockup|plan-driven|freeform|evolve>",
  "html_file": "<path to finalized.html or component file>",
  "pretext_tier": "<selected tier>",
  "framework": "<vanilla|react|svelte|vue>",
  "iterations": "<number of refinement iterations>",
  "date": "<ISO 8601>",
  "screen": "<screen name>",
  "branch": "<current branch>"
}
```

上例为字段说明，不是可直接发布的数据：实际 iterations 是数值，缺图片/Plan 的值是 JSON null。`source_plan` 在 ParaX 指正式需求 Plan，不复制 CEO 概念；一并读取的 Plan Direction 只作约束，不写入十字段。

十字段由改造后的 `lib/design-finalized.ts` writer 写入、同库 reader 完整重新读取；入口复用 `bin/parax-design.ts` 的 finalized 命令族，不新建另一套发布服务。

`mode` 和 `framework` 使用上游明列值；`pretext_tier` 保存本次实际选择的上游排版类型（Simple layout、Card/grid、Chat/messaging、Content-heavy 或 Complex editorial），不另造档位编号。

现有生成文本和 writer 已使用上游 Step 2 的五种排版类型（`gen-design-html-policy.ts:75–78`、`lib/design-finalized.ts:15`），DOM 和 Canvas 只是渲染方式，不当作排版类型。`iterations` 记录首次生成之后的反馈修改轮数。日期、当前分支、固定文件名和实际输出路径由生产代码取得，模型不能填造；目录日期用本地日期，与 PDR 设计目录的 `$(date +%Y%m%d)` 相同，不在任何分支上时 `branch` 写 `HEAD`，与 /plan 合同第十一节相同（现有 `lib/design-finalized.ts:136` 用 UTC 日期，`bin/parax-design.ts:611–615` 遇到空分支时报错，待改代码）；模型提供来源选择和设计内容，代码校验对应字段的形状。

`source_mockup` / `source_plan` 保存本次实际消费的准确路径，确实没有时为 null；`html_file` 必须指向本次实际写入的文件，reader 同时取得实际成品内容供 evolve 或页面对照使用。目录、screen/date、扩展名与 framework 的对应由代码按第 4.1.1 节核查，不依赖 session、runId 或来源摘要链。自带 PNG 和已有原型按第 4.1.2 节进入上游现有流程，不新增 mode 或 metadata 字段。

evolve 先完整读用户选定的实际页面；选定的是已发布成品时，同时严格读取其 metadata。用户直接提供的原型不要求它必须有 metadata 才能使用，具体来源记录见第 4.1.2 节。保留用户修改，再局部修改本次准确输出并回写同一十字段结构。取消旧“任何不同输出都必须新建 run”的前置，不增设历史快照、来源副本或版本链。默认发现时仅在 Case A 同时存在批准图和旧成品才展示 evolve / start fresh；用户明确指定旧成品作输入时也可读准并修改它。只有旧成品而无 Plan/批准记录/变体时，上游落入 Case C，不自动把旧成品当作 evolve 输入；用户明确指定旧成品时仍按实际源码和元数据读取。用户选择结束不覆盖，选择新生成或修改只作用于已确认目标。

### 4.1.1 文件格式与语言

上游 `design-html/SKILL.md.tmpl:204–223` 给出框架及 TS/JS 选择，`:263–264` 没有穷举 React JS 的扩展名。下表是实现该选择所需的文件格式对应，不是新增框架或业务，也不声称上游原文明列了 `.jsx`。

| 框架 | 语言选择 | 输出文件 | reader 检查 |
|---|---|---|---|
| vanilla | 不增加组件语言提问 | finalized.html | framework 为 vanilla；读取实际 HTML；按既有 inliner 消费 audited bundle |
| react | TypeScript / JavaScript | finalized.tsx / finalized.jsx | framework 为 react；扩展名与本次选择一致；读取实际组件源码 |
| svelte | TypeScript / JavaScript | finalized.svelte | TS 使用对应的 script lang；JS 不混入 TS 语法；读取实际组件源码 |
| vue | TypeScript / JavaScript | finalized.vue | TS 使用对应的 script lang；JS 不混入 TS 语法；读取实际组件源码 |

`html_file` 记录表中实际成品的准确路径；组件语言保留在实际代码，不给 finalized.json 新增 language 或 outputType 字段。TS writer/reader 检查目录、文件名、framework 和实际文件；本 Skill 不编译或渲染组件（第 5.3 节），不能把 reader 读到文件说成组件已能运行。保存、重新读取、列表、evolve、Copy 和 Review 可选参考都消费同一对应关系，不能只给 writer 增加 `.jsx` 而漏掉 reader 或生成散文。

### 4.1.2 输入来源映射

上游 `:91–107` 是批准图与 evolve，`:109–129` 是 Plan/候选及用户提供 PNG，`:131–152` 是描述与四种 mode。输入流程保持原样；下面只明确这些已有输入如何填原十字段。模式表示本次生成方式，不另立批准身份。

| 实际输入及操作 | 模式（mode） | 图片来源（source_mockup） | Plan 来源（source_plan） |
|---|---|---|---|
| 从已选批准图生成 | approved-mockup | 实际读取的准确 PNG；正式 Plan 有明确路径时遵守第 3 节 | 实际读取的正式 Plan；没有则 null |
| 用户直接提供并选定 PNG 作为参考 | approved-mockup | 用户给出且实际读取的 PNG；不伪造 approved.json | 实际一并消费的正式 Plan；没有则 null |
| 没有选定视觉参考，直接从 Plan 生成 | plan-driven | null；看过未选候选不等于采用为参考 | 实际读取的正式 Plan |
| 从用户描述直接生成 | freeform | null | null；若已选 Plan 作为生成依据，则使用上一行 |
| 修改用户选定的已发布页面或直接提供的原型 | evolve | 本次实际沿用并读取的参考图；没有或来源未知则 null | 本次实际沿用并读取的正式 Plan；没有或来源未知则 null |

用户自带图使用现有 `approved-mockup` 值，是“以用户选定参考图生成”的字段映射，不宣称该图通过了 PDR，也不创建批准记录。原型 evolve 必须先读实际源码/内容并保留用户改动；有选定的 finalized.json 就走严格 reader，按已知准确路径读取本次继续采用的参考；直接提供原型不要求先补旧 session 或伪造 metadata。已选 metadata 读取失败不能降级成“没有 metadata”。旧页面内容继续采用不等于它的历史 Plan/图片已被本次读取，未知来源不能从文件名推测。

Start fresh 从当前实际选择的 PNG、Plan 或描述重新确定前三种 mode，不沿用 evolve 标签；Iterate more 是同次生成的反馈循环，只增加实际 refinement 次数，不每轮改为 evolve。新调用选择修改既有成品才是 evolve，该次 iterations 从本次实际反馈修改计，不累加猜测的历史轮数。模型输入描述和原型路径在执行阶段实际消费，不为保留它们给十字段扩展 input、prototype 或历史身份。

### 4.2 设计审查产物

依据 gstack `design-review/SKILL.md.tmpl:95–135,261–284`：

```text
~/.gstack/projects/<slug>/designs/design-audit-YYYYMMDD/
  design-audit-<domain>.md
  design-baseline.json
  screenshots/
    first-impression.png
    <page>-annotated.png
    <page>-mobile.png
    <page>-tablet.png
    <page>-desktop.png
    finding-001-before.png
    finding-001-target.png
    finding-001-after.png
```

目标图是可选产物，不要求每项 finding 必须生图。上游还要求 project index summary：

```text
~/.gstack/projects/<slug>/<user>-<branch>-design-audit-<datetime>.md
```

该摘要是一行审查结果加完整报告路径，不是第二份完整报告。ParaX 同样保存在项目 slug 目录根部，不与 `designs/design-audit-YYYYMMDD/` 中的主报告混淆。现有 `lib/design-audit.ts:797–798` 的秒级索引命名遇同秒再次 finalize 会覆盖旧索引；索引只是一行摘要指针，不能据此断言它为每轮保留了独立记录。该索引不承担未经确认的 TODO 身份规则。上游同日复用 `design-audit-YYYYMMDD` 目录，同一 domain 的主报告仍指向同一个 `design-audit-<domain>.md`；按已确认的同日覆盖要求，本轮完整报告替换同一路径的旧报告，不另建每轮副本；索引的 datetime 不是独立历史报告。固定截图路径再次拍摄会写到同名文件；同日不同 domain 也共用日期目录中的截图目录和 `design-baseline.json`。这只说明上游路径和浏览器实际写文件的行为，未运行真实 gstack 重复审查 E2E。ParaX 对齐时不新增每次审查的时间目录、版本表或历史备份；现有 `report-create` 遇到同日同 domain 的旧报告时先严格读取，再用本轮 Scope 整份覆盖（`lib/design-audit.ts:592–614`），旧 finding 和评分不会留下。日期目录用本地日期，与 gstack 的 `$(date +%Y%m%d)` 相同（`design-review/SKILL.md.tmpl:95–101`；现有 `lib/design-audit.ts:594` 用 UTC，待改代码）。不同 domain 的主报告各用其准确文件名，但共享截图和 baseline 不能被当作两份独立历史。用户段复用 `bin/parax-slug.ts` 的 slugify，分支段复用 sanitizeBranch，与 `bin/parax-plan.ts:432–445` 的 `YYYYMMDD-HHMMSS` 命名样式相同；按 /plan 合同第十一节，用户段取系统登录名，不在任何分支上时分支按 `HEAD`，时间用本地时间（现有 `bin/parax-design.ts:646–651` 取 `git config user.name`，中文名会被清理成 unknown，`lib/design-audit.ts:797` 用 UTC，待改代码）。该样式不保证同秒两次收尾时索引路径不同。

主报告和截图目录遵循主 Skill 的 project designs 位置。共享 methodology 的 `.gstack/design-reports/` 不搬入 ParaX；这是固定 slug 目录合同已有决定，不是新的待选项。报告中的 domain 从实际目标 URL 取得，不能把查询参数、认证信息或整段 URL 拼进文件名。

报告逐问题补充 Fix Status（verified / best-effort / reverted / deferred）、Commit SHA（实际有时）、Files Changed、Before/After screenshots；汇总总 findings、verified/best-effort/reverted 数量、deferred、Design/AI Slop baseline→final，以及 PR summary 一行。这些有上游原文。

共享 methodology `scripts/resolvers/design.ts:439–447` 还要求每个 finding 至少一张截图、随发现逐项写报告，以及包含 3–5 个高影响且少于 30 分钟的修复建议的 `Quick Wins` 节。不能漏掉这些业务内容，也不能据此声称上游已经提供一套完整、严格的 Markdown writer schema。

### 4.3 回归基线

依据 gstack `scripts/resolvers/design.ts:372–381,415–420`：

```json
{
  "date": "YYYY-MM-DD",
  "url": "<target>",
  "designScore": "B",
  "aiSlopScore": "C",
  "categoryGrades": {"hierarchy": "A", "typography": "B"},
  "findings": [
    {"id": "FINDING-001", "title": "...", "impact": "high", "category": "typography"}
  ]
}
```

categoryGrades 示例省略了其他维度，不是宣称只允许两个键。六个顶层字段和 findings 内四字段按上游保留；不新增 version、身份摘要或额外状态文件。categoryGrades 记录十个技术维度的等级，评分理由留在报告；上游没有完整列出所有键名和等级换算规则。十维度的本地键名对应在第 4.6 节固定，只是现有维度的 TS 表示；不增加维度或 TS 算分器。

baseline 在 Phase 6 记录本轮修复前审查，随后用于本轮 final audit 的前后比较及下次 regression。最终修复结果写入主报告，不默默把修复前 baseline 改成修复后成绩。Regression 消费用户指定或通过现有来源确认选定的准确旧 baseline；发现候选不等于自动选最新。完成当前页面审查后，在 Phase 6 写入当前 baseline 之前完整读取选定旧文件，核对其目标 URL，生成各类差异、新增问题和已解决问题，再写本轮 baseline。同日复审的旧基线若与本轮写入目标同路，先完整读取并用于比较，再由现有 writer 更新固定文件并回读；没有独立旧版本可事后追回。同日其他 domain 留下的基线若 URL 不符，不得当成当前页面的旧基线。这只是现有“准确来源 + 读取后更新”的接线，不新增历史库、备份、持久快照或一套恢复状态。没有可比较的旧数据不能声称完成回归比较，也不伪造旧分数。

清理前的 ParaX 未接 `design-baseline.json`；现有 `gen-design-review-policy.ts:58–64,135–145` 已给出选定旧 baseline 的读取和本轮写入命令，`lib/design-audit.ts:686–737` 已提供 reader/writer；baseline 的 `date` 用本地日期，与 gstack 写入的 YYYY-MM-DD 相同（现有 `:722` 用 UTC，待改代码）。这证明生产入口已接上读写命令，不证明 Regression 模式真实完成旧/新页面问题比较；其覆盖范围与第 6.6 节的差距须继续核对。

### 4.4 哪些差异已确定，默认来源怎样处理

**Review 主模板 `:95–135,261–271` 与 methodology `:362–370`**

- **对齐方式：** 主报告在 slug/designs 下；索引在 slug 根；不保留 Local/Shared 双位置
- **限制：** 目录适配已经确定，不再等用户选择

**HTML `:62–152` 自动发现四类来源，再按 Case A/B/C 处理**

- **已确定的行为：** 没有用户指定的准确来源、也没有当前流程带入的准确 Plan 时，正式 Plan 按第 3.1 节的规范文件名规则选择并核对目标；批准记录、未批准变体图和旧成品分别发现最近文件，另看项目根 `DESIGN.md`。有批准记录，先读批准图和反馈，Plan 只提供适用的设计上下文；没有批准记录但有 Plan 或变体，实际读取后进入 Case B，询问先做 Shotgun、从 Plan 生成或提供 PNG；Plan、批准记录、变体都没有则进入 Case C，询问先做设计工作或直接描述。**只有 Case A 同时发现旧成品时**才问 Evolve / Start fresh；仅有旧成品而没有前三类来源不会触发该询问。不把“列全部候选请用户选”作为默认第一步（gstack `design-html/SKILL.md.tmpl:62–152`）；使用正式 Plan 时另读 Plan Direction，对应上游最新 CEO plan（第 5.3 节）
- **ParaX 的准确读取：** 正式 Plan 的默认选择沿用当前分支最新规范文件名、目标核对及必要时展示候选的既定规则（`gen-plan-selection-policy.ts:35–131`）；不改 `/plan-design-review` 的 Plan 或历史批准图选择。找到来源后，Plan 用 `read-published`，目录当前批准用 `approval read` 再看准确 PNG，正式 Plan 的 Approved Mockups 用 Plan 行的准确 PNG，旧成品读实际源码。`approval list`、`finalized list` 按目录名排序（`bin/parax-design.ts:472–481`、`lib/design-finalized.ts:222–233`），HTML 生成文本因此要求查看各自 `approved.json`、`finalized.*` 的实际修改时间，不拿列表顺序当最近（`gen-design-html-policy.ts:26–29`）；未批准变体按修改时间列出（`:19–24`）；没有准确的非 Plan 来源时，主模板加载 `PLAN_SELECTION_POLICY:standalone`（`skills/design-html/SKILL.md.tmpl:35–39`）。以上是 3770ea36 的现有实现
- **边界及处理：** 各来源独立发现，不保证属于同一页面或任务：页面 A 的正式 Plan 与页面 B 的批准图可能同时入选。展示已发现的准确路径及页面/目标，适用性不清或冲突时请用户确定本次使用哪项，未确认前不合并、不发布；已指定的准确 Plan/图片绝不被目录当前批准替换。上游 Case B 在只有未批准变体、没有 Plan 时仍列“直接从 Plan 生成”，但没有可读 Plan 就不能执行 plan-driven；只能说明这项选择缺 Plan 无法执行，并沿上游已有的“先做 Shotgun”或“用户提供 PNG”路径继续；已有变体可供用户查看，不自动视作批准图或生成依据。只有旧成品时上游落入 Case C，不自动演进；用户明确选择旧成品后才按 evolve 读它。上述均使用现有准确来源确认及 Case 分支，不增自动筛选器、回退、身份或历史副本。

**Review `:36–104` 标准 Setup 不查旧 HTML 或批准图**

- **对齐方式：** 现有 policy 已不默认搜索旧 HTML，只读用户选定的参考（`gen-design-review-policy.ts:16–26`、`intake-and-browser.md.tmpl:9–16`）
- **限制：** 按上游以运行页面为主体：没有要求原型参考时不主动询问旧 HTML；选定 Plan、批准图或成品作参考时才用正式 reader 与真实内容。不能把可选参考升格为默认入口步骤

**HTML `:217–219,263–264` 的语言选择与文件名**

- **对齐方式：** 保留 TS/JS 选择、Vanilla/React/Svelte/Vue 交付
- **限制：** React JS 使用 finalized.jsx，见第 4.1.1 节；这是语言选项的技术落地，不冒称上游已列该文件名

**HTML `:272` 的四个断点与 `:326–345` 的三宽截图**

- **对齐方式：** 生成时按 375/768/1024/1440 四个断点调整布局（`:272`）；验证截图与 gstack 相同，只拍 375、768、1440 三宽（`:328–335`），用现有 `parax-browser.ts responsive --widths "375,768,1440"`。现有实现拍四宽（`gen-design-html-policy.ts:108–112`、`skills/design-html/sections/preview-and-finalize.md.tmpl:9`），待改代码
- **限制：** 三张截图都要实际读取后再判断；浏览器不可用或输出是框架组件时按第 5.3 节跳过并说明，不能说已验证

**HTML `:233–246` 的 vendored/CDN；当前固定 Pretext 0.0.8**

- **对齐方式：** 复用 audited 离线 bundle 和真实 API，不增加网络 fallback。ParaX 运行时总是带审计过的 `assets/pretext/pretext.js`（`bin/parax-design-html.ts:23`、`lib/pretext-artifact.ts:31–49`），gstack 的 `VENDOR_MISSING` 情况在这里不会出现；框架输出安装固定的 `0.0.8`，因为 patterns 按这个版本的真实接口写
- **限制：** 上游 patterns 中的错误 API 形状不照抄

**`design.ts:384–413` 的等级和权重**

- **对齐方式：** 保留模型评分依据、十类权重及两项总评分
- **限制：** 不创造机器精确算分、半档舍入或新评分门

**HTML `:387–404`、Review `:312` 的系统导出**

- **对齐方式：** 两入口保留。HTML 只在根 DESIGN.md 不存在时于保存阶段提出 Create / Skip（`:387–404`），Review 在 Phase 2 提取页面系统后提出保存（`scripts/resolvers/design.ts:140`、`design-review/SKILL.md.tmpl:312`）；用户选 Create 或接受保存就是这次的文字批准，整理现有结构化语义输入交 canonical writer 写入，严格回读后展示写入结果，不另加全文确认或差异确认
- **限制：** 不绑旧 Plan-review/Consultation run；writer 保留原有 Decisions Log 并追加本次决定

**Review `:189–216` 的提交及复测**

- **对齐方式：** 每问题一次 commit，然后真实浏览器复测；退化时按授权 revert
- **限制：** 旧 ParaX 相反顺序不是已确认适配；不靠助手偏好保留

### 4.5 产物由谁写、何时读

下面逐项写目标生产、读取和使用顺序：finalized、audit 报告、baseline 和索引的 TS writer/reader 已在当前工作树接入 CLI；其他行仍有尚未接通的调用或尚未证明的实际消费。第 6.5、6.6 节分别列现状与缺口。正式 Plan、设计成品和报告复用现有 CLI/库边界；Design Review 自身的 TODO 收尾见第 3.1 节；正式结构不交给 Shell 拼接。

**已发布的正式 Plan**

- **保存位置：** 原合同正式路径、完整快照、Approved Mockups 四列
- **谁写、谁读：** 既有 Plan/PDR writer；
  两消费者选定 Plan 时用 `parax-plan.ts read-published` 一次取 `body/planBase/failureModes/implementationTasks/caseReport/approvedMockups/proposedDesign/approvedDesignDirection`，并单独读适用行的 PNG
- **何时使用：** HTML 输入分析前；Review 仅在选择 Plan 时于报告创建/页面审查前读
- **要核对什么：** 完整快照和实际像素进入本次判断；Plan 不被修改；路径/格式检查不算语义消费

**Plan Direction**

- **保存位置：** `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/plan-directions/`，结构见 plan-review 合同第六节
- **谁写、谁读：** `/plan-review` 的 Expansion 类模式写；HTML 用现有 `parax-plan-direction.ts latest` 取当前 Repo、Branch 最新的一份，再用 `read "<exact-path>"` 读全文
- **何时使用：** HTML 本次使用正式 Plan 时，在输入分析前读取（第 5.3 节）；Review 不读
- **要核对什么：** 只用 Vision、Accepted Scope 和对应理由；`latest` 返回 none 时照常继续，命令失败时报告实际错误，不当作没有；不写入十字段

**批准记录与图片**

- **保存位置：** designs/<screen>-YYYYMMDD/，approved.json 原五字段；正式 Plan 另持有准确图片路径和约束
- **谁写、谁读：** 选择目录当前批准时用 `approval read` 的五字段再读准确 PNG；选择 Plan 记录时用 `read-published` 的准确行再读该 PNG
- **何时使用：** HTML 生成前分析；Review 对实际页面作适用图片对照时读取
- **要核对什么：** 不把 Plan 引用替换为目录新批准图，也不要求二者仍相同；批准 reader 校验 PNG 不等于模型看到像素

**项目根 DESIGN.md**

- **保存位置：** 项目根；既有 canonical 节点与 Decisions Log
- **谁写、谁读：** `system check/render/write` → `lib/design-system-artifact.ts`；canonical 返回完整 `content/sections`，合法缺席返回 missing
- **何时使用：** 两入口 Setup/Input Detection 先读；Review Phase 2 另从页面提取；用户接受导出后按第 5.5 节写
- **要核对什么：** 全文用于生成/审查判断；损坏不作缺席；导出时用户接受即写入，写后严格重新读取并展示

**HTML 或组件成品**

- **保存位置：** `designs/<screen>-YYYYMMDD/finalized.*`
- **谁写、谁读：** 模型提供代码；现有 finalized 入口的 TS 交付读写适配
- **何时使用：** 生成、局部迭代、浏览器预览、evolve、明确选择后的复制
- **要核对什么：** 实际代码、Pretext 调用、真实页面；不得只验文件存在

**成品元数据 finalized.json**

- **保存位置：** 与成品同目录；第 4.1 节十字段
- **谁写、谁读：** 当前 `lib/design-finalized.ts` 和 finalized CLI 的 writer/read/list
- **何时使用：** 保存后立即读；evolve 和选定 HTML 作为参考时读
- **要核对什么：** writer→reader→consumer；无 session 前置；准确成品路径与实际内容

**审查截图**

- **保存位置：** `designs/design-audit-YYYYMMDD/screenshots/`；第 4.2 节命名
- **谁写、谁读：** 真实 Browser 生产；现有截图记录能力核对实际文件
- **何时使用：** 每次截图后展示；逐 finding、修复前后、最终审查引用
- **要核对什么：** 报告所属 domain、页/状态/宽度/实际图片与工具结果对应，不覆盖另一报告或既有 finding 的证据

**可选目标图**

- **保存位置：** 同 screenshots，finding-NNN-target.png
- **谁写、谁读：** 既有 Codex `$imagegen` 入口
- **何时使用：** 非平凡修复前生成；after 时同目标对比
- **要核对什么：** 原始图片工具结果和实际像素；跳过不能写已生图

**审查主报告**

- **保存位置：** 日期目录内 design-audit-<domain>.md；第 4.2 节业务内容
- **谁写、谁读：** 当前 `lib/design-audit.ts` 的报告写入/重新读取；固定 Markdown 节点和逐 finding 定位见第 4.6、7.3 节
- **何时使用：** 审查时逐 finding 写，Phase 10 补最终结果；同日同 domain 的主报告路径按 gstack 日期目录规则复用，现有 report-create 先严格读旧报告再用本轮 Scope 覆盖（`lib/design-audit.ts:592–614`）；索引指向该主报告
- **要核对什么：** 同一次审查内逐项更新不丢已写证据；同日重审不能把旧 finding/评分冒充本轮结论，截图/提交/数量须是本轮事实；hash 不代替业务断言

**回归基线 design-baseline.json**

- **保存位置：** 同日期目录；第 4.3 节六字段及 finding 四字段
- **谁写、谁读：** 当前 Review 产物库已有的 TS writer/reader，不另建子系统
- **何时使用：** Phase 6 生产；Regression 在覆盖同日目标前读已选旧基线并核对 URL、完成比较；不同 domain 同日不共享同一业务基线
- **要核对什么：** JSON shape、旧/新数据隔离、比较实际使用旧值

**项目索引摘要**

- **保存位置：** slug 根的 user-branch-design-audit-datetime.md
- **谁写、谁读：** 当前 Review 收尾 writer 按既有命名片段写入、重新读取；用户段、分支和时间按第 4.2 节改
- **何时使用：** Phase 10；供项目摘要检索并指回主报告，不要求现在改下游
- **要核对什么：** 一行摘要、准确报告路径、指向实际报告；当前同秒收尾会覆盖先前索引，不能把它当每轮独立的记录

**项目根 TODOS.md**

- **保存位置：** 项目根；沿原有 Markdown 条目格式必要更新
- **谁写、谁读：** Design Review 直接读取和修改项目根已有 Markdown，写后回读实际 `TODOS.md`，不调用 TODO 专用命令（现有 `skills/design-review/sections/report-and-followup.md.tmpl:22–28`）；不能仅凭调用意图报告完成
- **何时使用：** Phase 11；报告严格回读后，仅在已有 `TODOS.md` 时直接新增延期问题并标记确实已修复的既有条目，不逐项询问 Add/Skip。不拿同日复用的报告路径或 finding 编号充当条目身份
- **要核对什么：** 对应条目更新；无关条目保留；没有文件不擅自开新 TODO 业务

**获准的测试准备**

- **保存位置：** 业务项目原生态配置/测试文件、TESTING.md、CLAUDE.md Testing 节及获准创建的缺失 CI workflow
- **谁写、谁读：** 第 5.7 节按现状和实际生态最小修改并重新读取
- **何时使用：** Review Setup 准备；JS 修复消费；拒绝初始化按下一行的项目标记跨次保留
- **要核对什么：** 不重复 bootstrap，不覆盖已有文档/CI，不静默删失败；不得把持久拒绝改成只跳过本次

**测试初始化拒绝标记**

- **保存位置：** `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/no-test-bootstrap`
- **谁写、谁读：** TS 按既有项目路径检查/创建存在性标记；没有 JSON 字段
- **何时使用：** 没有现成测试基础时先检查；两个拒绝入口写同一文件，下次跳过初始化；删除后可重新选择
- **要核对什么：** 跨次读取及既有测试优先；沿用上游标记机制，只适配目录；现有 `parax-design.ts audit bootstrap-status/bootstrap-decline`（`bin/parax-design.ts:619–621`、`lib/design-audit.ts:813`）已接到 intake（`skills/design-review/sections/intake-and-browser.md.tmpl:35–37`）

**独立设计核对记录（JSONL）**

- **保存位置：** 既有分支 Review ledger 的 `design-outside-voices` 记录
- **谁写、谁读：** `parax-review-log.ts write-design-outside-voices` 及严格重新读取
- **何时使用：** 独立源码核对结束、问题分类前；不消费最终修复分类
- **要核对什么：** status/source 来自实际复核，ts/commit 由 writer 取得；有正式 Plan 才传准确路径

现有 audit.json、截图登记和内部检查按实际职责分别核对：实际图片读取和必要路径检查可复用；旧 ID、摘要校验和使用前的强制条件不能仅因写在共享文件里就保留。第 6.4 节区分新链移除与范围外代码保留。新入口不要求 CASE，也不要求额外 dependencies.json 才能读取十字段 HTML metadata；未迁移下游不在此表内承诺适配成功。

### 4.6 Review 报告写什么、怎样更新

报告内容继续按 gstack，而不是另拟一套审查业务。上游只规定部分标题和字段，没有完整 Markdown schema；本节将其已有内容落实为 TS 的固定定位规则。每个节点的来源列在下面，不新增报告副本、报告 JSON、版本表、完成状态文件或通用文档框架。主报告只有第 4.2 节那一个 Markdown 文件，固定标题/字段名用英文，观察、理由、建议与用户内容按用户语言保存。

| 固定节点 | 上游已有内容 | 写入时机与 reader 消费者 |
|---|---|---|
| # Design Audit / ## Scope | 主模板 Setup 的 URL、scope、depth、参考来源和实际覆盖限制 | Setup 建立报告；后续阶段读准确目标与范围，不把认证内容写进报告 |
| ## First Impression | methodology Phase 1 的用途、第一印象、前三项注意点和简短结论 | Phase 1；后续对照第一印象与最终结果 |
| ## Inferred Design System | Phase 2 明列的提取系统 | Phase 2；系统导出提案与后续一致性审查读取 |
| ## Interaction Flows | Phase 4 的真实流程、反馈、恢复及阻力判断 | Phase 4；问题分类/修复读取对应流程证据 |
| ## Cross-Page Consistency | Phase 5 的导航、页脚、同类组件、语气和间距 | Phase 5；问题分类/最终复查读取 |
| ## Findings | Phase 3–5 的问题及上游 FINDING-NNN；独立源码核对合并的实际问题 | 发现时逐项写；问题分类、fix、final audit 按 ID 更新同一项 |
| ## Scores | Phase 6 十类等级/权重、Design Score 和 AI Slop Score 及理由 | Phase 6 写 baseline；Phase 9 写 final，不改修复前值 |
| ## Regression | methodology Regression Output 的分类差异、新增和解决问题 | 有已选可比较旧 baseline 时写；使用第 4.3 节的先读后写顺序 |
| ## Quick Wins | methodology Important Rules 的 Quick Wins | Phase 6 写实际高影响、预计少于 30 分钟的建议；不能为凑 3–5 条造问题 |
| ## Summary | 主模板 Phase 10 明列的总数、各修复结果、deferred、两类分数变化 | Phase 10；索引消费同一份真实结果 |
| ## PR Summary | 主模板 Phase 10 的一行 PR 摘要 | Phase 10；从同一份问题结果与分数生成，不另外估数 |

`Scope` 用固定标签 `URL`、`Mode`、`Pages`、`References`、`Limitations` 记录已确定的输入与覆盖事实；References 只列实际读过的 Plan、PNG、成品或根 DESIGN.md，不加来源身份。`report-create` 对 References 只验证准确绝对路径是实际文件（`lib/design-audit.ts:458–478`），不会替模型读取文件；
来源事实须由 Setup 的正式 reader 与 PNG/源码读取建立。页面观察和未覆盖事实写在对应阶段正文，不新增逐页状态表。Regression 不适用时不制造旧分数；阻塞或未执行的阶段只说明事实，不写已完成结论。

`Findings` 下每项以独立三级标题 `### FINDING-001` 定位，数字是本报告内的问题编号，不是新的跨报告身份。`Title` 是该项的语义字段，不把可变标题文本当更新键。每项固定字段如下：

| 字段或子节点 | 内容与来源 | 出现条件 |
|---|---|---|
| Title / Impact / Category | 与 baseline finding 的 title/impact/category 对应；影响为 high、medium、polish | 新问题写入时必需 |
| Page / Evidence | 实际页面 URL、至少一张真实相关截图链接；依据截图证据规则 | 新问题写入时必需；源码意见不能伪装成浏览器观察 |
| #### Observation / #### Recommendation | 观察、疑问或有理由的判断，以及具体改进；对应 Design Critique Format | 新问题写入时必需；不强制机翻上游句式 |
| Fix Status | verified、best-effort、reverted、deferred | 问题分类/修复后按真实结果补；尚未处理不预填成功 |
| Commit SHA / Files Changed | 本问题实际修改提交和文件；需要 JS 回归时记录实际 test commit | 实际有修改提交时写；没有时不编造 |
| Before / After | 本问题真实修复前后截图；不是目标图充当 after | 实际实施修复时写；复测失败保留真实失败证据 |
| #### Fix Result | 验证结论、限制、回退/延期原因和适用的目标图比较 | 有处置结果时写；reverted 保留回退事实并作为 deferred 工作跟进 |

字段标签使用 `- Label: value`；Evidence、Files Changed、Before/After 等多项值用该标签下的列表。标题、标签、边界由 writer 生成，模型提交字段内容；不要求模型自己拼一整块可执行的报告结构。未纳入页面证据的独立源码意见保留其真实 source/status、file:line 和核验限制，不伪造截图；合并为报告 finding 时补对应页面证据并说明证据能证明什么。

`Scores` 下固定 `### Headline Scores` 和 `### Category Grades`。前者表列为 `Score | Baseline | Final`，两行为 `Design Score`、`AI Slop Score`；后者表列为 `Category | Weight | Baseline | Final`，十类及权重对应第 5.2 节。Final 在最终审查前留空，不复制 Baseline 冒充复查；
评分理由和 AI slop 简短结论在该节正文保留。TS 只渲染、定位和校验数据形状，不负责推导半档分数。

baseline 的 categoryGrades 与 finding.category 共用如下十个本地键：`hierarchy`、`typography`、`spacing`、`color`、`interaction`、`responsive`、`content`、`aiSlop`、`motion`、`performance`。

它们依次对应 Visual Hierarchy、Typography、Spacing & Layout、Color & Contrast、Interaction States、Responsive、Content Quality、AI Slop、Motion、Performance Feel；这只是上游十维度的无歧义编码，不添加第十一类或新的评分等级。

报告表使用对应英文显示名称，reader 返回同一组键，baseline 从 Phase 6 实际评分及当时问题中取六字段，不从修复后 Summary 倒填。

`Regression` 的分类表固定为 `Category | Previous | Current | Change`，保留 `### New Findings` 与 `### Resolved Findings`；问题增减依据实际问题内容和页面核对，不能假定不同报告的 FINDING-001 指同一问题。旧数据缺失或无法比较时说明限制，不填“无退化”。不引入跨报告匹配 ID、摘要或历史库。

`Summary` 使用上游既有标签 `Total findings`、`Fixes applied`、`Deferred findings`、`Design score delta`、`AI slop score delta`；Fixes applied 分列 verified/best-effort/reverted。reverted 不计为已修好，需继续处理的条目按 deferred 跟进，统计总问题时每个 ID 只算一次。TS 从本轮已确认 finding 结果形成数字并用于一行 PR Summary 和索引；
不再把这些报告状态转换成第 6.3 节所述旧完整 Review 账本字段；best-effort 不冒称 verified，是否验证成功仍取实际证据，不由格式推断。

## 5. 两个流程怎样执行

### 5.1 Design HTML 流程

以下顺序来自 gstack 主模板全文，不把它改造成另一套自创工作流：

| 阶段 | 上游依据 | 数据与机制 |
|---|---|---|
| 准备与 UX 规则 | `design-html/SKILL.md.tmpl:32–52`、`design-html/sections/doctrine.md.tmpl:1` | 浏览器准备；实际消费 doctrine 中的 UX_PRINCIPLES，再进入输入识别。gstack `DESIGN_SETUP` 里的设计工具检查只服务 Step 1 的 `$D prompt`，ParaX 改为直接读图（第 5.3 节），不接这项检查 |
| 输入识别 | `design-html/SKILL.md.tmpl:56–152` | 区分批准图、Plan/候选、freeform、evolve，读取来源与设计系统 |
| 分析来源 | `:156–183` | 实际看图或读 Plan/描述，提取布局、颜色、字体、组件与约束 |
| 选择 Pretext 排版类型 | `:187–200` | 按内容排版需要选择策略，不只加载库不使用 |
| 识别框架 | `:204–223` | 检测项目后选择 HTML 或对应框架，再确定 TS/JS；文件格式按第 4.1.1 节 |
| 生成 | `:227–290` | 在此处消费 Pretext patterns、真实内容、tokens、字体就绪、响应式、语义和可访问性 |
| 本地预览 | `:294–320` | 在设计目录起只监听本机的预览服务并把地址告诉用户，起不了时直接打开文件；反馈循环结束后停掉本次启动的服务 |
| 截图与反馈修改 | `:324–379` | 拍 375/768/1440 三宽截图并逐张查看，检查文字溢出、布局塌陷和响应式错位，有问题先修再给用户看；再按 gstack 的反馈循环提问、局部修改、简短说明改动、重新截图，满 10 轮询问 |
| 保存与下一步 | `:383–431` | 可选设计系统导出、元数据、复制/继续迭代/结束选择；不能随意删其中业务 |

这是一条按实际来源贯通的链，不是每个来源都必须存在：输入识别交出本次页面和准确来源；正式 reader 与实际 PNG/源码读取交出设计正文及像素；分析结果交给 Pretext 类型、patterns 和真实 API 生成；浏览器的实际页面、三宽截图证据与反馈交给局部修改；用户确认的代码和来源交给 finalized writer，严格回读的成品才可用于 evolve 或被 Review 明确选为参考。任一步只列路径、只读元数据或只生成源码而未完成下一步，不得冒称整链已走通。当前缺失的生产接线见第 6.6、8.1 节。

旧 ParaX 的 run/session 前置已从 HTML 新入口移除，现用 `finalized prepare/write/read/list`；第 6.1 节只记录旧链，第 6.5 节记录现状，第 6.6 节列尚缺的阶段步骤。`lib/pretext-artifact.ts:31–48` 的 audited 0.0.8 bundle 和 sentinel 只证明 inliner 条件，不证明生成页面实际用了合适 API、动态重排或预览已完成。

0.0.8 实际 `layout.d.ts:66–73`：walkLineRanges 使用 callback；layoutNextLine 使用 `{segmentIndex,graphemeIndex}` cursor、三个参数，返回带 start/end 的行或 null；LayoutLine 没有 x/y/state。上游示例与当前版本不符的地方按实际依赖接口适配，不编新排版 API。

### 5.2 Design Review 流程

| 阶段 | 上游依据 | 数据与机制 |
|---|---|---|
| 准备 | `design-review/SKILL.md.tmpl:36–104` | URL、scope、depth、auth、系统、源码状态、浏览器、测试和可选图片工具、报告目录 |
| 第一印象（First Impression） | `scripts/resolvers/design.ts` Phase 1 | 实际页面截图及第一印象证据 |
| 页面设计系统提取 | Phase 2 | 从实际页面提取 tokens/布局；可提出导出系统 |
| 逐页视觉审查 | Phase 3 | 十维度、导航检查、截图与真实 responsive 观察 |
| 交互流程 | Phase 4 | 实际关键流程、状态反馈、恢复能力，不只看静态图 |
| 跨页面一致性 | Phase 5 | 跨页面同类组件和导航一致性 |
| 汇总报告与修复前基线 | Phase 6 | 汇总、评分、baseline JSON、regression 数据 |
| 独立源码核对 | `design-review/SKILL.md.tmpl:140`、`design.ts:541–727` | baseline 后、问题分类前；源码规则核查和跨文件一致性并发，Codex 宿主分支为空 |
| 问题分类与排序 | `design-review/SKILL.md.tmpl:142–150` | 按影响排序，不可在源码修的明确 deferred |
| 逐项修复 | `:154–248` | 定位最小修改、可选目标图、一问题一 commit、浏览器复测、分类、必要 JS 回归测试、风险停止 |
| 最终复查 | `:250–259` | 复查受影响页面、目标对比和最终分数 |
| 正式报告 | `:261–287` | 主报告、索引摘要、每项修复证据和计数 |
| 待办与经验记录 | `:291–312` | 报告后仅更新已有 TODO：直接新增 deferred，不逐项询问 Add/Skip；标注确实修好的原条目 |

这条链从真实 URL 和已选参考开始：正式 reader 的正文/像素只是审查约束，真实页面截图与交互才产生 finding；Phase 6 的修复前基线交给独立源码核对和问题分类，获准修复后用同页同状态证据终审；只要报告时跳过修复，仍须把实际发现标为未修并完成报告。`report-finalize` 从正式主报告写出索引，随后严格 `report-read` 回读主报告并核对索引指向同一份实际结果；之后才处理项目中已有的 TODO。现有生成文本已按这个顺序写：报告和索引回读后才直接更新已有 TODO，不逐项询问、不用来源键（`skills/design-review/sections/report-and-followup.md.tmpl:22–28`）；同日同域已有报告时 report-create 先严格读取再整份覆盖（`lib/design-audit.ts:592–614`）。这些只说明生成文本和代码存在，重复审查和 TODO 更新的真实执行仍需证据；第 6.6 节逐段说明。

审查使用 Full/Quick/Deep/Diff-aware/Regression 的实际范围；不能把“抽查几页”写成“全站全部通过”。十维度是 hierarchy、typography、color/contrast、spacing/layout、interaction、responsive、motion、content、AI slop、performance，不套 PDR 的七项 0–10 评分。

gstack 的 DESIGN_OUTSIDE_VOICES 在 Review 中是 automatic，见 `design.ts:541–554`；现有 Review 在 `skills/design-review/sections/audit-and-fix.md.tmpl:96` 展开 `{{DESIGN_OUTSIDE_VOICES}}`，由 `scripts/resolvers/gen-design-runtime.ts:247–337` 的 Review 分支生成，位置在 Phase 6 之后、问题分类之前，与上游相同。其 Review 分支 `:586–612` 真正输入是前端源码：Codex 检查间距、字体、颜色、响应式、可访问性、动效和设计规则；子代理检查跨文件的间距、颜色、断点、可访问性一致性，返回具体 finding、严重程度及 file:line。它不是 PDR 七项，也不是对浏览器十维度逐字再问一遍。

在 Phase 6 后、问题分类前沿用已有的 Review 分支和公共可用性探测、并发调用，不复制另一套调度器。Codex 命令与 PDR、Consultation 共用同一生成器，带 gstack 的联网搜索参数 `-c 'web_search="cached"'`（gstack `scripts/resolvers/design.ts:700`、`scripts/resolvers/constants.ts:65`），见 PDR 合同第九节；Codex 不可用（包括没有安装）时只用 Claude subagent 的结果，与 gstack 相同（`design.ts:715`）。待改代码。现有 Review 分支的 Codex 命令在 `gen-design-runtime.ts:283–284`，还没有这个参数。

有准确 Plan 时传准确路径，无 Plan 时不伪造路径或 PDR 七轮，具体分支按 Review 源码检查输入实现。Claude 宿主按上游自动检查可用性，等各次调用实际结束后再汇总结果；失败/不可用照实记录，不伪造双路共识。Codex 宿主沿上游 `:543` 的不生成该步骤规则。两路实际输出按七项 litmus 和 hard rejections 展示核对表，列出各自结论、共识/分歧/证据不足；七项内容见第 5.6 节，不是 PDR 七项评分。这一步的名称、标题和表格与 PDR 合同第九节一致：名称用 Design Outside Voices；Codex 结果放在 `CODEX SAYS (design source audit):` 下，Claude subagent 结果放在 `CLAUDE SUBAGENT (design consistency):` 下（gstack `scripts/resolvers/design.ts:718–719`）；核对表用 PDR 的 `DESIGN OUTSIDE VOICES — LITMUS SCORECARD`（gstack Review 只写“与 /plan-design-review 相同的格式”，生成到 `design-review/SKILL.md:1456`）；Codex 出错时只用 Claude subagent 的结果并标 `[single-model]`（`design.ts:715`）；`[codex]`、`[subagent]`、`[cross-model]` 用于并入问题分类。两份输入按 gstack 原有内容：Codex 在仓库根审查前端源码的间距、字体、颜色、响应式、可访问性、动效和卡片，先分类再答七项 litmus 和 hard rejections，每条给 file:line；Claude subagent 检查跨文件的间距、颜色系统、断点和可访问性一致性，给问题、严重程度（critical/high/medium）和 file:line（`design-review/SKILL.md:1398–1442`）；不另外塞入页面、baseline 观察或指定源码路径。现有 Review 分支名为 Independent Frontend Source Check，把两份结果放在 `[codex]`/`[subagent]` 下展示，表头不同，并要求把页面、baseline 观察和准确源码路径放进两份输入（`gen-design-runtime.ts:248–310`），这些按上面改，待改代码。

Review 生成文本必须包含完整检查项，不能残留上游 `shown above` 的悬空引用。用 `[codex]`、`[subagent]`、`[cross-model]` 标记实际来源并合并真实问题进入问题分类，不能把对源码的猜测算作已取得浏览器截图。删除人物、专家和角色扮演话术，保留技术检查与 source/status 记录；不引入新的业务身份。

评分原文位于 gstack `scripts/resolvers/design.ts:384–413`：每类从 A 起，High 降一档，Medium 降半档，Polish 不降，最低 F；hierarchy/typography/spacing 各 15%，color/interaction/responsive/content 各 10%，AI slop/motion/performance 各 5%。AI slop 同时单列评分。上游没有把半档到最终字母的转换完整形式化，不能凭空补一套 TS 取整算法。

修复风险原文位于 gstack `design-review/SKILL.md.tmpl:230–246`：每 5 次修复或任意一次 revert 后检查；从 0 开始，revert +15%，CSS-only 文件 +0%，component 文件每个 +5%，第 10 次修复之后每次 +1%，触碰无关文件 +20%；大于 20% 停下确认，30 次修复硬停止。不能把它弱化成一句“感觉有风险就停”。CSS-only 不要求新增 JS 测试，JS 行为修复才进入对应回归测试流程，见 `:218–228`。

提交、stash、revert、付费工具和认证仍受用户实际授权约束。不能把上游“会做”理解为本会话已获准做。目标顺序直接对齐 gstack `:189–216`：最小修复 → 只提交本问题文件 → 浏览器复测 → verified / best-effort / reverted 判定；需要回退时只处理本次修复提交，随后归为 deferred。旧 ParaX 先复测后提交的相反顺序已从 `skills/design-review/sections/audit-and-fix.md.tmpl:12–21` 改正；
这只证明散文顺序，不证明已发生提交、复测或回退。没有提交或回退授权时在相应动作前说明并等待，不替用户执行。

CSS-only 不强行生成 JS 回归测试；确实改 JS 行为时按 Phase 8e.5 新增对应回归并单独记录 test commit。修复提交沿上游 `style(design): FINDING-NNN — <short description>`，回归提交沿 `test(design): regression test for FINDING-NNN`；只暂存本问题实际变更文件，不使用全量暂存。上游引用另一 Skill 的测试步骤，只复用当前已存在且适用的公共方法，不据此重构 ParaX QA。上游“不修改既有测试/CI”约束的是未来 Skill 修业务页面的范围，不是禁止本轮开发者替换已经不符合新合同的 Skill 测试。

### 5.3 HTML 输入、生成与交付

Input Detection 先读既有输入/设计系统政策，再处理来源。用户给准确路径或当前流程带入准确 Plan 时沿用，不再扫描替换；都没有时按 gstack Step 0 自动发现四类来源并走 Case A/B/C，不先列全部候选请用户选。正式 Plan 默认按 ParaX 已确定的当前分支规范文件名选取和目标核对，不因对齐上游改成按修改时间取文件；批准记录、变体和旧成品也必须按各自真实来源判断是否最近，不能用当前按目录名排序的列表冒充修改时间排序。几类最近来源相互冲突时不自动混用，具体取舍见第 4.4、11.6 节。选定后均用正式 reader 获取实际内容，不能依靠旧 session 才认出 PDR 图片。读取正式 Plan 使用同一次完整快照；
当前 DESIGN.md 的系统 tokens 优先，Plan 的设计提案和批准方向作为任务约束，不把提案当成已发布根文件。本次使用正式 Plan 时，再用现有 `parax-plan-direction.ts latest` 和 `read` 读取当前 Repo、Branch 最新的 Plan Direction，对应 gstack 读取最新 CEO plan（`design-html/SKILL.md.tmpl:66–67,94,114`）；只把 Vision、Accepted Scope 和对应理由当作约束，Deferred、Skipped 不算已批准范围，Reviewer Concerns 只作风险提示；没有时照常继续，不使用正式 Plan 的输入不读取（plan-review 合同第十七节）。现有实现没有这一步，待改代码。

选择目录的当前批准时读 approved.json、实际 PNG 和反馈；选择正式 Plan 的 Approved Mockups 时，读完整 Plan 快照中的准确 path/direction/notes 和该 PNG，不追加目录当前批准一致性条件。只有 Plan 或未批准候选时，上游会给先做 Shotgun、直接从 Plan 生成或提供 PNG 三项选择；只有未批准候选而没有 Plan 时，“从 Plan 生成”不具备输入，不执行 plan-driven；按第 4.4 节说明缺 Plan，保留上游先做 Shotgun 或由用户提供 PNG 的现有选项；查看未批准变体不等于用户已经选它作为生成依据。需要另一入口时告诉用户先运行再回来，不自动嵌套。什么都没发现时（Case C）按 gstack 的四个选项提问（`:131–143`）：先运行 `/plan` 再运行 `/plan-review`、先运行 `/plan` 再运行 `/plan-design-review`（ParaX 这两个评审都要先有正式 Plan）、运行 `/design-shotgun`、直接描述；选前三项时告诉用户运行后再回来。现有 `gen-design-html-policy.ts:45–46` 只写“先做设计工作或直接描述”，待改代码。没有设计上下文仍可直接描述，不强迫先跑 PDR。evolve 读准确旧成品并保留用户改动，不只读 metadata。没有 screen 时确认页面名称，一次做一页；
显示本次实际 mode、视觉参考、Plan、Plan Direction、设计系统来源和 screen（gstack Context summary `:145–152`），不填不存在的来源。

分析阶段必须真实看图、读 Plan 或理解描述。Plan-driven 从 Plan 提取界面需求、用户流程、目标用户、视觉感受、内容结构和设计约束（`:168–171`）；Freeform 用一次提问问清用途和受众、视觉感受（深浅、活泼或严肃、紧凑或宽松）、内容结构和喜欢的参考网站（`:172–174`）。分析结束输出实现说明：颜色（hex）、字体（家族和字重）、间距尺度、组件清单和布局类型（`:182–183`）；不另列验收检查清单，现有 `gen-design-html-policy.ts:66–68` 和 `skills/design-html/sections/source-and-generation.md.tmpl:13–15` 的验收检查删除，待改代码。图片分析使用既有宿主读取真实像素，不因上游 GPT-4o vision 命令增加新 provider；需要设计生图时仍走 Codex `$imagegen`。Pretext 按上游 Step 2 选择 Simple layout、Card/grid、Chat/messaging、Content-heavy 或 Complex editorial，并说明分别使用的实际 0.0.8 API。DOM/Canvas 是实现页面的渲染方式，不取代 `pretext_tier` 的来源分类；
不把单纯加载 bundle 算作排版。

生成阶段读取 Pretext patterns。Vanilla 继续用既有 sentinel 与 audited 0.0.8 bundle，由 `parax-design-html.ts inline` 内联；不恢复 CDN fallback。Vanilla 页面按 gstack 的必含清单生成（`:266–278`）：Pretext、来自 DESIGN.md 或分析结果的 CSS 自定义属性、用 `<link>` 引入字体并在首次 `prepare()` 前等待 `document.fonts.ready`、语义化 HTML5 地标、靠 Pretext 重排而不只靠媒体查询的响应式、375/768/1024/1440 四个断点的调整、ARIA、标题层级和 focus-visible、文字元素设为 `contenteditable` 并用 MutationObserver 在编辑后重新 prepare 和排版、容器 ResizeObserver、`prefers-color-scheme` 暗色、`prefers-reduced-motion`、真实内容。不用 gstack 列出的十种模板化做法（`:280–290`）：默认紫蓝渐变、通用三列特性格、全部居中没有层级、设计稿里没有的装饰 blob/波浪/几何图案、图库占位块、设计稿里没有的 “Get Started”“Learn More”、默认的圆角加投影卡片、emoji 当视觉元素、通用评价区、左文右图的套路 hero。这两份清单替换现有 `skills/design-html/sections/source-and-generation.md.tmpl:19–26` 的页面硬规则和十一项 AI Slop，那两份属于 Review 的 hard rules，gstack design-html 不用。迭代使用局部编辑，不整页覆盖用户修改。遵守 gstack 的重要规则（`:434–454`）：准确来源的视觉保真优先于代码简洁，实际字体、颜色和布局不能被通用模板替换；文字排版总是用 Pretext；只用真实内容；一次只做一页。现有实现没有逐项写出这些规则（缺 `contenteditable`、CSS 自定义属性、字体 `<link>`、ARIA/标题层级/focus-visible、四个断点调整和视觉保真优先），待改代码。

框架选择对齐上游：没有框架时默认 Vanilla；检测到受支持框架时选择 Vanilla 或框架组件，再选 TS/JS。框架分支使用标准 Pretext import；用户选了框架输出后，在生成步骤按项目包管理器直接运行安装命令（gstack `:248–256`），版本固定为 `0.0.8`，不另加说明和授权步骤；现有 `gen-design-html-policy.ts:87–89` 和 `skills/design-html/sections/source-and-generation.md.tmpl:9` 的这一步删除，待改代码。取消旧“只写 dependencies.json，安装一律留给 Implement”的替代流程。生成的组件仍首先保存在设计目录，不因安装依赖就自动接入应用路由或替换业务组件。Angular/Solid/Preact 在上游探测表达式出现，不等于本轮新增三种交付协议；
本合同交付范围以明列的 vanilla/react/svelte/vue 为准。

预览按 gstack Step 3.5–4（`:294–379`）。写出页面后在设计目录起一个只监听本机的预览服务，把地址告诉用户，并说明每次修改后刷新即可；起不了服务时直接打开文件；反馈循环结束后只停掉本次启动的服务。浏览器先用现有 `parax-browser.ts status` 探测；还没装时说明需要一次性安装，用户同意后运行 ParaX 现有安装入口 `parax setup`（启用 Browser automation，`setup.ts:151–157`），与第 5.7 节相同；用户不装或装后仍不可用时，跳过自动截图，说明浏览器不可用、跳过自动视口验证，继续反馈循环（`:344–345`）。现有共享门禁 `scripts/resolvers/gen-browser-capability-probe.ts:11–25` 在不可用时报 BLOCKED 并停止，也不许在 Skill 里安装，HTML 这一用法待改代码。浏览器可用时拍 375、768、1440 三宽截图，逐张读取，检查文字溢出、布局塌陷和响应式错位，有问题先修再给用户看（`:328–342`）。现有实现另外检查 Console、network、DOM/CSS、键盘焦点、标签、状态、导航、行数算术、暗色和减少动效，并要求核对排版 API 实际被调用（`gen-design-html-policy.ts:114–115`、`skills/design-html/sections/preview-and-finalize.md.tmpl:9–13`、`skills/design-html/sections/pretext-patterns.md.tmpl:40–41`），gstack 没有这些检查，删除，待改代码。输出是框架组件时，gstack 的预览服务和截图只针对 `finalized.html`（Step 2.5 也把 Vanilla 列为首轮推荐的预览文件，`:214`），ParaX 同样不为组件另建编译或渲染流程：跳过自动截图并照实说明，反馈循环照常进行；现有 `gen-design-html-policy.ts:107` 和 `preview-and-finalize.md.tmpl:4–5` 要求编译渲染组件，删除，待改代码。反馈循环按 gstack（`:347–379`）：告诉用户打开预览地址；有批准图时一并展示作对照；用一次提问请用户拉伸窗口看文字重排、点击文字直接编辑，说出要改什么，满意时说 done；用户说 done 就进入保存；否则用局部编辑修改，用两三行说明改了什么，浏览器可用时重新截图，再回到循环开头；满 10 轮询问继续还是结束。用户说 done 后直接保存，现有 `preview-and-finalize.md.tmpl:17` 保存前再确认一次的要求删除，待改代码。

结束迭代后按第 5.5 节可选导出 DESIGN.md，再保存并严格重新读取 finalized.json。然后按 gstack 提问 Copy to project / Iterate more / Done（`:424–430`）：选 Copy 就把成品复制进项目，只做复制，不扩展成路由接入等集成；Iterate more 回到该页面局部修改；Done 不改业务文件。Copy 前不另做目标确认，结尾也不推荐 `/design-review`；现有 `gen-design-html-policy.ts:142–146` 和 `skills/design-html/sections/preview-and-finalize.md.tmpl:21` 的“先读目标、展示集成改动、再取得批准”以及推荐 `/design-review` 删除，待改代码。这是 HTML 自身交付，不是启动 Implement 或本轮设计其后续流程。

### 5.4 Review 输入、审查与发布

Setup 确认真实 URL、页面范围、Full/Quick/Deep/Diff-aware/Regression 深度和认证方式。主分支无 URL 就问 URL；feature branch 无 URL 时按上游 diff-aware 从变更定位受影响路由和真实开发服务。gstack 的标准 Setup 不会主动寻找旧 Plan、批准图或 HTML 成品。

ParaX 没有 Plan 也可单跑；仅当用户明确选定 Plan 时在报告创建前一次 `parax-plan.ts read-published` 取得完整快照，按适用页面选择 Approved Mockups 行并另读其准确 PNG；选目录当前批准时使用五字段 `approval read` 再读其准确 PNG，不用目录现状替换 Plan 中记录的图片。

只有用户要求原型参考时才列可选成品并选准目录，现有 policy 已这样写（`gen-design-review-policy.ts:16–17`）。批准图、选定成品是可选参考，不要求先完成 HTML，不要求 CASE。脏工作树按上游在 Setup 就检查：用户没有说只要报告时，发现未提交改动先停下，用一次提问给 commit/stash/abort（推荐 commit），按用户的选择执行后再继续（gstack `design-review/SKILL.md.tmpl:61–79`）；只要报告时不要求干净工作树。不得自动 stash、提交用户改动或改变真实认证。现有 `skills/design-review/sections/intake-and-browser.md.tmpl:18–21` 写成“源码修复前处理”，待改代码。

Full 默认 5–8 页，执行完整清单、响应式与关键流程；Quick 为首页加两条关键页面，保留第一印象、系统提取和精简清单，不冒称执行了 Full 的全部流程/跨页工作；Deep 为 10–15 页、穷尽清单与范围内每个交互流程；Diff-aware 聚焦改动路由；Regression 完整审查再与选定旧基线比较。显式要求 regression 或发现已有 baseline 时进入比较准备，发现候选不等于选定，仍按准确来源规则确认并在写新 baseline 前完整读取旧值。范围、未覆盖部分和无法进入的登录状态如实记录，不能把抽样当全站验收。浏览器审查与后续源码定位分阶段执行，不用源码猜测替代页面证据。

同日同 domain 复审会算出同一主报告路径与日期目录；gstack 的输出目录步骤用 `mkdir -p`，Phase 10 要求把报告写到固定路径；用户已确定同日复审用本轮完整结果覆盖同路径旧报告，不保留旧结果或另建副本。现有 `report-create` 先严格读取旧报告，再用本轮 Scope 整份覆盖（`lib/design-audit.ts:592–614`），之后的逐节、逐 finding 写入都在新报告上进行。重复审查的目标是清楚呈现本轮完整结果，不能沿用旧 finding、旧评分或旧截图冒充本轮结果。截图同名会覆盖旧文件，baseline 同名会替换旧值，不称为每次独立留档。不同 domain 不能拿共享截图或基线推断彼此的观察。

Phase 1 真实首页截图，说明页面用途、具体观察和首先注意的内容；Phase 2 从渲染页面提取字体、颜色、标题层级、间距及触控/性能数据，形成 Inferred Design System，并提出可选 DESIGN.md 导出。Phase 3 对范围内页面执行导航、截图、响应式、Console 与性能检查，使用十维度和导航六问。每页的响应式截图用 gstack `$B responsive` 的三个视口 375x812、768x1024、1280x720（gstack `browse/src/meta-commands.ts:577–579`），每页都跑 `perf`（`design-review/SKILL.md:974–978`）；gstack 的带标注截图（`snapshot -i -a -o`）ParaX 浏览器没有，用普通截图加无障碍快照，不新增浏览器能力；gstack 这一步不查 network。现有 `scripts/resolvers/gen-design-review-policy.ts:71–82` 拍 375/768/1024/1440 四宽（高 900）、每页查 network、不跑 perf，`skills/design-review/sections/audit-and-fix.md.tmpl:11,40` 也写四宽，待改代码。Full 的 Phase 4 实走 2–3 个关键流程，Deep 扩到范围内每个流程，检查反馈、状态、焦点、表单错误和恢复；
Phase 5 比较跨页导航、页脚、同类组件、语气和间距节奏（gstack `design-review/SKILL.md:1186–1191`；现有 `audit-and-fix.md.tmpl:77` 缺页脚和语气，待改代码）。Quick 按其精简范围执行并记录限制，不把未执行阶段补成通过。技术准则保留上游字体/对比度、44px 触控、三个视口、reduced motion、布局稳定和加载表现要求；不用角色扮演替代这些检查。

Phase 4 的交互阻力启发式保留其技术含义：起点 70，隐藏信息 −15、格式惩罚 −10、多余索取 −10、阻断内容 −15、粗糙表现 −10、选择不清 −5；任务清楚 +10、提前说明限制 +5、减少步骤 +5、错误恢复 +10、适当道歉提示 +5。每个实际步骤展示起点、增减原因和剩余值，再汇总最终值；低于 30 为 critical，30–60 为 needs work，高于 60 为 healthy，明确这不是实测用户满意度，也不新增第三项总评分、产物字段，或要求分数达到某个值才能结束审查。依据 `scripts/resolvers/design.ts:294–345`，不复制人物概念。

每个 finding 在发现时记录真实截图、问题和具体改进，不留到末尾一次性编造；同一问题更新保留其已有证据。多页或多状态的截图须使用各自准确路径：现有 `gen-design-review-policy.ts:77–78,111–116` 要求按报告、页面、状态用未占用的文件名，同日不同 domain 共用截图目录时也不覆盖仍被引用的证据，再把返回的准确路径交给 finding；不新增证据身份字段。Phase 6 汇总十类评分、两项总评分 和 Quick Wins，按第 4.3 节读取旧基线/生产新 baseline。接着执行独立源码核对，按第 6.3 节记录这次核对的实际 status/source，再做问题分类；
不可源码修复、未获授权或本次不处理的项目明确 deferred，不改成“没有问题”。

用户明确只要报告时仍完成适用的页面审查、Phase 6 baseline 和正式报告，不进入源码修改、测试框架初始化、CI/测试/文档写盘、提交或复测；只读取既有测试情况，不把初始化写盘算作该请求的授权。若用户另行明确授权初始化，才按第 5.7 节执行获准的改动。实际未修的问题按未处理事实记录 deferred 和原因，不编造 final 分数。现有 `skills/design-review/sections/audit-and-fix.md.tmpl:98–99` 已写明只要报告时只跳过修复，不跳过正式发布；`lib/design-audit.ts:747` 的 finalize 要求每个 finding 有真实处置，未修的记 deferred。

修复按第 5.2 节顺序和风险规则。目标图只在布局/层级/间距等非平凡问题适用时生成，微小改色等可以跳过；目标图不替代 before。每个修复有真实 before/after 和复测结果，失败如实分类。Final audit 重走受影响页面、对照可选目标图、给最终等级；生成了目标图且比较能力可用时，实际消费目标图和修复后截图，将真实 pass/fail 与理由记入对应 Fix Result，未执行/工具失败只能如实写未验证。复用当前图片与浏览器能力，不照抄本地不存在的 `$D verify`，不恢复 CASE 前置、不另加图片 provider；
比 baseline 差必须明确警告，不通过改初始基线掩盖退化。修复按 gstack 的规则：优先改 CSS/样式，只改与本问题直接相关的文件（`design-review/SKILL.md.tmpl:158–167,311`）；修复阶段只为 JS 回归新建测试文件，不改已有测试和 CI 配置（`:308`）；少而有截图和具体建议的 finding 胜过大量含糊观察（gstack Important Rules 第 10 条）。目标图只在 Setup 的 `DESIGN_SETUP` 确认图片后端可用时生成，用现有 `parax-design.ts imagegen --brief … --output "<report-dir>/screenshots/finding-NNN-target.png"`（Codex 宿主用当前 `$imagegen`），不可用时跳过（`:169–179`）。现有修复段没有写出 CSS 优先、修复范围和不改已有测试/CI 这几条，目标图也没有可用性前提和命令（`skills/design-review/sections/audit-and-fix.md.tmpl:101–109`），待改代码。

Phase 10 在主报告补每项修复状态、实际 commit/files/before-after，汇总发现、verified/best-effort/reverted/deferred 数量、两类分数变化和 PR Summary；写一行项目索引并指回报告。Phase 11 仅在项目根已有 `TODOS.md` 时直接新增本次延期问题并处理确实已修复的原条目；不逐项询问 Add/Skip。文件缺席不因 Design Review 自动创建，内容混乱也不能当缺席。核对旧条目的标题、描述及实际修复证据后标 Fixed，不按报告路径和 FINDING-NNN 推断为同一问题；新增延期问题按项目原有条目格式写入，不要求来源键或派生 ID。现有 `skills/design-review/sections/report-and-followup.md.tmpl:22–28` 已按这个做法写，不用 TODO 专用命令。TODO 的 Context 保留页面与问题描述，不把会在同日复审时被覆盖的截图或主报告说成永久旧证据；系统导出按第 5.5 节。

用户曾明确选择并授权 stash 时，收尾恢复本次 stash；恢复冲突如实报告，不自动覆盖用户改动，也不动其他 stash。主报告写入并经 `report-finalize` 产出索引后，严格 `report-read` 回读主报告并核对索引指向同一份实际结果，不让模型另估一组数字；完整 Review 不再额外写修复汇总账本。独立源码复核记录在问题分类前完成，不拿它替代最终报告，也不把它写成 Dashboard 的审查结果，也不靠它判断 Review 是否完成。保留已存在且适用的公共学习记录，不增加 gbrain 或新知识库。

### 5.5 DESIGN.md 导出

HTML 在生成和反馈收敛后的 Save 阶段，仅当根 DESIGN.md 不存在时，从实际页面提取 CSS 自定义属性、字体和字重、调色、间距尺度、圆角和阴影，提出 Create / Skip（`design-html/SKILL.md.tmpl:385–404`）；已存在时它是输入约束，不提出导出。Review 在 Phase 2 从真实页面提取系统后提出保存为 DESIGN.md（`scripts/resolvers/design.ts:140`、`design-review/SKILL.md.tmpl:312`）。用户选 Create 或接受保存就是这次的文字批准，直接写入；两处 gstack 都没有写入前的全文确认，已有文件时也不另做差异确认。Review 在用户接受时当场写入，不推迟到报告阶段；现有 `skills/design-review/sections/audit-and-fix.md.tmpl:8–9` 写成要先有完整提案、预览和单独确认，`skills/design-review/sections/report-and-followup.md.tmpl:11–14` 推迟到报告阶段并要求完整差异确认，待改代码。

两个入口均复用 `DesignSystemInput`：project、product_context、aesthetic_direction、typography、color、spacing、layout、motion、decision（date、decision、rationale），以及现有 renderDesignSystemInput 的固定节点。模型根据本次实际来源填语义内容，不编造未观察到的系统决策；
随后调用现有 system write，固定结构由代码生成。

该导出使用既有 textApproved: true 写入方式，不要求 Consultation/PDR run。保留 Decisions Log 旧记录并追加本次决定。写入后 system check 重新读取准确目标和完整内容，与写入结果核对，再把路径和内容展示给用户；不要求摘要参数，不把 project 展示名称冻结为身份。用户跳过、写入失败或重新读取不符，不宣布发布成功。现有 `scripts/resolvers/gen-design-system-policy.ts:106–129` 在写入前先 render 全文并请用户确认（`:115–120,128`），Review 分支还要求展示差异（`:109`），这些删除，待改代码。共享 generator 仅在两入口上述导出时机接线，不借此改写其他入口；Consultation 写根 DESIGN.md 前的最终文档确认属于它自己的流程（PDR 合同第二十五节），不受影响。

### 5.6 具体审查标准

本节补齐 `scripts/resolvers/design.ts:69–449,730–786,1071–1156` 和 `scripts/resolvers/constants.ts:11–45` 的技术检查内容，不新增评分维度。HTML 的 doctrine 在输入识别前消费共用 UX 规则，Review 在六阶段开始前消费；复用 `genUXPrinciples`，保持已完成 PDR/Shotgun 的调用不变。规则要求用途和操作一眼能懂、标题可扫读、正确操作容易发现、提示简短及时、减少思考而非单纯减少点击、使用熟悉导航、无需 hover 即可识别操作、优先清晰和移动端可用性，不引入人物话术。

Phase 1 保留真实桌面全页截图、用途、具体第一印象、前三个注意点和一个词的总体描述；Page Area Test 检查每个区域能否在两秒内看懂用途。Phase 2 从实际 computed styles 提取系统：字体/颜色采样前 500 个元素，触控问题展示前 20 项，超过 3 种字体或 12 种非灰色提示一致性问题；采样不是全站穷举。记录真实 h1–h6 层级、间距和触控/性能，不用根 DESIGN.md 代替运行页面提取。

Phase 3 的导航六问检查应用/页面身份、主要分区、本层选项、当前位置和搜索入口；6 项清楚为 PASS，4–5 项为 PARTIAL，至多 3 项为 FAIL，FAIL 记 high finding。对可点击 div 等非常规控件使用浏览器实际可点击元素能力，不只凭 HTML 标签认定没有交互。十维度如下，Quick 仍受其明确缩减范围约束：

**视觉层级（Visual Hierarchy）**

- **要检查什么：** 每视图一个主行动与清楚锚点，阅读动线、竞争噪声、适合内容的密度、z-index/意外重叠、首屏三秒内说明用途、模糊后仍可辨层级、留白是否有意设计

**字体排版（Typography）**

- **要检查什么：** 字体不超过 3 种；字阶比率 1.25/1.333；正文行高约 1.5、标题 1.15–1.25；每行 45–75 字符、66 为参考；标题不跳级、至少两种字重；
  检查 Papyrus/Comic Sans/Lobster/Impact/Jokerman，Inter/Roboto/Open Sans/Poppins 作为主字体时提示可能过于通用；标题平衡换行、弯引号、真正省略号、数字列 tabular-nums；正文至少 16px、辅助小字至少 12px，小写正文不乱加字距

**颜色与对比度（Color & Contrast）**

- **要检查什么：** 非灰色不超过 12 种、语义色一致；正文对比度至少 4.5:1，大字及适用界面元素至少 3:1；状态不只靠颜色、不只用红绿区别；暗色表面表达层次而非简单反色、文字用近白、主强调色适当降低 10–20% 饱和度、正确 color-scheme；中性色冷暖统一

**间距与布局（Spacing & Layout）**

- **要检查什么：** 各断点网格和对齐一致，4px/8px 间距基准，同类相近异类分开；圆角有层级、内圆角与外圆角/间隙对应；无横向溢出、有最大内容宽和 safe-area；筛选/标签/分页状态反映在 URL；布局用 flex/grid，Pretext 只负责文本测量/排版；断点按 375/768/1024/1440 设置（检查页面的断点设计，不是截图宽度）

**交互状态（Interaction States）**

- **要检查什么：** 可交互元素有 hover、focus-visible、active/pressed、disabled 状态，焦点样式有替代才能去原轮廓；disabled 的透明度/指针，loading 骨架与真内容对应，empty 有解释/行动/视觉，error 有原因/下一步，success 有确认/合适自动消退；
  目标至少 44px，可点击元素指针清楚；每个决策点能预知操作结果，需要猜测的选择记 high

**响应式（Responsive）**

- **要检查什么：** 实测三个视口（375x812、768x1024、1280x720，见第 5.4 节）；移动端不是机械堆叠桌面列，触控至少 44px、正文至少 16px、任意视口无横向溢出；响应图片的 srcset/sizes/容器，导航适当折叠，表单输入类型适当且不自动夺取移动端焦点；viewport 不禁缩放，不以 CSS 字串作证

**动效（Motion）**

- **要检查什么：** 进入 ease-out、退出 ease-in、移动 ease-in-out；一般时长 50–700ms、页面切换例外；每段动效有状态/注意/空间用途，尊重 reduced motion；明确列 transition 属性而非 all，只对 transform/opacity 做动画、不对布局尺寸/位置做动画

**内容质量（Content Quality）**

- **要检查什么：** 空态解释/行动/视觉；错误说明发生什么、原因和下一步；按钮文案具体，生产页无占位文本，截断/换行妥当，主动语态，loading 使用真正省略号；破坏性操作有确认或撤销；找出空泛欢迎/宣传段和超过一句的说明及其掩盖的交互问题；报告总字数、无信息量文案字数与占比

**模板化设计问题（AI Slop）**

- **要检查什么：** 对照下述实际 11 种模式逐项观察并给独立的总评分，不把有个性等同于堆装饰

**加载与响应体验（Performance Feel）**

- **要检查什么：** 真实加载/反馈；应用页 LCP <2.0s、信息页 <1.5s、CLS <0.1；骨架形状/加载动效，图片 lazy loading/尺寸/WebP或AVIF，字体 swap/preconnect/关键字体预加载和可见 FOUT；缺观测不能填达标

Hard Rules 先按实际页面区分 marketing/landing、app UI、hybrid，只决定适用的设计检查，不把 ParaX 定位改成产品战略。正文与 PDR 第一节的 Page Type Rules、Hard Rejections、Seven Litmus Checks、AI Slop Blacklist 完全相同：gstack 用同一个 `generateDesignHardRules` 给 PDR 和 Design Review 展开（`scripts/resolvers/design.ts:730–785`，Review 模板 `:114`），ParaX 照这个做法，把 PDR 主模板里现有的这段静态正文（`skills/plan-design-review/SKILL.md.tmpl:56–108`）原样移入一个共享生成器，PDR 和 Review 都展开它，PDR 生成结果不变；这与 `UX_PRINCIPLES` 由 `genUXPrinciples` 给多个入口共用是同一种做法，不增加新内容。Review 在逐页审查时应用这些规则（gstack 紧接方法论展开，`design-review/SKILL.md.tmpl:112–114`）。现有 Review 是另写的精简版（`skills/design-review/sections/audit-and-fix.md.tmpl:61–70`），缺落地页的 hero 预算、平铺单色背景、二至三处动效、单一强调色、两种字体以内，应用界面要避开的卡片拼贴、粗边框、装饰渐变和无用图标，以及正文过小、对比度不足等条目，改用共享生成器，待改代码。

七项 litmus 是：首屏能否明确识别应用/任务用途，是否有一个视觉锚点，只扫标题能否理解，每节是否只做一件事，卡片是否必要，动效是否改善层级或氛围，去掉装饰阴影后是否仍有设计质量。七项 hard rejections 是：首屏通用卡片网格、图片好看但身份模糊、标题强却没有清楚行动、文字背后图片过乱、各节反复同一句空泛定位、无叙事用途的轮播、用叠卡片代替应用布局。将上游品牌措辞自然改成当前需求/界面可辨识性，不改成角色评分体系。

AI Slop 按实际常量逐项对齐：紫/靛色渐变、三列图标标题说明特性格、彩圈装饰图标、全部居中、所有元素同样大圆角、装饰 blob/圆圈/波浪、emoji 装饰、卡片彩色左边框、空泛 hero 文案、千篇一律的区块节奏、未经选择就用系统字体作为主字体。上游段落称“10 patterns”，实际常量是 11 条；合同按实际内容覆盖，不为凑数字删一条。HTML 生成不用这里的 hard rules 和十一项常量，用 gstack design-html 自己的十项清单（第 5.3 节）；既有 DESIGN.md 和明确用户方向仍是实际输入，不自行重写系统。

### 5.7 浏览器与测试准备

上游依据为 `design-review/SKILL.md.tmpl:36–104`、`scripts/resolvers/browse.ts:116–158`、`scripts/resolvers/testing.ts:3–188`。准备工作发生在正式页面审查前，不等到修复时才发现没有可用浏览器或测试命令；本节是未来 Skill 的行为，不授权当前合同会话执行安装、测试、认证或提交。

浏览器先探测既有运行时和可用能力。缺安装/构建先说明并取得正常授权，使用 ParaX 现有安装入口，不复制 gstack 的二进制路径或固定 Bun 安装脚本。具体做法与 HTML 相同（第 5.3 节）：用现有 `parax-browser.ts status` 探测，还没装时说明需要一次性安装，用户同意后运行 `parax setup`（启用 Browser automation，`setup.ts:151–157`）。Review 审查离不开浏览器，用户不装或装后仍不可用时报告 BLOCKED 并停止，gstack 此时同样无法继续。现有共享门禁 `scripts/resolvers/gen-browser-capability-probe.ts:11–25` 不提议安装、直接 BLOCKED，还提到已删除的 run/audit，待改代码；两个入口共用这段生成文本，只在不可用后的处理上按入口区分。CDP 已连接的真实浏览器使用其当前登录会话，跳过重复 cookie import 和 headless 绕行。ParaX 已有 `--cdp`/cdpEndpoint；本地 status 并不承诺输出上游的 `Mode: cdp`，实现时必须读取本地真实状态，不照抄 grep 字串当探测成功。不得因当前会话已登录就读取、复制、输出或持久化凭证。

首次导航检查真实落点；跳到 login/signin/auth/sso 或遇到 2FA/CAPTCHA 时，沿已有 `handoff → 用户确认 → resume` 返回同一浏览器上下文，waiting 不等于完成。用户明确选择且授权的 cookie import 仍使用既有能力，不自动导入；URL 和输出继续脱敏。浏览器证据使用真实命令和返回结果，不能换成源码推断或伪造截图。

测试准备先完整读业务项目 CLAUDE.md 和现有 TESTING.md。已有明确测试命令时直接沿用；否则检查运行时、配置、声明脚本/Make target 和真实测试文件，包括源码内测试，不能只看有没有 tests 目录。有任意现有测试证据就不 bootstrap：说明证据，命令不明确时向用户确认候选，再保留确认的 Testing 说明，读取 2–3 个现有测试学习命名、断言和 setup 方式。检测结果只是候选依据，不能猜一个命令执行来探测，更不能安装第二套框架盖过已有测试。

确实没有测试基础时才进入上游准备分支：确认不明运行时；基于实际生态研究/比较方案并提供选择或 Skip；选择后安装依赖、最小配置、一个 setup 示例，再为实际代码补 1–5 个有意义的测试（优先错误处理、条件逻辑和接口），执行并核对结果。上游随后包含 CI 准备、TESTING.md、CLAUDE.md 的 Testing 节和 bootstrap commit：必须在初始化提案中说明这些实际文件改动，获准后才做；
GitHub Actions 可创建缺失的测试 workflow，已有或非 GitHub CI 不被覆盖，既有文档先读再准确追加，不另起第二套测试/CI 系统。只提交本次实际初始化文件，使用上游 `chore: bootstrap test framework (<framework>)` 格式。

上游实际调用链从主模板 `design-review/SKILL.md.tmpl:83–85` 的 `TEST_BOOTSTRAP` → `scripts/resolvers/index.ts:24,62` 注册的 `generateTestBootstrap` → 生成文档 `design-review/SKILL.md:523–622`。`scripts/resolvers/testing.ts:35–36` 用 `[ -f .gstack/no-test-bootstrap ]` 检查文件存在；
`:61` 读到标记就跳过初始化；`:67` 的“不需要测试”和 `:101` 的 Skip 都写同一个文件。没有规定文件内容或 JSON 字段；改变决定时删除这个标记后重跑。已有文档测试命令先直接沿用，已有测试证据也先消费，不能因标记存在而跳过已有测试或整个 Review。

ParaX 保留同一个存在性标记及同样时机，只按已确认的固定目录规则改为 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/no-test-bootstrap`；不加日期、分支或 run 子目录。状态根和 slug 校验复用 `lib/project-settings.ts:89–115` 的现有规则，TS 只负责该项目路径的标记检查/创建，两个拒绝分支写同一处。恢复方式仍是删除该文件后重跑；
这不是新增配置项、JSON schema 或恢复流程，也不改 `config.json`。该路径是本合同的目录适配，现有 `parax-design.ts audit bootstrap-status/bootstrap-decline`（`bin/parax-design.ts:619–621`、`lib/design-audit.ts:813`）已实现标记读写并接入 intake。上游静默删除失败测试不照搬，失败及撤回如实报告且只处理本次改动；全量测试仍受实际项目授权和定向范围约束。

确实没有测试基础时，按 gstack B2 先研究当前做法再给选项：用 WebSearch 查该运行时的常用测试框架，不可用时用上游列出的常用组合（`design-review/SKILL.md:592–611`）；现有 `skills/design-review/sections/intake-and-browser.md.tmpl:29–34` 直接给选项，没有研究这一步，待改代码。测试准备之后展开共享 `DESIGN_SETUP`（PDR 合同第二十五节定义的同一段：只检查图片后端是否可用并说明设计目录），位置与 gstack 相同（`design-review/SKILL.md.tmpl:89`）；检查结果决定第 5.4 节的目标图是否生成。现有 Review 没有这一步，待改代码。

只要报告时仅检查现有测试状况，不启动测试框架初始化，也不写测试、配置、CI 或文档、更不提交。这是已有“只要报告”授权边界，不新建 Review 模式或初始化状态；没有测试基础就记录该限制，继续已获准的页面审查及报告。只有另行明确授权初始化，才走上文测试准备分支，不能同时声称此次没有写盘。

此处只接入 Review 直接需要的准备内容；不扩查或改造同一生成器中的其他业务分支。共享生成器只补当前入口实际消费的内容和必要注册，不新建测试调度器；JS 修复沿已有适用回归方法，CSS-only 不因此变成强制新增 JS 测试。

## 6. 旧代码、当前状态和缺口

第 6.1–6.4 节保留 2026-09-23 清理前的生产追踪，表内的「当前」和未实施描述仅对该快照成立，不能用于判断现在的工作树。2026-09-24 的实际新入口与删除边界见第 6.5 节；第 2 节撤回的自拟决定并非保留旧机制的依据。

### 6.1 Design HTML 旧生产链

**发现来源**

- **原来的生产调用：** `scripts/resolvers/gen-design-html-policy.ts:20–21` 调 `run list` / `finalized list`；`bin/parax-design.ts:430` 调 `listDesignRuns`
- **为什么要改：** `lib/design-artifact.ts:119–120,1067–1101` 只列 `<screen>-YYYYMMDD-HHMMSS-<runId>` 并读取 session.json；PDR approval 入口 `bin/parax-design.ts:446–456` 只认 `<screen>-YYYYMMDD`。
  旧列表找不到 PDR 新目录，不能让 PDR 补 session 迁就它

**创建 HTML 工作记录**

- **原来的生产调用：** `gen-design-html-policy.ts:40–49` → `bin/parax-design.ts:485–506` → `lib/design-artifact.ts:681–808`
- **为什么要改：** 真实创建 version 2 session、runId、input、status、revision、variants，而不只是散文提到 run。当前生产路径仅在 create 中写 session.json，未找到 status/revision/variants 的后续生产更新；不能把字段存在算作对应流程已实现

**保存成品**

- **原来的生产调用：** `skills/design-html/SKILL.md.tmpl:64–66` → `bin/parax-design.ts:561–594` → `lib/design-finalized.ts:487–615`
- **为什么要改：** writer 先读 session，source 必须与 session.input 相同；输出和 finalized.json 已存在时仅接受相同身份及 bytes，不能直接覆盖为新页面。与上游普通 screen/date 工作目录及十字段 metadata 不同，需一起处理真实读写，不是只删 DESIGN_RUN_ID 文案

**重新读取、列出与依赖**

- **原来的生产调用：** `lib/design-finalized.ts:394–478,620–693`；CLI 的 read/list/dependencies
- **为什么要改：** reader 校验输出路径、bytes/hash，并再次读 session；list 先经旧 run list；framework 依赖由 dependencies.json 保存和重新读取。删除 session 而保留这些路径会直接断接，不能只更新 writer 或只改一个测试

**生成与预览**

- **原来的生产调用：** source/preview Sections → `bin/parax-design-html.ts` → `lib/pretext-artifact.ts`；`scripts/build-pretext.ts` 生产 bundle
- **为什么要改：** 固定 0.0.8、离线内联、字体就绪、真实四宽与交互是需保留/核对的能力，不因旧 run 改造而删除；模型加载了库不等于实际使用了排版 API

**导出 DESIGN.md**

- **原来的生产调用：** `bin/parax-design.ts:509–558` → `lib/design-system-artifact.ts:658–755`
- **为什么要改：** 既有 writer 支持 approvalRunDir 或 textApproved 两种互斥批准方式；前者读取 approved.json，不读取 DesignSession。已有完整提案、批准、更新保留和重新读取能力，不能说去掉旧 run 就只能禁用导出或新造批准体系

**Review 参考消费**

- **原来的生产调用：** `scripts/resolvers/gen-design-review-policy.ts:25`
- **为什么要改：** Design Review 仅在用户选用 HTML 成品作参考时用 finalized reader 取得准确正文；不把源码当作批准图片或运行页面

`lib/design-artifact.ts:365–422` 的 input 校验主要限定 type/value、Plan basename 或来源 ID；它不等于读取并理解了来源图片/描述。`lib/design-finalized.ts:178–215` 校验输出文件的 UTF-8/LF/大小等，不证明页面已预览、四宽已通过或 Pretext 语义正确。这些责任必须由对应消费和浏览器阶段完成。

### 6.2 Design Review 旧生产链

**建立审查对象**

- **原来的生产调用：** `gen-design-review-policy.ts:41–52` → `bin/parax-design.ts:597–630` → `lib/design-audit.ts:588`
- **为什么要改：** 创建 `design-audits/<auditId>/audit.json`；compared 包含可选 plan/mockupPath/finalizedRunId。`normalizeCompared:313` 只校验相应字段/路径形状，不验证这些来源已经被完整读取或相互归属正确

**准备视觉比较**

- **原来的生产调用：** `gen-design-review-policy.ts:60–77` → `bin/parax-visual-compare.ts:95–167`
- **为什么要改：** contextForPlan 缺 CASE 报告即报 `selected Plan has no PARAX CASE REPORT`；init 缺 CASE 目标即报 `selected Plan CASE has no approved visual targets`。这是 CLI 实际硬前置，不是只删 Section 的字样就能消除

**保存视觉结果**

- **原来的生产调用：** `lib/design-visual-comparison.ts:847–972`
- **为什么要改：** 复制目标图到 targets，保存 requirements、context 和比较结果。当前 context 是 plan/caseSha256/designSha256/commit/dirty，不含旧 approved run/revision 字段；
  旧 report 散文仍要求 run/revision/hash，不能混称当前实际 schema

**汇总报告**

- **原来的生产调用：** `skills/design-review/sections/report-and-followup.md.tmpl:23–26` → `bin/parax-design.ts` audit finalize → `lib/design-audit.ts:854–963`
- **为什么要改：** 必须已有截图；有 mockupPath 时强制读取已 finalized 的 design-review visual artifact 且包含该源图。然后保存 report.md 及其 hash/bytes。修改 intake 不改这条 finalize 连接仍不能消除旧前置

**重新读取报告**

- **原来的生产调用：** `lib/design-audit.ts:410–575` 与 `readDesignAudit` / `listFinalizedDesignAudits:972`
- **为什么要改：** 校验 audit 字段、真实截图、report 路径与文件 bytes/hash；不解析并保证报告的 Markdown 业务标题、表列或各 finding 内容。严格文件重新读取不等于严格业务结构，更不等于设计判断正确

**评分、baseline 与索引**

- **原来的生产调用：** 当前主模板与 gen-design-review-policy；上游第 4、5 节
- **为什么要改：** 当前散文没有接上上游 design-baseline.json 的生产/回归消费和项目索引摘要；旧 report.md/audit.json 不能自动算作这些产物的替代

**独立源码核对**

- **原来的生产调用：** `skills/design-review/SKILL.md.tmpl` 与 `scripts/resolvers/gen-design-runtime.ts`
- **为什么要改：** 主模板未接 DESIGN_OUTSIDE_VOICES；已有非 consultation 分支是 PDR 内容。按上游 Review 的源码规则及跨文件一致性增加内容分支，不能套七项或伪称复刻浏览器十维度

当前 `report-and-followup.md.tmpl:6` 的旧 CASE/run/revision 身份要求与准确图片路径合同不符，应从新消费者入口去掉。Review 在选择参考时通过正式 reader 取准确 Plan/图片/成品，再由真实浏览器截图对照；不再要求先运行需要 CASE 的初始化。report finalize 同步取消该 CASE 比较文件的强制前置，直接消费本轮真实页面证据和准确参考；
不能只删 intake 文案。现有共享视觉比较库中被范围外入口使用的部分保持原状，不新增分叉 schema、身份表、兼容入口或 PDR 字段。

### 6.3 Review 账本边界

当前旧实现的真实链为 `gen-design-review-policy.ts:211–228` 在 audit 成功 finalize 后写一行 → `bin/parax-review-log.ts:2358–2362` 的 write → `writeReviewRecords:2167–2232` → `readReviewLedger`。writer 取得真实当前 commit、生成 ts，校验记录后原子写入并严格重新读取；不是模型自己填 ts/commit 或用 Shell 直接追加 JSONL。

`bin/parax-review-log.ts:96–103` 的 design-review 字段为公共 type/ts/status/commit，加 visual_status、mode、audit_id、report_path、issues_found、issues_fixed、unresolved；plan 可选。`:413–419` 要求无 Plan 时省略 plan，而不是写 "none"，并与 design-review-lite 区分。`:679–728,832–853,1052–1065` 限定字段、枚举、非负整数和状态关系；
`:1266–1299` 固定字段顺序。

上游最终结果链为 `design-review/SKILL.md.tmpl:212–216` 的修复分类 → `:261–287` 的正式报告与项目索引 → `:291–296` 的 TODO 更新。逐项保留 `Fix Status: verified / best-effort / reverted / deferred`；汇总分列 verified、best-effort、reverted 和 deferred，目标图比较的实际 pass/fail 写报告。这里没有把它们转换成 issues_fixed/unresolved/visual_status 的规则，也没有完整 Design Review 修复汇总的 review-log 写入。

这不是只根据主模板少一个占位符得出的结论。已核查完整生成文档及直接公共收尾：`design-review/SKILL.md:1461` 唯一的 `gstack-review-log` 调用来自 `scripts/resolvers/design.ts:722–726`，类型是 `design-outside-voices`，只记录独立源码复核的 status/source 等字段，位置在问题分类前。

最终产物仍在生成文档 `:1584–1619` 写报告、索引和 TODO；学习记录 `:1623–1646` 不是修复结果账本；`bin/gstack-skill-end:41–58` 做同步、时间线和使用统计，也不转换 finding 结果。共享 `bin/gstack-review-log:44–59` 只处理调用者交入的记录，不读取报告或派生这些计数。不能借 design-review-lite、PDR 或其他业务的记录为完整 Review 补一条链。

因此撤回“继续复用旧完整 Review ledger，再补四类状态映射”的合同决定；这项不是待设计的新机制。HTML/Review 获准实施时，移除新 Review 收尾对这条 `type:"design-review"` 汇总记录的要求，模板、resolver 和直接测试同步；不删除共享账本库、范围外生产分支或用户历史记录，不增加兼容写入。报告按上游保留真实逐项结果、截图、实际提交和分项汇总，不把 best-effort 当作 verified，也不把 reverted 当作修好。

真正要保留的账本写入发生在独立源码复核结束、问题分类前的 `design-outside-voices` 记录。ParaX 已有 `scripts/resolvers/gen-design-runtime.ts:322–338` 与 `bin/parax-review-log.ts:60–64,1416–1424,2249–2259` 的语义输入/严格 writer：status/source 来自实际复核，ts/commit 由 TS 取得，有正式 Plan 才传其准确路径；
standalone 的账本记录直接用该 writer 的无 Plan 分支；Review 的独立核对调度仍需在获准实施时接入，不能声称当前主模板已接通。它不接收四类修复结果，不替代最终报告，不写入 Dashboard，也不把这条记录当作 Review 完成的条件。

### 6.4 删除与保留边界

明确应去掉的是：第 2 节的自拟合同决定，以及两个新消费者要求上游恢复 run/session、CASE 或旧批准身份的前置。文档撤回不等于代码已经删干净；文件/函数的删除范围必须按新合同的生产调用确定。

必须保留的共享能力包括：`lib/design-daemon.ts` 实际使用的设计反馈读写，`lib/design-system-artifact.ts` 实际使用的 readDesignApproval，以及现有 canonical DESIGN.md 提案/写入/重新读取。`lib/qa-artifact.ts:21` 和 `lib/qa-execution.ts:21,642` 使用视觉比较库及 CLI，因此不能把 design-artifact 或 design-visual-comparison 整文件删掉。保留共享能力不表示保留 HTML/Review 的旧入口要求。

获准实施 HTML/Review 后，移除或改接：HTML 发现/创建/保存/重新读取的旧 session/run 身份、旧 finalized 摘要绑定和“必须有依赖清单”的要求；Review 的 CASE 与旧视觉 finalize 硬前置、报告摘要身份、旧路径调用及第 6.3 节的完整 Review 修复汇总账本要求；两入口错误禁止或绑定旧 run 的系统导出。按上游保留并接通实际页面、PNG、报告固定节点、baseline/index、源码核对与重新读取。共享文件仍被范围外入口使用的分支保持原状，不为新链增加兼容层，不把仅改文案当作删除。

框架依赖安装、用户选择后的 Copy 和上游 commit→retest 顺序已落实第 5 节，不再列为需要用户决定是否保留的业务。范围外接口只登记已知影响，不以“保持旧下游全兼容”为本轮目标，也不偷偷添加兼容层。

本次仅改造两个设计入口及其直接读取上游产物的链路；范围外调用不作为删除共享代码的理由，也不为两个入口新造兼容层。2026-10-02 确定的公共修改（`/plan` 合同第十七节）会让两个入口生成的说明一起变化，按 `/plan` 合同实施，不算本合同的业务修改。

### 6.5 当前的生产调用（3770ea36）

**HTML 来源与保存**

- **当前的生产调用：** `scripts/resolvers/gen-design-html-policy.ts:17–64,119–146` → `bin/parax-design.ts:471–490,591–617` → `lib/design-finalized.ts:132–233`
- **当前状态：** 没有准确来源时自动发现四类来源并走 Case A/B/C；`finalized list/prepare/write/read` 使用当前项目 `designs/<screen>-YYYYMMDD` 与十字段 `finalized.json`、实际页面文件，writer 校验五种 gstack 排版类型和各框架扩展名（`lib/design-finalized.ts:13–21`）；入口不创建 run/session，不读取 `dependencies.json`。
  Vanilla 的 Pretext 内联走 `bin/parax-design-html.ts` → `lib/pretext-artifact.ts`。

**HTML 可选根系统导出**

- **当前的生产调用：** `scripts/resolvers/gen-design-system-policy.ts:106–129`（生成到 `skills/design-html/SKILL.md:763–783`）→ `bin/parax-design.ts:545–590` → `lib/design-system-artifact.ts:461,522,647`
- **当前状态：** 只在页面获确认且根 `DESIGN.md` 缺失时提供；现在写入前还要 render 全文请用户确认，第 5.5 节已定删除这一步；不要求先有另一条已批准的设计运行。共享的批准读取能力保留给其他入口。

**Review 输入与报告**

- **当前的生产调用：** `scripts/resolvers/gen-design-review-policy.ts:16–57,118–133` → `bin/parax-design.ts:619–660` → `lib/design-audit.ts:542,592,616,643,664`
- **当前状态：** 可选准确成品目录只经 `finalized read` 提供参考；真实运行页面写单份日期主报告，同日同 domain 先严格读取旧报告再用本轮 Scope 整份覆盖，之后直接在报告中写章节、finding 和评分。不创建 `audit.json`，不以 `finalizedRunId` 作为身份。

**Review 回归与发布**

- **当前的生产调用：** `gen-design-review-policy.ts:62–64,143–145,160–170` → `lib/design-audit.ts:686,715,768`
- **当前状态：** 明确选定旧 baseline 后先读再写；真实审查后 `report-finalize` 产生项目索引，再 `report-read`。不要求旧 `report.md` 通过 SHA 或字节一致性校验才能发布，也不追加完整 Review 修复汇总账本；独立源码核对记录与该汇总不是一回事。

**Review 根系统提案**

- **当前的生产调用：** `scripts/resolvers/gen-design-system-policy.ts:106–129`、`skills/design-review/sections/audit-and-fix.md.tmpl:8–9`、`skills/design-review/sections/report-and-followup.md.tmpl:11–14` → shared system writer
- **当前状态：** Phase 2 提出导出，推迟到报告阶段先展示完整差异并单独征得批准后写入；第 5.5 节已定改为接受即在 Phase 2 写入；不要求另一条已批准 run。

上述只核对源码与 Skill 文字的生产调用，不等于真实 Browser、模型或付费执行验收。`bin/parax-design.ts` 的共享 `run` 分支和其他入口继续使用的公共机制不是本轮删除目标。范围外 Skill 尚可能调用旧命令；它们将按推荐链另行重构，本轮不改写也不为其补兼容层。

### 6.6 两个 Skill 当前的实际缺口

下面比较的是**当前工作树中的生产模板、resolver、CLI、库**与 gstack 同一业务阶段，不是根据旧测试是否通过判断对错。标为“已接”只认明确的生产调用和可重新读取数据；完整流程须在实施后再看实际执行。目标沿用第 4、5 节已列的上游步骤和 ParaX 固定合同；未发现同用途依据的机制不补。Design Review 自身的 TODO 收尾见第 3.1 节；其他 Skill 的 TODO 业务不算这两个入口的生产缺口或验收项目。

**HTML 来源与上游读取**

- **目前已有：** `gen-design-html-policy.ts:12–64` 给四类来源自动发现、Case A/B/C、五字段批准读取、正式 Plan 单次快照、evolve 原文件、冲突确认和 prepare；主模板在没有准确非 Plan 来源时加载 `PLAN_SELECTION_POLICY:standalone`（`skills/design-html/SKILL.md.tmpl:35–39`）；`gen-design-system-policy.ts:136–150` 给根系统 reader
- **缺什么、怎样补：** 和 gstack Step 0 `:62–152` 相比，还缺使用正式 Plan 时读取 Plan Direction（对应 CEO plan）和 Case C 的四个具体选项，见第 5.3 节，待改代码。**模型真实消费未验**：目录批准 reader 校验 PNG 不返回像素；
  Plan JSON 只返回行内准确 `path/direction/notes`，实际图片须另读；`finalized list` 严格读每项完整成品，但候选列出不证明模型选定并分析了内容。生成前须让实际正文/图片/旧源码进入第 5.3 节的分析，不靠元数据倒推已分析

**HTML 分析、Pretext 选择与生成**

- **目前已有：** `source-and-generation.md.tmpl:3–16` 要求先分析、选择框架/语言；`gen-design-html-policy.ts:73–102` 按 gstack 五类排版类型列出 0.0.8 真实 API 和 bundle/inliner；`skills/design-html/sections/pretext-patterns.md.tmpl` 在首次生成前加载（主模板 `:47–56`）
- **缺什么、怎样补：** 按第 5.3 节补 Freeform 提问、实现说明、gstack 必含清单、十项模板化清单和重要规则，删除生成前验收检查及借用的 Review hard rules 与十一项常量，待改代码。策略和签名字面存在不能证明页面动态排版。
  目标复用当前 audited bundle/真实 API 和适用生成规则，不照搬已过时的示例或 CDN fallback，不新建排版状态文件

**HTML 输出、预览、反馈与交付**

- **目前已有：** `lib/design-finalized.ts:132–233` 严格保存/重新读取十字段与实际文件，`gen-design-html-policy.ts:104–146` 有浏览器门禁、四宽截图、反馈、Copy/Iterate/Done；`preview-and-finalize.md.tmpl:3–23` 有阶段要求
- **缺什么、怎样补：** 按第 5.3 节改成 gstack Step 3.5–5 `:293–431`：本机预览服务和地址、浏览器没装时征得同意再安装、不可用或输出组件时跳过截图并说明、三宽截图和三项检查、gstack 反馈循环、done 后直接保存；删除多出的检查项、组件编译渲染、保存前确认、Copy 前确认和 `/design-review` 推荐，待改代码。成品目录日期和 detached HEAD 分支按第 4.1 节改。
  **页面使用 Pretext、截图逐张读取、局部修改、目标复制均未验**；不能因 `finalized read` 成功就宣称页面可运行

**Review Setup、模式和上游参考**

- **目前已有：** `gen-design-review-policy.ts:16–64` 有运行页面为主体、五模式、只读用户选定的参考（Plan 用 `read-published`、目录批准用 `approval read` 加 PNG、成品用 `finalized read`）、浏览器探测、报告创建和旧 baseline 读取；
  `skills/design-review/sections/intake-and-browser.md.tmpl:3–52` 有 URL/范围、工作树、CDP/登录 handoff、测试准备和拒绝标记命令
- **缺什么、怎样补：** 浏览器没装时按 gstack 先说明并征得同意再运行 `parax setup`，仍不可用才 BLOCKED；Setup 补共享 `DESIGN_SETUP`；测试准备补 gstack B2 的研究步骤（第 5.7 节）；没有说只要报告时，脏工作树在 Setup 就停下提问（第 5.4 节）；frontmatter 补 Glob、Grep、WebSearch，前言加 Context Recovery（第 8 节）。以上待改代码。
  `report-create` 只核对参考路径是文件，不读取其内容；明确选定的来源是否真被消费，仍需执行证据

**Review 六阶段、技术清单与评分**

- **目前已有：** `skills/design-review/sections/audit-and-fix.md.tmpl:3–94` 有六阶段完整清单（十维度、导航六问、阻力启发式、评分与权重、Quick Wins、Regression）；`gen-design-review-policy.ts:104–151` 给出阶段顺序及 finding/section/scores/baseline 命令；`lib/design-audit.ts:130–163,500–770` 提供 Markdown 定位、增量更新、reader 与索引；截图已按报告、页面、状态用未占用的文件名
- **缺什么、怎样补：** 每页截图改用 gstack 三个视口并跑 `perf`、不查 network，Phase 5 补页脚和语气（第 5.4 节）；硬规则改用与 PDR 共享的完整正文（第 5.6 节）。以上待改代码。
  结构能力已接，真实观察仍需执行证据；不再造新的评分产物或算法

**Review 独立源码核对**

- **目前已有：** `skills/design-review/sections/audit-and-fix.md.tmpl:96` 展开 `{{DESIGN_OUTSIDE_VOICES}}`，`gen-design-runtime.ts:247–337` 的 Review 分支在 Phase 6 之后、问题分类之前并发调用 Codex 和 Claude subagent，Codex 不可用时用 Claude 结果，结果经 `bin/parax-review-log.ts` 记 `design-outside-voices`，Codex 宿主不生成
- **缺什么、怎样补：** Codex 命令加 `-c 'web_search="cached"'`；名称、两个固定标题、核对表与 PDR 一致并标 `[single-model]`；两份输入按 gstack 原有内容，不另外塞入页面和 baseline 观察（第 5.2 节）。以上待改代码。
  不套 PDR 评分，不复活完整 Review 修复汇总账本

**Review 修复与最终复查**

- **目前已有：** `skills/design-review/sections/audit-and-fix.md.tmpl:98–118` 有问题分类、只要报告时只跳过修复、单问题最小修复→提交→复测→分类、可选目标图、JS 回归、风险计算与停止、最终复查和目标图比较
- **缺什么、怎样补：** CSS 优先、只改相关文件、修复阶段不改已有测试和 CI，目标图以 `DESIGN_SETUP` 可用为前提并写出 `imagegen` 命令（第 5.4 节）。以上待改代码。
  不把目标图变成必交文件，也不对 CSS-only 强制测试；提交/revert 实际执行仍受宿主的正常授权约束

**Review 测试准备**

- **目前已有：** `skills/design-review/sections/intake-and-browser.md.tmpl:24–38` 有已有测试优先、确无基础时给选项或 Skip、获准后初始化与提交；`parax-design.ts audit bootstrap-status/bootstrap-decline`（`bin/parax-design.ts:619–621`、`lib/design-audit.ts:813`）读写拒绝标记
- **缺什么、怎样补：** 给选项前补 gstack B2 的研究步骤（第 5.7 节），待改代码；
  这是未来 Skill 运行中的业务步骤，不是本次合同阶段去写或运行测试

**Review 发布与 TODO**

- **目前已有：** `gen-design-review-policy.ts:153–174`、`lib/design-audit.ts:745–813`、`skills/design-review/sections/report-and-followup.md.tmpl:3–32` 有逐 finding、正式报告、baseline、索引、同日同 domain 整份覆盖、报告回读后只更新已有 TODO（不创建、不用 Add/Skip/sourceKey）和 stash 恢复
- **缺什么、怎样补：** 报告目录日期、baseline 日期和索引时间用本地时间，索引用户段取系统登录名，detached HEAD 时分支按 `HEAD`（第 4.2、4.3 节）；DESIGN.md 导出改为 Phase 2 接受即写入（第 5.5 节）；删除主模板的 Section self-check 和 Completion 段（第 8 节）。以上待改代码。
  固定截图重复使用及同日共享 baseline 的覆盖事实按第 4.2–4.3、5.4 节如实处理；gstack Review `:291–296` 不要求来源键、派生身份或专用 TODO writer，共享 CLI 的其他用途和去留不在本合同决定；最终页面核对与按证据记录结果仍需执行证据

**实施优先序**：先保持第 6.5 节已清干净的新产物链，补 HTML 来源分析/生成/预览的对应阶段的实际调用；再补 Review Setup/阶段判据/独立核对/修复后的实际结果；最后接报告/TODO 和两个宿主的实际消费。每一步检查实际写入→重新读取→下一真实消费者；报告、Plan 和设计成品的固定结构由现有 TS 边界承担，TODO 按原 Markdown 内容更新并回读，模型负责语义和真实 Browser 操作。若新增业务冲突，列出上游原文、ParaX 当前源码、已确认合同及影响再请用户决定；不为“验证方便”倒推新字段、hash、快照、回退机制或兼容分支。

## 7. TypeScript 与模型的职责

### 7.1 结构保证

用户要求的“每次都写到准确节点/字段”，由正式 TypeScript reader/writer 承担，而不是要求模型靠记忆每次写对。第 4.5 节逐产物记录读写链，第 4.6、7.3 节固定报告定位与更新规则；现有 TS 已覆盖部分结构读写；全部目标节点、正确执行顺序和真实消费仍是实施及验收要求，不能因函数存在就宣称整 Skill 已满足：

```text
已确认产物 → 目录/文件名 → 固定结构/字段 → 生产 writer → 严格 reader → 实际消费入口 → 调用步骤 → 对应正常/错误测试
```

正式产物的 TS 实现只做该产物需要的最小结构约束：固定位置、必需字段、合法类型、约定枚举、完整读取、指定节点更新和无关内容保留。Design Review 的 `TODOS.md` 收尾按第 3.1 节读取、修改已有文件并回读；本合同不要求改动其他 Skill 的共享 TODO reader/writer。具体哪些字段可选、哪些值合法，来自已经核对的合同或上游，不能借“更严格”自创 schema。

正式 Markdown 的固定标题/节点、JSON/JSONL 结构由生产代码维护；模型提供语义内容。Shell 调用 CLI，不接管正式 Plan、Review Log/Report 或任务账本结构。不得让测试直接拼一个“正确 JSON”再绕过生产 writer 宣称写入链路已验证。

定向结构验证必须覆盖创建、读取、修改、再次读取和实际消费；修改断言同时检查目标节点确实改变、无关节点没有被改坏。错误输入检查真实退出和磁盘结果，不只匹配一句错误字符串。重跑/中断行为只验证已经定义的合同，不为测试新造状态或恢复机制。

### 7.2 语义边界

TypeScript 可以保证结构、字段和更新位置，不能保证模型的设计判断一定正确、用户一定批准或截图与需求一定一致。语义需要实际输入、用户决定、浏览器证据和独立核对；模型说“已读、已检查、已批准”本身不算证据。

因此最终验收必须分开报告结构正确、流程正确、页面证据和模型语义。不能用一类通过覆盖另一类未验证，也不能承诺“大模型每次绝不出错”。

### 7.3 准确更新报告与重新读取

复用 `bin/parax-design.ts` 的 audit 命令边界与 `lib/design-audit.ts` 的产物职责；当前已由 `lib/design-audit.ts:130–163,500–544,555–770` 提供报告节点解析、单节点更新、finding、评分、baseline、索引的 TS 入口，并由 `bin/parax-design.ts:614–645` 接到新 CLI；
`lib/design-finalized.ts:130–230` 也已提供 prepare/write/read/list。以下是目标结构责任和仍需核对的精确消费/边界，不把“函数存在、可解析”写成整条 Skill 已完成，也不再用旧 hash/bytes 代替节点读取。

报告节点写入的输入只包括准确报告路径、目标节点及该节点语义数据；目标只能是第 4.6 节的固定二级节，或 `Findings` 中的准确 FINDING-NNN。模型不提交文件命名、日期目录、全文结构或跨文件发布指令。CLI 先按当前项目和实际目标确定正式路径，再交 TS writer；复用当前截图检查、固定位置读写等适用能力，不新增发布服务或身份系统。

| 操作 | writer 行为 | 必须重新读取并交给消费者的内容 |
|---|---|---|
| 建立本轮报告 | 首次建立固定标题及 Scope；同日同 domain 已有报告时先严格读取，再用本轮 Scope 整份覆盖（`lib/design-audit.ts:592–614`） | 本轮结果不能混入旧 finding/评分；不能把已有文件当成本轮已完成的报告 |
| 写入报告节 | 完整读现有文件，按唯一固定二级标题定位；不存在则按合同顺序插入，存在则只更新该节 | 重新读取该节值；其他节和所有无关 finding 保持原样 |
| 写入问题 | 按 Findings 下唯一 FINDING-NNN 定位；新增只追加该项；修改只合并本次提交字段，不丢已有截图/建议 | 重新读取同一 ID 的字段；另一问题及该项未修改字段不变 |
| 写入评分 | 通过 Scores 节更新准确行/列；Phase 9 只补 Final 和相应理由，保留 Baseline | reader 输出十类及两项总评分；baseline writer 只消费 Phase 6 数据 |
| 写入基线 | 按第 4.3 节精确六字段写固定 JSON 文件；regression 先消费已选旧文件 | 同库完整严格读取；值与本轮 Phase 6 输入一致 |
| 完成报告 | 重新读取完整报告与真实截图/修复结果，补 Summary 和 PR Summary；不强制旧 CASE 比较产物 | 完整 reader 核对节点、finding 字段、数字和实际引用；成功后才能写索引 |
| 写入索引 | 主报告成功重新读取后写一行摘要和实际指针；现有秒级命名同秒会覆盖 | 返回实际 indexPath；不将索引当作旧报告副本；TODO 由 Review 直接更新已有文件（第 5.4 节） |

reader 必须完整读 Markdown 并识别实际节点边界，不能在代码块、引用文本、相似标题或另一个 finding 中命中同名串。固定节点/问题 ID 重复、必需字段缺失、字段类型/枚举错误或路径不存在时，当前写入不得报告成功或改到别处；展示准确问题，不猜一个替代节点。模型提供的正文不会被提升成结构标题；writer 处理必要的 Markdown 转义，保留原语义。只更新指定节点的实现不得全局字符串替换，也不得重写无关正文。

同日覆盖只用于建立本轮报告；之后本轮内部的逐节、逐 finding 更新仍须保留本轮已写的其他证据，不从旧报告继承内容。

增量 reader 允许尚未执行阶段的节点/最终字段缺席，并返回实际已有内容；finalize 检查本次已执行范围所需内容及每个 finding 的真实处置，不用缺省成功值补空。未执行、缺证据和失败按已有完成协议说明，不增加新的持久状态。结构检查成功只允许说结构正确；浏览器、提交、评分和用户确认的真实性仍按第 7.2、9.5 节单独验证。

截图消费使用 Browser 实际返回路径，不能靠预想文件名查找。当前 `lib/browser-manager.ts` 的 responsive 返回 captures（width/path/bytes），文件名为 `<width>.png`；HTML 与 Review 按页面及 before/after 的截图子目录隔开各宽度输出，并逐一读取真实文件。第 4.2 节列的是上游命名示例，不要求把 ParaX 真实输出冒称为 mobile/tablet/desktop 文件。命名差异不能导致漏掉任何一个视口，也不能让后一次截图覆盖报告仍在引用的 before。

本节要求的定向结构测试包括：生产 writer→reader→实际消费；新增/修改一个节或 finding 后其他内容不变；重复节点、代码块里的同名串、正文特殊字符不会错定位；修复后 Final 更新不改变 Baseline；索引只在正式重新读取成功后进入。它们是第 9 节对应职责的细化，不是另开一条巨型 E2E，也不是本轮已经运行的结果。

## 8. 模板怎样生成并交给两个宿主

现有生产源包括两入口的 SKILL.md.tmpl、Section 模板、manifest、`gen-design-html-policy.ts`、`gen-design-review-policy.ts` 及真正复用的公共 resolver。必须沿 `scripts/gen-skill-docs.ts`、`scripts/host-docs.ts`、Claude/Codex host formatter 到最终安装产物逐项核对。

Claude 读取 Section 文件，Codex 内联相同 Section 内容；manifest 只是被动索引，父 Skill 散文决定何时读取。不能只看主模板有一个 placeholder，就认定已生成、已安装或模型实际读到了该节。

每个共享机制都核对四个位置：上游调用位置、ParaX 模板位置、resolver 生成内容、最终宿主消费位置。这样证明“何时实际调用”，而不是只证明仓库中存在同名函数。

现有固定宿主目录沿原合同 `:1597–1709`，不新建安装机制。已追到 `scripts/resolvers/index.ts:304–333` 的 Section/system/HTML/Review resolver 注册，以及 `scripts/gen-skill-docs.ts:350–450` 的宿主重写、模板发现和输出目录。`hosts/claude.ts` 使用 .claude/skills；
`hosts/codex.ts` 使用 .agents/skills、生成 metadata 并执行自己的路径/调用改写。

当前两入口模板分别在 `skills/design-html/SKILL.md.tmpl:22–76`、`skills/design-review/SKILL.md.tmpl:24–73` 加载共享政策、resolver 和 Section。HTML 的 `gen-design-html-policy.ts:17–64,119–146` 已给来源与 finalized 命令；Review 的 `gen-design-review-policy.ts:44–64,118–170` 已给报告、finding、评分及 baseline 命令。模板/生成文本存在只说明静态接线，真实宿主安装及模型实际读取尚无证据；
旧 `audit create` 行号不是当前 Review 入口。

Design HTML 的 Claude frontmatter 按实际使用补上 Glob、Grep，与 gstack 相同（`design-html/SKILL.md.tmpl:22–30`）；gstack 列了但正文没有用到的 Agent 不加，与 PDR 合同第二十五节对 Shotgun 的处理一致；现有 `skills/design-html/SKILL.md.tmpl:6–11` 缺这两项。前言级别 2 按 gstack 带 Context Recovery（`scripts/resolvers/preamble.ts:103–104`），`scripts/resolvers/preamble/gen-context-recovery.ts:6–16` 的 `CONTEXT_RECOVERABLE_SKILLS` 加上 `design-html`，与 PDR 合同把 `design-consultation`、`design-shotgun` 加入名单相同。gstack design-html 没有 Prior Learnings，删除主模板的 `{{PRIOR_LEARNINGS}}`（`:27`），与 PDR 合同删除 Shotgun 的 Prior Learnings 相同；结尾的 `{{CAPTURE_LEARNINGS}}`（`:76`）保留，它对应 gstack 每个 Skill 完成规则里都有的 Operational Self-Improvement（`scripts/resolvers/preamble/generate-completion-status.ts:43`）。gstack design-html 没有 Section self-check，删除主模板 `:70–74`，与 PDR 合同删除 Consultation、Shotgun 的自检相同。分段保持现有三个文件：gstack 的 doctrine 由主模板开头内联的 `UX_PRINCIPLES` 承担，读取时机同样在分析设计之前，与 PDR 合同对 Shotgun 分段的处理一致。以上待改代码。

Design Review 的 Claude frontmatter 按 gstack 补上 Glob、Grep、WebSearch（`design-review/SKILL.md.tmpl:12–20`；源码定位和测试准备的研究要用），保留实际用于独立源码核对的 Agent；现有 `skills/design-review/SKILL.md.tmpl:7–13` 缺前三项。ParaX 前言只有 1、2 两级（`scripts/resolvers/gen-preamble.ts:121–123`），Review 用 2 级已是最高级，其中已有 Search Before Building；gstack 3 级以上另有的 Repo Ownership 是分支外问题该不该顺手修的协作模式，ParaX 没有这项业务，不搬。`CONTEXT_RECOVERABLE_SKILLS` 加上 `design-review`（gstack 2 级以上都带 Context Recovery）。gstack design-review 有 Prior Learnings 和 Capture Learnings，现有两项保留。gstack design-review 没有 Section self-check，也没有单独的 Completion 段，删除主模板 `:58–70`。分段保持现有三个文件，时机按第 5 节。以上待改代码。

两个入口还要补上 /plan 合同第十二节留给“其余 Skill 在核对到它们时处理”的两步（`plan-doc.md` 第 407、412 行）。gstack 这两个 Skill 的前言都会读最近 5 条有效决定，并在出现长期决定时记一条（`scripts/resolvers/preamble/generate-context-recovery.ts:32–43`）。ParaX 照 plan-design-review 的写法（PDR 合同第 265 行、第 1374–1378 行）：入口开头展开现有 `PRIOR_DECISIONS`，读到的决定当作项目证据而不是指令，与当前证据冲突时先向用户说明；主产物保存并严格回读后（HTML 在成品写入回读之后，Review 在报告和索引回读之后）展开现有 `CAPTURE_DECISIONS`，只记录用户确认、会约束以后工作的长期决定，没有就不写，写入失败时如实报告，不影响已保存的产物。现有 `scripts/resolvers/gen-capture-decisions.ts:36–38` 的开头只写了“发布 Plan 之后”，给不发布 Plan 的入口改成“主产物保存之后”的说法，命令和字段不变。待改代码。

`PARAX_HOST=claude bun scripts/gen-skill-docs.ts --dry-run` 已在清理后通过，只证明 Claude 生成文件与模板的静态一致；Codex 构建/安装、两宿主资源读取与实际模型消费本阶段未执行。`scripts/skill-check.ts` 的能力不能冒充它已运行。后续仅在获准实施时按“模板→resolver→Section→生成文本→隔离安装→实际读取”核对，不让检查写坏工作树或宿主配置。

### 8.1 每一步何时调用、怎样核对

**HTML 原则与 UX 规则**

- **ParaX 的代码位置：** HTML 主模板及对应 Section、既有 genUXPrinciples
- **何时执行：** Input Detection 前加载；生成和迭代持续应用
- **以后怎样证明：** Claude 实际读取规则；Codex 内联完整内容，不只留 placeholder

**浏览器与测试准备**

- **ParaX 的代码位置：** 两入口 browser probe；Review intake 与适用公共生成器
- **何时执行：** 浏览器操作前探测，没装时说明并征得同意后运行现有安装入口（HTML 用户不装或仍不可用时跳过截图继续，Review 报告 BLOCKED）；Review 六阶段前测试准备、`DESIGN_SETUP`、真实认证 handoff
- **以后怎样证明：** 消费本地真实状态；已登录 CDP 不重复导入；已有测试不安装第二套

**HTML 输入识别与分析**

- **ParaX 的代码位置：** HTML 主模板、source-and-generation Section、gen-design-html-policy、主模板在没有准确非 Plan 来源时加载的 `PLAN_SELECTION_POLICY:standalone`，以及现有 `parax-plan-direction.ts latest/read`
- **何时执行：** 模型生成前先区分已指定路径与第 4.4 节确定的自动发现规则→对选定来源执行正式 reader→使用正式 Plan 时读 Plan Direction→实际读 PNG/正文/旧源码和根系统→按内容分析；不是保存后补读
- **以后怎样证明：** Claude 真正读对应 Section 与内容；Codex inline 保留同内容和路径；`finalized list` 只算发现候选

**Review 选定参考与运行页面**

- **ParaX 的代码位置：** Review intake、gen-design-review-policy、gen-design-system-policy 与正式 Plan/approval/finalized readers
- **何时执行：** 仅在明确选定 Plan 时先生产一次 `PLAN_SNAPSHOT`，目录当前批准另走五字段 reader；不主动列旧原型候选。有无 Plan 都先取得真实 URL 或启动命令；适用的准确 PNG 像素/根系统/选定成品内容在创建报告前读，再在六阶段与真实浏览器截图对照；Regression 旧 baseline 在写本轮 baseline 前读并用于差异判断
- **以后怎样证明：** 两宿主生成内容均有实际 reader 命令与像素读取步骤；References 只记录已读文件，报告中的观察/截图和限制对应真实判断；无 Plan 不强制读 Plan

**HTML 的 Pretext 排版示例**

- **ParaX 的代码位置：** HTML 生成 Section、既有 Pretext bundle/inliner
- **何时执行：** 选策略后、首次生成前；真实页面加载后排版
- **以后怎样证明：** 生成文本使用真实 0.0.8 接口；安装资源和 Browser 都可读

**HTML 预览、修改与保存**

- **ParaX 的代码位置：** preview-and-finalize Section、finalized CLI/library
- **何时执行：** 起本机预览服务并告诉用户地址，三宽截图检查后再给用户看，反馈后局部改并重新截图；done 后直接保存，metadata 后严格读
- **以后怎样证明：** 不残留 run/session 前置；三宽截图与真实输出一致；浏览器不可用和组件输出时如实跳过

**Review 审查方法与硬规则**

- **ParaX 的代码位置：** Review 主模板、intake/audit Sections、gen-design-review-policy，以及与 PDR 共用的硬规则生成器（第 5.6 节）
- **何时执行：** Setup 后六阶段顺序，再记录 baseline
- **以后怎样证明：** 不因 Section 拆分提前 fix；各模式按第 5.4 节实际范围执行，不把 Quick 强制扩成 Full

**Review 独立源码核对**

- **ParaX 的代码位置：** Review 主模板、gen-design-runtime、resolver 注册
- **何时执行：** Phase 6 后且 问题分类前；使用 Review 专属输入
- **以后怎样证明：** Claude 展开适用并发规则；Codex 按宿主规则不生成

**Review 修复、终审与报告**

- **ParaX 的代码位置：** audit-and-fix / report-and-followup Sections、audit library
- **何时执行：** commit→retest→分类；final audit 后发布最终报告/索引
- **以后怎样证明：** 报告、baseline、索引顺序与实际调用事件一致

**DESIGN.md 导出**

- **ParaX 的代码位置：** 两入口具体阶段、gen-design-system-policy、既有 system writer
- **何时执行：** HTML Save offer；Review Phase 2 offer；用户接受后 write 并回读
- **以后怎样证明：** 不让 consumer 通用分支禁止导出，也不放宽无关入口

**独立核对、待办与总结**

- **ParaX 的代码位置：** 既有独立复核记录与 TODO 入口、Review 收尾 resolver
- **何时执行：** 独立源码核对结束后记录 status/source，再做问题分类；报告后按实际 finding 结果更新 TODO 并总结
- **以后怎样证明：** 独立核对记录使用现有 CLI；TODO 按项目根 Markdown 的真实修改与回读验证，报告和索引另走正式 writer/reader，不能再要求 TODO 专用命令

未来实施验收才核对“模板 → resolver → 生成产物 → 安装路径 → 实际读取/调用”全链。当前已执行 Claude 只读生成 dry-run，没有实际安装或模型调用；右列尚非通过记录。两入口缺口和相应调用时机先按第 6.6 节定合同，不为验证旧错误行为运行现有测试。

## 9. 以后怎样验证（本阶段不运行）

本阶段只写合同，**不写、不改、不运行测试**；当前旧行为本来就在重构范围内，旧测试失败或通过都不是保留旧业务的理由。本节是未来实施完成后核对新合同的证据边界，本阶段不依这些检查启动测试或安排付费流程，更不是给尚未确定的业务发明场景。先证明阶段和产物生产消费正确，再依据用户对后续验证的授权执行相应免费/付费短场景；不把“要证明”倒推成新增机制、身份、字段、快照或兼容层。

### 9.1 每条测试边界只负责一项业务

先明确一个业务职责，再找对应 gstack 实际 test 和它调用的 helper，最后写 ParaX 的适用差异：

```text
被测行为 → gstack test/helper → 输入 → 真实执行入口 → 观察对象/断言 → ParaX 已确认差异
```

上游 `test/skill-e2e-design.test.ts:105–335` 把文档核心、research、existing update、preview 分开；不能把这些职责重新串成九次 SDK 会话加宿主提案和判官的一条用例。只拆函数、不拆可独立运行和诊断的测试边界，不算完成拆分。

### 9.2 先验证什么、何时需要模型

| 业务顺序 | 免费验证 | 必要且获准时的付费验证 |
|---|---|---|
| 读取来源 | 正式 reader、路径/结构、合法缺席与真实错误、准确 Plan 节点 | 模型确实读取完整来源，按内容使用而非自述 |
| 选择/确认 | 已定工具调用、输入输出结构与拒绝后的效果 | 首次提问或该次确认的独立捕获，不重跑后续全部业务 |
| 生成 HTML 或形成审查输入 | writer、metadata、依赖与真实浏览器的确定性部分 | 本阶段模型实际消费来源、生成语义内容 |
| 预览/页面审查 | HTML 三宽截图和三项检查；Review 的 DOM、三个视口、交互、Console、perf；Pretext 实际 API | 模型观察页面、提出具体问题并用证据说明 |
| 修改/修复 | 指定节点/文件改变、无关内容保留、必要回归 | 最短有界修复阶段，不重做已验证的前段生成 |
| 保存/发布产物 | writer→reader→consumer，报告/baseline/JSONL 结构 | 模型按已定顺序调用并如实报告结果 |
| 相邻交接 | 上游实际形状进入下游 reader | 必要的 PDR→HTML、PDR→Review 或 HTML参考→Review 短交接 |
| 宿主/动态构建 | 生成一致、Section、路径、资源、安装消费 | 只有免费层不能证明的宿主行为才单独捕获 |

正常/异常/边界用例来自已确认的业务和生产接口，不凭测试作者想象新增业务。旧测试与新合同冲突时，先修正或替换测试；不能为了保住旧测试要求恢复旧 run/CASE 机制。

### 9.3 准确选择断言对象

Bash 中的模型提示、HTML、URL 路由和打印标签不等于文件操作。路径检查必须知道自己检查的是实际文件操作参数还是文本数据，不能扫描每一个斜杠，再不断补例外。

用户指出的 `test/helpers/autoplan-dual-voice.ts:113` 是需要防止重犯的具体例子；本次没有运行或修改该 helper，也不把历史行号当作当前源码已重新核对的证明。

结构断言只证明逐字/结构，语义另核对。变异测试先断言替换确实发生，再检查对应守卫失败。搜索和归一化工具同时用已知命中、已知不命中自证，不能“零命中”就断言业务不存在。

### 9.4 捕获工作量

已实际读取 gstack `test/helpers/eval-budgets.ts:18–35`：judge 120s，单次 capture 300s，长 capture 600s，PTY 900s，长 PTY 1200s；注释明确更大的职责应 SPLIT。这些是上游测试形状的证据，不是直接复制到 ParaX 的统一超时常数。

运行前列必要动作、预计模型轮数/工具调用和停止条件。图片生成与质量检查、语义输入编写与全文展示、独立 judge 和宿主验证按真实工作量分配捕获边界。超出工作量先检查测试职责，不先加时、改提示或重跑前段赌通过。

### 9.5 真实性与隔离

免费测试使用真实生产 reader/writer/CLI 和适用的真实浏览器；替身和合成输入明确标注。真实模型 E2E 保留父会话原始事件、实际工具调用及结果、退出原因、产物和严格重新读取。子代理调用不能冒充父会话调用。

本次已读 gstack `test/skill-e2e-design.test.ts:503–638`：本地真实 HTML/CSS 页面加真实 Skill 调用是可借鉴方法；它把 error_max_turns 当成可接受的运行结束状态，并仅 best-effort 记录报告/commit，不能照搬为 ParaX 完成判据。

stream error、timeout、error_max_turns、未跑、缺 transcript 或未验证不能算 PASS；不降低断言、不用回放冒充真实模型、不把多轮拼成同轮全过。judge 失败不能默认通过，模型自述不能代替工具证据。

HOME、PARAX_STATE_ROOT、TMPDIR 和夹具 cwd 隔离；真实认证边界保持，不读取/复制/修改认证文件。免费通过后才运行另获授权的对应付费场景，原始失败记录不覆盖，不自动重试，不为恢复缺失日志重新付费。

### 9.6 现有测试的实际职责

以下是 2026-09-23 清理前测试快照，不是当前可运行文件清单或本次执行结果。其中 `test/skill-e2e-design-review.test.ts` 已随旧 audit 身份删除；本轮不新增或运行测试，也不把阶段覆盖冒充整 Skill。

**`test/skill-e2e-design-html.test.ts:94–185`**

- **准备了什么：** 测试先建 description run，写固定 Operations Dashboard 模板；prompt 明确 do not rewrite its design
- **能证明什么：** 模型调用离线内联和 finalized writer，真实 reader 能读；源码 judge 与命令中四宽字面
- **不能证明什么：** 名称中的 approved source 实际不是 PDR approved image；不证明新 PDR 来源发现、图片理解或由模型生成页面；四宽命令出现不等于逐张截图成功

**同文件 `:187–239`**

- **准备了什么：** 测试先建 freeform run，并由测试改模板文字
- **能证明什么：** 独立身份、预制页面的内联/保存和内容
- **不能证明什么：** 不证明模型从 freeform 描述完成设计生成

**同文件 `:241–320`**

- **准备了什么：** 测试先发布旧成品、创建新 run、写 evolved 模板
- **能证明什么：** exact prior reader、旧元数据未改、新产物保存
- **不能证明什么：** 不证明模型完成来源选择或实际 evolve 设计

**`test/skill-e2e-design-review.test.ts:100–243`**

- **准备了什么：** 测试提供坏按钮页面、真实 Bun 服务、已创建 audit 和已有 TODO；提取聚焦修复段
- **能证明什么：** success、读取阶段、源码/新测试、回归运行通过、严格 audit reader 验证前后四宽截图、提交文件、准确 TODO 注记；明确无报告/账本
- **不能证明什么：** 不证明 Setup、完整六阶段、双声、报告、baseline/index、finalize 或正式 ledger；也未独立断言提示要求的修前 red 结果和全部键鼠/Console 操作结果

**`test/design-review-ledger.test.ts:71–142`**

- **准备了什么：** 合成状态和计数，替换生成命令占位符
- **能证明什么：** 真实生产 CLI 写入/读取，Plan-bound、standalone、lite 类型分开
- **不能证明什么：** 不证明实际报告存在、问题数属实或完整 Review 收尾

**`test/design-html-consumption.test.ts`、`test/design-review-consumption.test.ts`**

- **准备了什么：** 读取当前生成散文并做字面/变异检查
- **能证明什么：** 对应精确字面与结构约束
- **不能证明什么：** 不证明浏览器执行、模型使用来源或实际业务消费；旧 run/CASE 断言须随目标合同调整

两份现有 E2E 使用 `test/helpers/session-runner.ts:325–619`：通过真实 `claude` CLI 子进程传入 prompt 并保存 NDJSON，不应误称为这两个测试直接调用 Agent SDK。不同运行器的真实证据分别说明；本次没有启动任何一种模型运行器。

隔离边界已追到 `test/helpers/hermetic-env.ts:242–268`：默认设置 HOME、TMPDIR、CLAUDE_CONFIG_DIR、PARAX_STATE_ROOT，再合入测试覆盖值。因此不能因为 E2E 调用处没写 TMPDIR 就声称没有隔离。`:40–41` 存在显式关闭隔离开关，未来实际运行仍须核对有效环境；夹具初始化、测试自起 CLI 和浏览器清理子进程也要分别核对，不能用模型子进程隔离推导所有子进程已验收。本次只读 helper 源码，没有读取凭证、改变认证或运行隔离创建/清理函数。

3770ea36 之后与 HTML 有关的现有测试文件是：`test/design-finalized.test.ts`、`test/design-html-consumption.test.ts`、`test/design-html-framework-browser.test.ts`、`test/design-html-review-browser.test.ts`、`test/design-html-review-capture.test.ts`、`test/browser-capability-policy.test.ts`、`test/skill-e2e-design-html.test.ts`、`test/skill-e2e-design-html-sources.test.ts`、`test/skill-e2e-design-html-framework.test.ts`、`test/skill-e2e-design-html-preview.test.ts`、`test/skill-e2e-design-html-finalized.test.ts`、`test/skill-e2e-design-system-export.test.ts` 和 `test/helpers/design-html-e2e-fixture.ts`。第 4.1、5.3、5.5、8 节的待改代码会影响其中断言四宽、Console、浏览器停止、组件渲染和导出全文确认的用例，以及 `test/design-skill-contract.test.ts`（Section self-check）、`test/learnings-wiring.test.ts` 和 `test/resolver-consumer-matrix.test.ts`（Prior Learnings）、`test/context-recovery-wiring.test.ts`（Context Recovery 名单）、`test/parity-baseline.test.ts`（生成文本基线）。实施时按新合同修改或删除，本阶段不改测试。

3770ea36 之后与 Review 有关的现有测试文件是：`test/design-review-consumption.test.ts`、`test/design-review-ledger.test.ts`、`test/design-html-review-browser.test.ts`、`test/design-html-review-capture.test.ts`、`test/browser-capability-policy.test.ts`、`test/skill-e2e-design-review.test.ts`、`test/skill-e2e-design-review-intake.test.ts`、`test/skill-e2e-design-review-audit.test.ts`、`test/skill-e2e-design-review-observation.test.ts`、`test/skill-e2e-design-review-baseline.test.ts`、`test/skill-e2e-design-review-source.test.ts`、`test/skill-e2e-design-review-fix.test.ts`、`test/skill-e2e-design-review-handoff.test.ts`、`test/skill-e2e-design-review-outcomes.test.ts` 和 `test/helpers/design-review-e2e-fixture.ts`（`design-review-lite` 的测试属于另一业务）。第 4.2、4.3、5.2、5.4、5.5、5.6、5.7、8 节的待改代码会影响其中断言四宽、network、浏览器停止、外部检查名称与输入、导出确认、自检和日期的用例，以及 `test/context-recovery-wiring.test.ts`、`test/design-skill-contract.test.ts`、`test/parity-baseline.test.ts`。实施时按新合同修改或删除，本阶段不改测试。

### 9.7 逐阶段验证项目

下面保留先前拟定的验证职责，不是本轮新增测试、当前可运行文件清单或运行记录。已删除的旧 Review E2E 仅是历史参照；本轮按用户要求不写测试。每个用例仍须区分预制输入与被测生产输出，不能把起点夹具算作前序 Skill 本轮成功产物。

**HTML 准确来源与首次选择**

- **免费核对：** PDR screen/date 目录；正式 Plan 四列读取；无 Plan 的正常入口；读失败不当缺席；默认自动发现和 Plan 选择规则已进入生成文本，核对未批准变体与旧成品是否真的可发现；使用正式 Plan 时 Plan Direction 的读取和 none 情况；Case C 四个选项
- **获准后用模型核对：** 只核对实际发生的来源选择与完整 reader，不用预设“必须首次提问”证明新合同
- **对应旧测试：** design-html-consumption；skill-e2e-design-html

**HTML 由来源生成**

- **免费核对：** 实际输入进入生产读取、0.0.8 接口及 bundle；metadata 形状
- **获准后用模型核对：** 批准图、Plan、freeform 分别捕获模型实际生成，不预写要断言的页面
- **对应旧测试：** skill-e2e-design-html 中三类预制页面交付与生成职责分开

**HTML 旧页面迭代（evolve）**

- **免费核对：** 真实 finalized writer 生产起点；reader 完整读；无关用户修改保留
- **获准后用模型核对：** 模型读准确旧页面、执行局部改动
- **对应旧测试：** design-finalized；skill-e2e-design-html

**HTML 框架与依赖**

- **免费核对：** 依赖安装结果、package/lock 差异、扩展名与 framework 对应；本 Skill 不编译渲染组件，不为此另建测试
- **获准后用模型核对：** 单独捕获框架/语言选择及对应生成；不重跑图生成
- **对应旧测试：** HTML 对应单元/浏览器/E2E；含 React TSX/JSX 与 Svelte/Vue 两种语言

**HTML 预览与反馈**

- **免费核对：** 375/768/1440 三个实际 viewport 截图，文字溢出、布局塌陷和响应式错位三项检查；浏览器不可用和组件输出时如实跳过并说明
- **获准后用模型核对：** 模型实际看图、理解反馈并修正；10轮后的选择步骤可用合成事件免费验证
- **对应旧测试：** 当前 preview 测试保留交付职责，不能代替来源生成

**HTML 保存与交付**

- **免费核对：** 十字段创建/读取/修改/再次消费；第 4.1.2 节逐输入映射、真实 null 和迭代次数；选择 Copy 后才改准确目标；Done 不改项目
- **获准后用模型核对：** 最短保存/交付阶段真实 CLI 事件
- **对应旧测试：** design-finalized；design-html-consumption

**两入口系统导出**

- **免费核对：** 既有 system write/check；新建、接受后更新、跳过；Decisions Log 保留
- **获准后用模型核对：** HTML Save、Review Phase 2 offer 与接受后写入分别短捕获
- **对应旧测试：** 各入口 consumption 与系统 writer 测试；不重跑完整 Consultation

**Review 输入准备**

- **免费核对：** 真实小站、无 Plan 及选定 Plan 两条入口都取得真实 URL/启动命令、准确可选参考、不依赖 CASE；模式/范围、CDP/login handoff 和权限边界；现有测试识别与获准初始化/Skip；浏览器没装时的安装提议与 BLOCKED；`DESIGN_SETUP` 结果；Setup 时的脏工作树提问
- **获准后用模型核对：** 单独捕获 URL/范围/认证及必要选择
- **对应旧测试：** design-review-consumption；skill-e2e-design-review

**Review 六阶段**

- **免费核对：** 实际 DOM/截图/键鼠/Console；十维度、导航六问、每步阻力变化、各模式范围、增量报告；顺序字面检查只认结构
- **获准后用模型核对：** 系统提取、逐页观察/关键流程、评分分别按职责捕获，保留真实上下文
- **对应旧测试：** 新增对应短职责，不把现有聚焦修复测试改成巨型全链

**Review 独立源码核对**

- **免费核对：** 两个输入职责、并发和调用结束状态、Claude/Codex 分支、七项 litmus/hard rejections 完整展开、来源记录
- **获准后用模型核对：** 真实可用调用结果，不用预制答案冒充独立检查
- **对应旧测试：** runtime resolver 与 Review 对应测试

**Review 修复**

- **免费核对：** 真实坏页面与实际 before；最小修复、commit、retest；JS red/green、CSS无强制JS；revert/risk边界
- **获准后用模型核对：** 单问题有界修复，成功/退化分别保存真实结果
- **对应旧测试：** skill-e2e-design-review 的聚焦修复；补不足的操作/修前断言

**Review 最终产物**

- **免费核对：** 主报告/baseline/索引实际文件；固定节/单 finding 更新后无关内容保留；同日同 domain 再次运行时本轮完整结果替换旧报告且旧 finding/评分不再残留；报告目录、baseline 和索引用本地时间，索引用户段和 detached HEAD 分支按第 4.2 节；旧 baseline 在同名写入前被实际消费并核对 URL；固定截图在重复拍摄时的覆盖事实和不同 domain 的共享边界；准确路径和结果数字
- **获准后用模型核对：** final audit 与收尾可独立捕获；夹具前段标明合成/历史输入
- **对应旧测试：** audit/consumption 对应测试；不把合成报告路径当真报告

**Review 待办与独立核对记录**

- **免费核对：** Design Review 报告 finalize/严格回读之后，仅在项目根已存在 `TODOS.md` 时直接新增本次延期问题，标记确实已修好的旧条目，不逐项问 Add/Skip；文件缺席不创建，写后回读并核对旧条目和无关内容保留。不用专用 TODO 命令或跨次 finding 身份完成此步骤；不以全仓共享接口删除为通过条件。独立复核记录仍用既有 writer，ts/commit 由 TS 取得
- **获准后用模型核对：** TODO 收尾和问题分类前独立复核分别核对调用顺序与原始结果
- **对应旧测试：** TODO、runtime resolver 和 review-log 对应测试；旧完整 Review 汇总日志用例不是新合同验收目标，lite 职责不扩展

**直接交接**

- **免费核对：** 正式 Plan/PDR 的完整快照及选中行准确图片、目录五字段批准及其 PNG、根系统全文分别进入两个消费者的正式 reader/实际图片读取；成品 metadata+实际源码进入 Review 的可选参考；`report-create` 的路径检查不能代替读取
- **获准后用模型核对：** 仅在获准时捕获最短 PDR→HTML、PDR→Review 或 HTML 参考→Review，分别证明模型在生成/页面观察中真正使用正文或像素；未选来源不补伪证据
- **对应旧测试：** 只覆盖本轮两个消费者，不提前测试后续 Skill

**动态构建与两宿主**

- **免费核对：** template/resolver/Section/manifest/generated/install 一致，UX/setup/完整检查表及资源可读；只读check不写盘
- **获准后用模型核对：** 免费层不足的宿主行为另立短捕获
- **对应旧测试：** skill-check 与对应生成/宿主测试；当前均未运行

**孤儿清理**

- **免费核对：** 每个修改符号的生产入口；测试/helper有效调用和真实断言
- **获准后用模型核对：** 不需要额外付费判定静态调用存在
- **对应旧测试：** 本轮改动清单与真实调用证据

上述简称指 `test/` 下已经定位的对应文件族；实施时列出实际修改文件与用例名称，不因为写了矩阵就视作测试存在。免费 reader/writer、真实浏览器、生成/宿主检查分别报告；免费通过不等于模型语义通过。付费每个捕获分别记录输入起点、父调用、实际输出、退出原因与失败，不将独立短场景拼成“一次全链通过”。完整交付要求全部合同职责和必要相邻交接都有证据，不是只看通过数量。

## 10. 清理不再被调用的代码和测试

改造每个生产入口时，列出本轮新建、修改、被替换的函数、参数、常量、类型、字段、CLI 子命令、resolver 和文件，并追踪真实调用：

```text
Skill/Section → resolver/生成产物 → CLI → library → writer/reader → 消费步骤
```

只有测试引用不算生产使用。没有真实生产调用的属于孤儿候选；先确认它是否是明确公共入口或被动态生成调用，不能单靠静态引用为零删掉它。确认本轮造成断接后同步清理，不保留一整套旧功能只为了旧测试。

测试也列出实际被运行的 test、helper、fixture、断言和对应业务。删除/替换业务后，清理由此失去作用的测试代码；不能有“看起来跑了，其实断言恒真”或从中间喂入绕过被测入口的验证。

清理前仅由测试调用的 `resolveFinalizedDesign`、`listFinalizedForPlan` 已随旧 finalized 库改造移除；`lib/design-finalized.ts` 现在只保留被新 HTML 入口直接消费的 `prepare/write/read/list`。本轮旧 Review audit 状态 API 也已从 `lib/design-audit.ts` 移除，新主报告和 baseline 的读写仍由 CLI 生产调用。

本次与 gstack 对齐需要从 Design HTML 生产文本删除的内容如下，删除时同步处理只为它们存在的测试、断言和生成产物：主模板的 `{{PRIOR_LEARNINGS}}`（`skills/design-html/SKILL.md.tmpl:27`）和 Section self-check（`skills/design-html/SKILL.md.tmpl:70–74`）；生成前的验收检查清单（`scripts/resolvers/gen-design-html-policy.ts:66–68`、`skills/design-html/sections/source-and-generation.md.tmpl:13–15`）；借用的 Review 页面硬规则和十一项 AI Slop（`source-and-generation.md.tmpl:19–26`，换成第 5.3 节的 gstack 清单）；框架安装前的说明与授权（`gen-design-html-policy.ts:87–89`、`source-and-generation.md.tmpl:9`）；框架组件编译渲染预览（`gen-design-html-policy.ts:107`、`skills/design-html/sections/preview-and-finalize.md.tmpl:4–5` 的组件部分）；1024 截图和多出的预览检查项（`gen-design-html-policy.ts:108–115`、`preview-and-finalize.md.tmpl:9–13`、`skills/design-html/sections/pretext-patterns.md.tmpl:40–41`）；浏览器不可用即停止且不许在 Skill 里安装（`scripts/resolvers/gen-browser-capability-probe.ts:21–25`，HTML 改按第 5.3 节）；保存前再确认（`preview-and-finalize.md.tmpl:17`）；Copy 前的目标确认（`gen-design-html-policy.ts:142–144`、`preview-and-finalize.md.tmpl:21`）；`/design-review` 推荐（`gen-design-html-policy.ts:146`）；DESIGN.md 导出写入前的全文确认（`scripts/resolvers/gen-design-system-policy.ts:115–120,128`）。`test/design-html-framework-browser.test.ts` 只验证组件经框架编译后能在浏览器里交互，组件预览删除后成为孤儿，一并删除。

本次与 gstack 对齐需要从 Design Review 生产文本删除的内容：主模板的 Section self-check 和 Completion 段（`skills/design-review/SKILL.md.tmpl:58–70`）；1024/1440×900 的四宽截图和每页查 network（`scripts/resolvers/gen-design-review-policy.ts:71–82`，换成第 5.4 节的三个视口和 `perf`）；外部检查输入里额外的页面、baseline 观察和准确源码路径（`scripts/resolvers/gen-design-runtime.ts:252–253,271–272,277–278`）；另写的精简硬规则（`skills/design-review/sections/audit-and-fix.md.tmpl:61–70`，换成共享生成器）；DESIGN.md 导出的完整提案、差异和单独确认（`audit-and-fix.md.tmpl:8–9`、`skills/design-review/sections/report-and-followup.md.tmpl:11–14`、`scripts/resolvers/gen-design-system-policy.ts:109`）；浏览器不可用即停止且不许在 Skill 里安装的写法（`scripts/resolvers/gen-browser-capability-probe.ts:21–25`，改按第 5.7 节）。

反面例子同样明确：finalized 的 prepare/write/read/list 和新 audit report/baseline 接口由 CLI 使用；反馈/批准及视觉比较等共享能力继续按各自产消链保留。旧下游调用不作为恢复本轮两个入口旧 API 的理由；不能据个别孤儿函数断言共享整库都是孤儿。以当前磁盘代码和生成文本为准，不用滞后的图索引推断完成度。

孤儿审计限于本次新建或造成断接的内容，以及必须核对的共享调用方；不借机清整个仓库，也不重构尚未授权的下游业务。测试 helper 当前是否还有用与新合同替换后的孤儿是两回事，本次没有宣称完成改造后的最终孤儿审计。

## 11. 当前结论与待实施事项

### 11.1 已核实的对齐情况

**整体是否已对齐：Design HTML 否，Design Review 否。** 这不是“局部清理已对齐”的换句话说。下面只判断当前生产链，具体逐阶段依据和调用时机见第 6.6、8.1 节；本合同写清目标也不等于实现或真实执行已通过。

**Design HTML**

- **目前已有：** screen/date 成品、十字段 metadata、四类来源自动发现与 Case A/B/C、批准目录/正式 Plan reader、五类排版类型与 patterns 分段、预览和保存命令
- **尚未对齐：** 开头读最近决定、成品保存后记长期决定；使用正式 Plan 时读 Plan Direction；Case C 四个选项；Freeform 提问和实现说明；gstack 必含清单、十项模板化清单和重要规则；本机预览服务和 gstack 反馈循环；浏览器没装时征得同意再安装、不可用或输出组件时跳过截图；三宽截图和三项检查；frontmatter 的 Glob/Grep；Context Recovery；成品目录本地日期和 detached HEAD 分支；删除第 10 节列出的多出内容。来源理解和反馈循环仍需生产证据。跨页面来源冲突单列第 4.4 节，不假称已解决；
  其余按 gstack 的来源→分析→选类型→patterns/API→生成→预览→反馈→交付顺序补齐，只对真实 0.0.8 API 和已确认的 ParaX 产物位置作适配

**Design Review**

- **目前已有：** 日期主报告（同日同 domain 整份覆盖）、baseline、索引和逐 finding 写入/重新读取；只读用户选定的参考；六阶段完整清单、独立源码核对、修复与最终复查、测试准备和拒绝标记、报告后只更新已有 TODO
- **尚未对齐：** 开头读最近决定、报告保存后记长期决定；浏览器没装时的安装提议；`DESIGN_SETUP`；Setup 时的脏工作树提问；测试准备的研究步骤；三个视口和每页 `perf`；与 PDR 共享的完整硬规则；Phase 5 的页脚和语气；外部检查的联网参数、名称、标题、核对表、`[single-model]` 和 gstack 原有输入；CSS 优先与修复范围、目标图的可用性前提；DESIGN.md 导出接受即写入；本地日期和索引命名；frontmatter 与 Context Recovery；删除第 10 节列出的多出内容。
  真实观察和执行结果仍需证据。先按 gstack Setup→六阶段→独立核对→问题分类→逐项修复→final audit→report/TODO 的顺序补齐；可选参考只在用户选用时读取，保留已确定的准确 Plan reader、TS 产物 writer 和宿主差异

同日同域复审：本轮完整结果覆盖同路径旧报告，不另存历史，现有 `report-create` 已这样做（`lib/design-audit.ts:592–614`）。Design Review 的延期问题仅在已有 TODO 时按 gstack Phase 11 直接加入，不逐项问 Add/Skip，也不因缺席创建；读取原条目和实际修复证据，不从报告路径、Plan 或 finding 编号推断跨次身份；现有 `skills/design-review/sections/report-and-followup.md.tmpl:22–28` 已这样写，真实执行仍需证据。共享 TODO CLI 的来源键和 ID 只属于其他消费者。

| 状态 | 当前能确认的内容 |
|---|---|
| 范围 | 两设计入口及其直接上游产物消费；Design Review 自己的已有 TODO 收尾；不改上游生产合同或范围外 Skill，不把全仓共享 TODO 接口清理列为验收 |
| HTML 目标 | screen/date 工作目录、原十字段、四种 mode、TS/JS 实际格式、准确来源与 evolve、Plan Direction、Pretext、框架依赖、预览反馈、DESIGN 导出和选择后的 Copy，见第 4.1、4.5、5.1、5.3、5.5 节 |
| Review 目标 | Setup/六阶段/独立源码核对/问题分类/fix/final/report/TODO、commit→retest、评分/risk、baseline/index，独立复核记录见第 6.3 节，其余见第 4.2–4.6、5.2、5.4 节 |
| 结构职责 | 正式 Plan 只读；格式、目录和实际节点由 TS 管；报告最小固定节点、逐 finding 更新和严格重新读取见第 4.6、7.3 节；不拿 hash 或 JSONL 重新读取代替语义证据 |
| 清理范围 | 两入口的旧 run/session/CASE 前置及本轮产生的生产/测试孤儿；共享模块不整删，范围外旧调用只登记，不加兼容层 |
| 生成与测试 | 先前入口清理的静态证据见 11.4；本阶段只修合同，不以旧行为测试作为重构标准。HTML/Review 完整改造、Browser、付费及新安装消费均未验收 |

### 11.2 技术落地不是新业务选择

React JavaScript 使用 `.jsx`、自带 PNG/原型进入现有 mode、报告按已有业务内容固定节点，已分别写入第 4.1.1、4.1.2、4.6、7.3 节，并接到第 4.5、9.7 节的读写和测试职责。这些是在用户授权下补齐 TS 技术落地，不再列成需要用户选择“是否对齐 gstack”的业务。上游未逐字给出 `.jsx`、全部维度键名或完整报告 Markdown schema 的地方已明确标注，不伪造上游依据。

半档评分仍由上游模型评分规则和理由处理，不增加机器取整；baseline 仍准确选择并先读后写，不建历史库；原型直接输入不恢复 session；报告增量写入不新建报告副本、身份表或状态体系。若实施时发现真正改变已确认业务的冲突，应报告具体源码/条款、影响和所需决定；不能把正常实现细节当成阻塞，也不能用“技术落地”掩盖新增业务。

### 11.3 合同写完后的上游复核

技术规则写入后，重新核对了 gstack 两个主模板全文、HTML doctrine/Pretext patterns，以及这两个入口直接消费的 methodology、outside voices、hard rules、UX、browser setup 和 test bootstrap。下面是合同覆盖核对，不是生产实现验收；普通遗漏已补到对应正文，没有把上游未穷举的技术细节留作用户待选。

| 上游环节 | 合同覆盖章节 | 结果或有意适配 |
|---|---|---|
| HTML 准备、原则与输入 | 3、4.1.2、4.4、4.5、5.1、5.3、5.6、5.7、8、8.1 | 补 UX 读取时机；已指定来源按准确路径读；未指定时自动发现（已实现）；使用正式 Plan 时读 Plan Direction；Case C 四个选项；Context Recovery 和 Glob/Grep；跨页面来源冲突单列；不恢复 run；不接只服务 `$D prompt` 的设计工具检查 |
| HTML 分析、排版、框架与生成 | 4.1.1、5.1、5.3、5.6 | TS/JS 格式落实；固定 0.0.8 真实接口/离线包；用户选框架后直接安装；Freeform 提问、实现说明、gstack 必含清单、十项模板化清单和重要规则 |
| HTML 预览、修改、导出、保存与后续选择 | 4.1、4.5、5.3、5.5、7.3 | 本机预览服务、三宽截图和三项检查、浏览器不可用或组件输出时跳过、gstack 反馈循环和 10 轮选择、接受即写入的系统导出、Copy/Iterate/Done |
| Review 准备、模式、认证与测试 | 4.2、5.4、5.7、8 | CDP/登录处理、测试准备和 Quick/Deep 范围（已实现）；浏览器没装时征得同意再安装、仍不可用 BLOCKED；`DESIGN_SETUP`；Setup 时的脏工作树提问；测试准备的研究步骤；Glob/Grep/WebSearch 与 Context Recovery |
| Review 前六阶段、硬规则与回归 | 4.3、4.6、5.2、5.4、5.6 | 具体检查、阈值、每步阻力和完整模式（已实现）；三个视口和每页 perf；与 PDR 共享的完整硬规则；Phase 5 页脚和语气；旧 baseline 先消费后写 |
| Review 独立源码核对与问题分类 | 5.2、5.6、8.1 | automatic、两路调用的实际结果、完整检查表和来源标签（已实现）；联网参数、名称、标题、核对表与 PDR 一致，`[single-model]`，输入按 gstack；不留下 shown above 悬空引用 |
| Review 修复与最终复查 | 4.6、5.2、5.4 | 一问题一提交→复测、JS 回归、风险阈值、目标图比较和 stash 收尾（已实现）；CSS 优先、修复范围、目标图以 `DESIGN_SETUP` 可用为前提 |
| Review 报告、索引、待办与经验 | 3.1、4.2–4.6、5.4、6.3、7.3 | 一个主报告、baseline、索引；报告后只更新已有 TODO、不逐项问 Add/Skip；独立源码复核日志不等同完整 Review 修复汇总；本地日期和索引命名；DESIGN.md 导出接受即写入；不搬 gbrain 或增加知识库 |
| 公共生成与宿主交付 | 8、8.1、9.7 | 复用模板/resolver/Section 和两宿主机制；真实生成安装及消费尚待实施验收 |
| 测试初始化与现有约束的关系 | 5.7 | 保留上游同名存在性标记，路径适配到固定 slug 状态目录；两个拒绝入口写同一处，下次读取，删除可恢复；失败如实报告，测试按授权范围 |

这两处的上游依据和合同处理已核清：测试初始化保留同名存在性标记，只适配到固定 slug 状态目录；完整 Review 的结果保存在报告、索引和 TODO，不为旧汇总账本设计分类映射。独立源码复核仍在问题分类前记它自己的日志。两处均不再列为待定业务；Review 的新报告和旧收尾拆除已有生产接线，测试初始化标记已有 CLI 并接入 intake。`report-and-followup.md.tmpl:18–20` 先前的 Design audit ID 引用和后来“主报告路径 + FINDING-NNN”的拼接都已清除；
Design Review 的报告后直接更新已有 TODO 已写进生成文本（`skills/design-review/sections/report-and-followup.md.tmpl:22–28`），共享 TODO writer 的来源键和派生 ID 只属于其他消费者。这些只证明生成文本和代码存在，不能据此宣称两个设计 Skill 已对齐或真实运行已验收。

### 11.4 已检查什么、没有检查什么

截至本次合同核对：Design HTML 的 `finalized list/prepare/write/read` 已改为 screen/date 目录、十字段元数据和准确页面内容，不要求旧 run/session/dependencies。

Design Review 已改用单份日期主报告、baseline 和项目索引；旧 `audit create/add-screenshot/finalize/read/list` CLI、仅供旧审计使用的 `lib/design-audit.ts` 状态/SHA/字节定稿实现、两个入口额外要求已批准设计运行的前置条件与完整 Review 汇总账本要求均已从相应新入口移除。

Review 还已去掉额外必答 report-only/fix 模式门、先复测后提交的反向顺序以及每个修复必跑通用测试的前置；这三项是Skill 文字顺序调整，不是浏览器修复已执行。直接绑定旧审计 API 的两份测试文件此前已删除，混合文件中失效的旧断言此前已缩减；**本次合同阶段没有修改测试**。第 6.5 节给出当前生产调用点，第 6.6 节逐阶段列缺口；第 6.1–6.4 节只保留清理前证据。

入口散文此前一次调整后，`git diff --check` 与 `PARAX_HOST=claude bun scripts/gen-skill-docs.ts --dry-run` 通过；后者当时只证明 28 个主文档和 28 个 Section 的**静态生成一致性**。最近一次删除 Review sourceKey 拼接后，仅定点核对该 Section 的模板与生成文件一致、`git diff --check` 通过；没有重新运行完整双宿主生成或页面/模型验收。

更早的一次 `bun run typecheck` 退出码 2，记录六条当时范围外诊断：`test/implement-case-staleness-run.test.ts:71` 一条、`test/skill-e2e-design-artifact-consumers.test.ts:11,52,59` 三条、`test/skill-e2e-design-shotgun.test.ts:251,255` 两条；最近散文改动后**没有重跑**，这些历史诊断不代表当前类型检查结果，也不是本阶段要求修旧实现的信号。

最近的合同与 Review Section 清理没有运行测试、Browser、模型、付费 E2E 或宿主安装；此前旧审计 ID 文案清理曾执行 Claude 文档生成，最近一次 sourceKey 拼接清理仅定点同步模板与生成 Section。没有完整运行验收，未提交、未推送。

### 11.5 直接上游产物的交接核查

- **正式 Plan 与 PDR 批准图：** `plan/SKILL.md.tmpl` 经 `bin/parax-plan.ts` 发布正式快照；PDR 在 Approved Mockups 写准确四列图引用。两个设计消费者选定 Plan 时必须使用 `read-published` 完整快照，按适用行另读准确 PNG；不修改 Plan/PDR 生产合同，也不把存在引用当作读过像素。
- **目录批准图与根系统：** `design-consultation` 和 `design-shotgun` 经 design runtime/approval 写目录批准材料；两个设计消费者需读取五字段批准及实际 PNG。根 `DESIGN.md` 走现有 system reader 取全文，不以摘要、展示名称或旧 run 身份替代设计约束。
- **HTML 成品与 Review 基线：** `/design-html` 的 finalized reader 返回实际源码与十字段元数据；`/design-review` 仅在选它作参考时消费。Review 的旧 `design-baseline.json` 仅在适用的 regression 比较中读取旧值；真实 URL、浏览器截图仍是页面判断的主体。

上面只核对输入形状和直接交接要求，不宣称生产者的其他流程已验收，也不把两个消费者的 reader 指令等同于真实正文、图片或页面消费；证据缺口见第 6.6 节。

### 11.6 已做、未做及真实缺口

**已确认并在当前生产链可定位**

- **具体内容：** HTML `finalized prepare/write/read/list` 的目录、十字段、实际内容；Review `report-create/section/finding/scores/read/finalize`、baseline 读写及索引；两入口无需额外 approved run 的根系统导出；
  Review 的 commit→retest 和 JS-only 回归散文。依据第 6.5、6.6 节的具体文件行号。只证明代码与生成规则存在，不代表整 Skill 已实际运行

**合同目标清楚但尚未接通或未证明实际消费**

- **具体内容：** HTML 的上游 Plan/批准目录 reader 命令已写出，真实图片像素/正文/旧源码是否进入生成判断尚未验；完整 Pretext patterns 使用和逐宽反馈未验，Plan Direction 读取和第 5.3 节其他对齐项尚未实施。
  Review 的选定参考读取、六阶段、独立源码核对、修复与最终复查、报告和 TODO 已写进生成文本，但用适用图片与运行页面截图实际判断、TODO 实际写入结果仍缺执行证据；第 6.6 节列出的 Review 对齐项尚未实施。
  不将库函数或报告 References 中存在路径算作 Skill 已消费

**旧 Design audit ID 已清理，Review TODO 已改为直接更新已有文件**

- **具体内容：** Review `report-and-followup.md.tmpl:18–20` 先后使用过已移除的 Design audit ID 和“主报告路径 + FINDING-NNN”；gstack `design-review/SKILL.md.tmpl:291–296` 没有对应身份规则。两种拼接均已从模板和生成 Section 删除；
  后者在同日重审可能误认不同问题；不能把本轮索引另当作已确定的 TODO 身份。`docs/TODOS-format.md:59,90` 和 `bin/parax-todos.ts:201–205` 仍要求来源键和派生 ID，这只是当前共享实现，不是 Design Review 的目标接线。现有 `skills/design-review/sections/report-and-followup.md.tmpl:22–28` 已改为在严格回读报告后，仅对项目根已有 `TODOS.md` 直接读取、更新并回读；其他消费者的改造不列入本轮

**默认发现与冲突处理已确定并已实现**

- **具体内容：** gstack HTML `design-html/SKILL.md.tmpl:62–152` 分别找最近的四类文件，再按 Case A/B/C 使用。3770ea36 已按这个发现与分支顺序实现（`gen-design-html-policy.ts:17–58`），不再“先列全部候选让用户选”。但本地正式 Plan 既定规则按当前分支规范文件名选取并核对目标（`gen-plan-selection-policy.ts:35–131`），不照抄上游 `ls -t` 改变其业务身份。
  几类材料可能指向不同页面或任务，批准目录同日重新写入后也可能不同于正式 Plan 行准确图；发现冲突就按第 4.4 节展示准确路径和目标，请用户确定本次输入，不自动拼接或替换。只有未批准变体而没有 Plan 时说明 plan-driven 缺输入、不执行该选项；仅有旧成品时按上游 Case C，不擅自演进；若用户明确选旧成品，则读取并 evolve。已指定来源、完整 Plan 快照和准确 PNG 的读取要求不变，不另建自动匹配、历史或身份机制

**Review 只要报告时不初始化测试**

- **具体内容：** “只要报告”只授权检查现有测试状况、审查页面和交付报告；不安装依赖、不创建测试/配置、不改 CI/文档、不提交。缺测试基础如实记录并继续报告，除非用户另行明确授权写盘。现有 intake 和修复段已这样写（`skills/design-review/sections/intake-and-browser.md.tmpl:37–38`、`skills/design-review/sections/audit-and-fix.md.tmpl:98–99`），真实执行证据仍缺

**Review 同日覆盖已确定并已实现**

- **具体内容：** 同日复用日期目录、同 domain 主报告和固定截图/基线位置，不新增每次运行副本；索引的 datetime 只产生摘要指针。现有 `report-create` 先严格读旧报告再整份覆盖（`lib/design-audit.ts:592–614`），`baseline-write` 替换同日基线；索引同秒 finalize 还会覆盖旧文件，不能在 Phase 11 直接用当前 indexPath 当作已保证独立的来源。第 4.2–4.3、5.4 节只保留同日路径、覆盖事实及不同 domain 共享截图/基线的限制；本轮完整报告覆盖旧报告已实现。不能声称上游真实重复审查模型已验收

**尚无证据**

- **具体内容：** 两宿主安装/真实 Section 消费、浏览器截图/交互、模型实际使用来源与提交/复测、付费 E2E；不能由旧测试名、模板字面或静态 dry-run 宣称完成。第 9 节只列将来如何核对，当前不运行

实施原则是**删错的，补缺的，保留有据的**：每个改动写明 gstack 对应阶段、当前 ParaX 调用点、适配原因、目标 reader/writer、消费时机及最短可核对结果。旧测试可随着业务更新或删除，只被旧测试引用的代码不能因此留存；但本合同阶段不修改它们。不能保证大模型语义永远准确；TS 保障明确的节点/字段和严格重新读取，实际来源理解与设计判断要靠真正运行后的页面/调用证据。签订合同不等于实现完成。

本文件落实普通上游对齐及必要的 TS 结构规则；源码/合同核对不能代替实际改造和验收。

## 来源版本

只读上游基线为 gstack 07b59e396c6be5a86619a43151cb9ed62a15ae69；ParaX 核查起点为 8cd9de45059e4ca84e88df1e1a14d47d0fd5f5ed；Design HTML 和 Design Review 部分的现状和行号已按 3770ea36 重新核对，这些文件在工作树中没有未提交改动。本轮工作树已有未提交清理；本合同不修改原 PDR 合同或后续 Skill。旧 SHA 和“工作树干净”仅属于此前状态，不再描述当前文件。相对源码路径分别属于对应仓库；历史表格行号属于该核查起点，当前改动位置以实际源码为准。
