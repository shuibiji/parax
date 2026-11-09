# gen-qa-methodology

## Purpose

`scripts/resolvers/gen-qa-methodology.ts`：按模式生成 QA 执行、纠错和 Ship 验证规则。

支持 baseline、repair、ship。baseline 按要验证的行为所在的边界选执行方式：页面行为用 Browser，HTTP/RPC 用有界的真实请求，服务、模块、命令行、构建等用 argv 命令或测试，批准图片的比对在 Browser 截取对应状态后用 visual；同时涉及几种边界就逐个验证，纯后端范围的 Browser 和 visual 记 NOT_APPLICABLE。生成器不执行测试、不判定 PASS；运行时返回值与实际断言决定 PASS、FAIL、UNVERIFIED、NOT_APPLICABLE。运行目录和 ID 使用 QA 命令实际返回的值。

## Target Safety

发现目标时只探测当前项目的本地或测试环境；用户指定的外部目标只在其明确范围内检查。生产或不确定目标默认只读。表单提交、写 API、队列发布、迁移、删除、付款、部署等有副作用的操作，执行前先取得针对准确目标的明确许可，已有明确决定不重复询问。许可不足的必需检查记 UNVERIFIED，不执行该副作用；首次执行与复现确认共用此边界，QA-only 和 Ship 仍只读。不运行负载或 DoS 测试。

认证沿共享 Browser Profile、当前目标 Cookie 导入或有界面接管；凭证不进入 Plan、CASE、临时输入、命令参数、报告、截图或证据。命令使用 argv、仓库内 cwd 和有界超时及环境变量。

## Inputs and Recovery

有 Plan 时，用负责读取 Plan 的命令读取完整的已发布 Plan，按 [Case Artifact](../../plan-case-review-doc.md#case-artifact-and-publication) 根据这份 Plan 的正式文件名取得对应的独立 CASE 路径，核对 Plan 报告中的普通链接，并使用完整 approvedMockups 集合检查图片关联。文件存在就完整读取，报告未收尾不忽略已有文件；只有文件和引用都不存在才是 NOT_PROVIDED。错引、目标丢失、不可读、结构或关联错误时，停下依赖这份材料的后续步骤，不能当成缺席。无 Plan 时使用直接需求及 null 分支，不伪造正式 CASE 身份。

list、read、init 的实际成功结果确定运行目录及身份。多个可恢复候选需要准确选择；需求、Plan、独立 CASE、Design、目标或选定范围变化时新建运行，finalized 不续写。可选材料正常缺少，和正式读取接口读不了合同要求的材料，分开处理。

继续指定的、尚未封存的 QA 运行前，先读同一报告、运行记录和证据。本轮获准修复及对应提交可以改变代码；用已有修复决定、执行证据、实际 Git 差异和提交核对归属，确认属于本轮获准工作后继续原 run。运行尚未结束时，source 和 checkout.start 保留创建时记录的值，finalize 按其规则记录结束状态。变化来历不明、证据不足以确认或夹杂未授权改动时，先确认并停止依赖恢复的步骤；确认不是本轮获准修复的代码变化后，针对当前代码的新检查另建运行。只补未完成检查、注记和报告内容，不自动重放已成功写操作。QA-only、Ship 的运行仍保持代码和工作区只读；其提交或工作区已变化时，旧 run 不恢复，后续检查使用新的只读运行。

取消保留运行、同一报告和已有证据，恢复前读取准确运行的真实状态，不把中断当作仍为 open 的证明；discard 需要用户明确指定且经读取确认为 open 的准确 run，finalized 不丢弃。

## Reproduction and Retries

baseline 发现产品异常时，先保存初次观察、实际执行和证据；在记录为已确认可复现的问题前，在安全且获准的同样条件下再复现一次。确认针对失败行为，不自动重放已经成功的前置写操作；付款、消息、删除或状态重置仍需适用的明确许可。修复与 Ship 的职责和权限不因此扩大。

再次出现就记录两次结果、步骤和证据；本次未出现就保留两次结果并说明尚未稳定复现；无法安全重复、许可不足或确认受阻就说明未完成确认。每次实际执行都记录下来，与同一问题对应；问题数量只计一次，原 FAIL、证据和必需性保持真实，不能用后一次 PASS 抹去先前失败，也不把未稳定复现写成问题不存在。后续修复仍核对该问题的全部相关失败、证明和实际复测，不漏报确认执行中的失败。

复现确认与恢复工具可用性的失败重试分开。工具传输或启动失败最多原样重试一次；确定性工具错误先处理原因，同一种访问方式出现两次工具失败后改用其他可用方式或保留未验证。两次实际业务 FAIL 是复现证据，不因确认次数改成 UNVERIFIED。报告如实表达确认结果和限制。

## Repair

只有已执行的 FAIL 能进入 repair，UNVERIFIED 不授权改代码；Plan 或 CASE 本身写错时交回对应的规划阶段，QA 不改 Plan 和 CASE。用户选 Fix now：要改的文件里如果已有本次修复以外的未提交改动，先请用户明确决定；再把这条准确的 FAIL 标为被替代（supersede），之后由修复后的精确复测决定它的最终状态，原失败和证据保留；再按 RED、最小修复、GREEN、精确复测执行，用只含该问题修复和验证的提交保存。Fix now 不新建 TODO；本轮修复完全证明某条已有 TODO 已经修好时，用 TODO 工具把这一条标为等待 Ship，修得不完整或不确定的保持原样。用户选 Defer：这条失败保持 FAIL，不做替代，按 TODO 规则问是否登记（Add 或 Skip）。两种结果都更新同一报告。修过代码后建议跑 Review，QA 不给自己改的代码放行。

## Execution Evidence

运行目录位于 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/qa-runs/<uuid>/`，以 init 实际返回的目录和 run ID 为准。`run.json` 由 QA 命令创建，record、annotate 更新，finalize 封存，read 读取；`report.md` 的生产、修改与消费沿下文 Report Lifecycle 和 [Fixed Report](../../qa-doc.md#fixed-report)。执行证据保存在同一 run 的 `evidence/executions/<record-id>/`；Browser 只复制本次有界、脱敏的输出及对应日志片段，可变项目日志不是永久 QA 证据。

每个批准的视觉映射先捕获 CASE 指定的准确 Browser 状态，PNG 放在本轮 `evidence/visual/screenshots/<scenarioId>.png`，文件名大小写与 scenarioId 一致；sourcePath 使用该 CASE 指定的准确批准图路径。将完整映射交给现有 QA 视觉执行器，正常完成后由它封存 `evidence/visual/visual-comparisons.json`，run.json 引用同一准确结果。批准目标任一尺寸超过 2000px、比较工具不可用或比较无法完成时保留 UNVERIFIED 及已有证据，不缩放或替换批准图，是否已封存按实际返回确认。缺失、不可读和保存失败沿输入及报告恢复规则处理，Design Review 的 PASS 不替代本轮 QA 结果。

## Report Lifecycle

初始化时在返回的 runDir 内按 QA 报告模板创建 report.md，固定结构由同一格式定义提供。消费者填写已知身份、需求和范围，open 阶段如实说明未完成事项；该文件是本轮持续更新的报告，不代表整轮已经完成。

初次观察、执行记录和证据产生后，立即写入同一报告；baseline 的问题复现确认完成或受阻后，补齐问题、复现步骤、确认结果或限制、严重程度、预期与实际及证据路径。修复决定、复测、提交、延期和 TODO 结果发生后更新实际说明。模型使用文件读写工具更新正文，写后读回；固定标题和最终状态仍由 QA 报告校验职责检查。QA-only 和 Ship 只填写其实际执行与获准处置，不因报告共享获得修复权限。

报告创建、更新或读回失败时，保留已有记录、可读取报告和诊断，停止依赖该写入的步骤，只补未完成保存。已确认初始化的报告创建失败、且尚未开始执行时，只补同一路径的报告创建。其他中断恢复先读原报告，缺失、损坏或不可读不能当空报告覆盖，不从对话回忆重建成功。

消费者完成本轮检查、获准修复和处置后，补齐同一报告，再由 finalize 校验并完成该 report.md 与 run.json。封存时 Final Status 的首个正文值为机器实际 PASS、FAIL 或 UNVERIFIED，八节内容完整且与实际记录一致；open 报告不预先宣告整轮通过。finalize 的 0／2／3 分别表示已封存的 PASS／FAIL／UNVERIFIED，按真实终态交付。其他错误保留报告、证据、输入和诊断，先用 read 核实准确 run：确认 finalized 就保持封存，按使用方规定的检查确认结果再交付；确认 open 才按恢复规则补未完成步骤；不可读或不能确认则停止依赖步骤并说明结果未确认。不能仅凭错误断言仍为 open，也不把已封存运行改回 open。报告路径始终不变。

record、annotate 等写入命令报错时同样先保留实际结果，再读取核实本次记录是否已保存；确认已保存的不重复写，无法确认的停止依赖步骤。写入或读回失败不代表数据自动回滚，也不授权重放已经执行的业务操作。

## Flow

```text
模式非法 → 拒绝
输入 → 准确 Plan 或直接需求
  ├─ 有 Plan → 完整快照 → 对应独立 CASE 和完整批准图集合
  │    ├─ 文件与引用都无 → NOT_PROVIDED
  │    ├─ 文件存在 → 完整读取，核对归属、链接、结构和图片关联
  │    └─ 错引／缺文件／不可读／结构或关联错误 → 停止依赖这份材料的后续步骤，不当缺席
  └─ 无 Plan → 直接需求，null 分支
baseline → 明确本地／测试或指定外部目标的范围 → 冻结目标与权限
  ├─ 生产或不确定目标 → 默认只读
  └─ 有副作用 → 针对准确目标取得许可；许可不足的必需检查记 UNVERIFIED，不执行副作用
  → 选 browser/http/command/visual → list
  ├─ 多个可恢复候选 → 准确选择；未决定停恢复
  ├─ 准确 open → 读取原报告、运行记录和证据
  │    ├─ 输入一致且工作区未变 → 继续未完成步骤
  │    ├─ QA 本轮获准修复及提交 → 核对已有记录和实际差异后续做原 run
  │    ├─ QA 的变化无法确认 → 停恢复并确认；确认不属本轮获准修复则新建
  │    └─ QA-only／Ship 的提交或工作区已变化 → 不恢复旧 run，后续检查用新只读运行
  ├─ 输入变化／finalized → 新运行
  └─ 新运行 → init → 固定路径创建同一 report.md
       └─ 确认仅报告创建失败且尚未执行 → 只补创建，不重开运行
  → visual 适用且可执行时，先按准确 CASE 和批准图捕获对应状态截图，保存到本轮固定路径
  → record 实际执行或明确未验证／不适用，执行证据归本轮 evidence/executions/<record-id>/
       ├─ visual 正常完成 → 封存本轮 evidence/visual/visual-comparisons.json，由 run.json 引用
       └─ visual 超过 2000px／工具不可用／无法完成 → UNVERIFIED，保留已有证据，按实际返回确认封存状态
  → 即时保存初次观察和证据
       ├─ 产品异常且安全获准重复 → 同样条件再复现一次
       │    ├─ 再次出现 → 写入两次真实结果与复现步骤，同一问题只计一次
       │    └─ 本次未出现 → 保留原结果，说明尚未稳定复现
       ├─ 无法安全重复／许可不足／确认受阻 → 保留结果和限制，不称已确认
       └─ 工具传输或启动错误 → 最多原样重试一次；确定性工具错误先处理原因
  → 更新同一报告并读回；保留原 FAIL，不用后一次 PASS 覆盖
repair → 只有已执行 FAIL；Plan 或 CASE 写错 → 交规划阶段
  ├─ Fix now → 要改的文件有别的未提交改动先问用户 → supersede 这条 FAIL → RED→最小修复→GREEN→精确重测 → annotate 实际结果并更新报告
  │    ├─ 已有 TODO 被本轮修复完全证明修好 → 标为等待 Ship；修得不完整或不确定 → 保持原样；不新建 TODO
  │    └─ 收尾建议跑 Review，QA 不给自己的改动放行
  └─ Defer → 保留 FAIL → 按 TODO 规则 Add 或 Skip → 更新报告
ship → standalone 或无 CASE → NOT_APPLICABLE
  └─ 有 CASE → 新建 report-only 及同一报告 → 只执行 CASE 列出的检查并记录实际结果，更新报告 → finalize → Ship 账本
       ├─ FAIL → 展示失败和证据，问用户：A 先修再发布（功能、安全、数据问题推荐）／B 照样发布，PR 里写明已知问题
       └─ UNVERIFIED → 继续，条数写进 Ship 账本，条数和原因写进 PR，状态保持 UNVERIFIED
最终处置完成 → 补齐同一报告 → finalize 校验并完成 report.md 和 run.json
  ├─ 0 PASS／2 FAIL／3 UNVERIFIED → finalized，按实际结果交付
  └─ 其他错误 → 保留已有结果和诊断 → read 准确 run
       ├─ 确认 finalized → 保持封存，按消费者规则核对并交付
       ├─ 确认 open → 按恢复规则，只补未完成步骤
       └─ 不可读／不能确认 → 停止依赖它的步骤，不推断 open 或回滚
运行命令／报告创建、更新或读回失败 → 停止依赖它的步骤并保留已有结果 → 读取核实保存情况
  ├─ 确认已保存 → 不重复写或重放业务操作
  ├─ 确认未保存 → 只补规则允许的未完成保存
  └─ 不能确认 → 保留未确认及诊断，不覆盖原记录或报告
中断／取消 → 保留报告、记录和停点，恢复前读取真实状态；明确指定且确认为 open 才 discard
错误或不安全 → 不制造成功；UNVERIFIED 的接受仍不改状态
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 模式非法 | 拒绝 | 按模式解析 | 不生成其他模式正文 |
| 无 Plan／有 Plan | 直接需求／完整正式快照 | null 分支或所属 reader | 不补造正式 CASE |
| 独立 CASE 存在／真缺席／错误 | 完整读取并使用／NOT_PROVIDED／停止依赖它的步骤 | 准确 Plan 对应路径、报告链接、结构和图片关联检查 | 未收尾不忽略已有文件，完整批准图不先过滤，错误不当缺席 |
| baseline | 按实际边界选执行方式，同时涉及网页、接口或命令时逐个验证 | 页面用 Browser，接口用有界真实请求，服务、模块、命令行、构建等用 argv 命令或测试，批准图片的比对用 visual；纯后端范围的 Browser 和 visual 记 NOT_APPLICABLE；目标授权 | 执行类型与权限 |
| 首次执行与复现权限 | 本地／测试发现及指定外部范围；生产或不确定目标默认只读，有副作用先取得准确目标许可 | 已有决定不重复问；许可不足不执行副作用，必需检查记 UNVERIFIED；QA-only/Ship 仍只读 | 生成正文保留默认值与目标许可；不运行负载或 DoS 测试，凭证沿共享认证边界 |
| 执行与视觉证据 | 同一 run 的执行证据；准确 CASE、批准图和对应状态截图交已有视觉执行器 | 目录、截图命名、sourcePath、生产者与读取者沿 Execution Evidence；正常完成才封存视觉结果并由 run.json 引用 | 固定路径与映射核对；超过 2000px、工具不可用或无法完成保留 UNVERIFIED 及已有证据，不替换批准图或借用 Design Review PASS |
| 多个 open 候选 | 明确选择 | list/read 的准确结果 | 未决定停恢复，不按时间代选 |
| open 输入一致／本轮获准修复／无法确认变化 | 读取已有材料后续做／核实后续做／停恢复并确认，确认其他来源变化则新建 | 原报告、运行记录、执行证据、真实 Git 差异和提交 | 保留初始 source/checkout.start，不重放成功写操作；QA-only/Ship 不放宽只读 |
| 输入变化／finalized／QA-only 或 Ship 发起的只读运行遇到提交或工作区变化 | 新建运行 | 沿 init 和身份规则；QA-only/Ship 后续仍是只读检查 | 不改旧身份或复制旧 PASS |
| 报告初始化／增量更新 | 同一路径建立并持续保存 | 固定模板（`skills/qa/templates/qa-report-template.md`）、文件读写工具、对应正文及写后读回；确认初始化仅创建失败且尚未执行时补创建 | 问题说明和证据对应，open 不冒充完成；baseline 和 ship 都写明固定模板的位置 |
| 命令／报告写入或读回失败 | 保留已有结果并停止依赖它的步骤，保存结果按实际读取确认 | 保存实际诊断；确认已保存不重写，确认未保存才补规则允许的保存，不能确认则停止 | 不把坏报告当空报告覆盖，不重跑成功执行，不声称自动回滚或编造记录 |
| 记录 | 真实断言决定状态 | execute/unverified/not_applicable | 状态规则 |
| repair | 只有已执行 FAIL 能进入；Fix now 修复并精确复测，不新建 TODO，已有 TODO 完全修好才标为等待 Ship；Defer 保留 FAIL 并按 TODO 规则 Add 或 Skip；UNVERIFIED 不授权改代码；修过代码后建议跑 Review | Fix now：supersede 原 FAIL、RED/GREEN、只含该问题修复和验证的提交，已有 TODO 用 TODO 工具标注；Defer：不替代 | 修复结果由精确复测决定，原失败证据保留；部分或不确定的修复不标注 TODO；QA 不给自己的改动放行；结果更新同一报告 |
| 产品复现确认 | baseline 把问题记为已确认可复现之前，在安全许可内再复现一次 | 保存初次证据；再次出现记录步骤，未出现或受阻说明限制；各次执行对应同一问题 | 原 FAIL、证据、必需性不变，不重复计问题数，不重放成功副作用，不扩张修复或 Ship 权限 |
| 工具失败重试 | 传输或启动失败最多原样重试一次 | 确定性工具错误先修；同外部路径两次工具失败后换路或未验证 | 与产品复现确认分开；真实业务 FAIL 不因确认次数改变 |
| ship | 不探索、不改代码和 Git | 无 CASE 为 NOT_APPLICABLE；有 CASE 每次新运行、只读映射、报告和账本 | 真实 CASE 与权限，不能复用其他 owner 的运行 |
| 封存成功 | 完成同一报告和运行 | finalize 真实 0/2/3 分别交付 PASS/FAIL/UNVERIFIED | 八节内容和机器终态一致，2/3 不是封存失败，完成后只读 |
| 封存报错 | 保留已有结果，read 后区分 finalized、open 和未确认 | finalized 按消费者校验交付；open 按恢复规则恢复；读取失败或身份不明则停止依赖它的步骤 | 不凭错误断言仍 open，不回退已封存状态，不重复业务执行 |
| 中断／取消／明确删除 | 保留准确停点及实际状态／保留／仅删除用户指定且确认为 open 的运行 | 恢复前读原报告和运行记录；用 discard | 不凭中断推断 open，finalized 不丢弃，不自动重放写操作 |
| Ship 的最终结果 | FAIL 展示失败和证据后问用户：A 先修再发布（功能、安全、数据问题推荐），B 照样发布并在 PR 写明已知问题；UNVERIFIED 继续发布流程，条数写进 Ship 账本，条数和原因写进 PR，状态保持 UNVERIFIED | finalize 退出码；只补写入账本或 PR 时失败的那一步 | 真实状态不得改写，UNVERIFIED 不改成 PASS |

## Dependencies

parax-qa-run.ts；Browser 运行时；Plan、独立 CASE 与视觉比较；共享 TODO 规则；同一 [QA Report](../../qa-doc.md#fixed-report) 模板和格式定义。

## Tests

test/gen-qa-methodology.test.ts；不启动浏览器、远程目标或付费模型。定向核对独立 CASE 的准确来源与缺席／错误分流、报告初始化与增量保存及恢复、QA 获准修复后的续做、由 QA-only 或 Ship 发起的只读检查、finalized 和报告保存失败；复现确认分别覆盖再次出现、未再现、无法安全确认及工具失败，保留原结果与同一问题归属，权限不扩大。

生成文字和分支用输出断言核对；命令从真实输出提取，在隔离目录中通过记录参数的模拟命令验证含空格路径、参数、输入重定向和报告路径。这些测试不证明模型实际遵守规则，也不证明真实 QA 后端执行。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `Ship QA preserves UNVERIFIED`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
