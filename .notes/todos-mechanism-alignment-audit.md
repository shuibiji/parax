# TODOS.md 共享 Backlog 机制对齐审计

> 状态：只读审计完成；下面的 ParaX 合同已经收敛为推荐方案，尚未修改生产代码，尚未进入逐文件实施计划。
>
> 日期：2026-08-24。
>
> 判据：按“谁读、谁写、何时创建、如何延期、何时完成、重跑会不会重复、两个宿主能否拿到同一规则”检查，不按 Skill 名字配对，也不把散文里出现一个选项当成已经完成写盘。

## 1. 完整读取账本

### gstack

完整读取 34 个 source-of-truth 或直接验证文件，共 19,286 行、925,952 bytes，聚合 SHA-256：

```text
96256e1bd77aead24eeba9f41d1cb623229a01cae7e0ac29acbfa33792f25820
```

业务与格式文件：

- `office-hours/SKILL.md.tmpl`；
- `autoplan/SKILL.md.tmpl`；
- `plan-ceo-review/SKILL.md.tmpl`、`plan-ceo-review/sections/review-sections.md.tmpl`；
- `plan-eng-review/SKILL.md.tmpl`、`plan-eng-review/sections/review-sections.md.tmpl`；
- `plan-design-review/SKILL.md.tmpl`、`plan-design-review/sections/review-sections.md.tmpl`；
- `plan-devex-review/sections/review-sections.md.tmpl`；
- `design-review/SKILL.md.tmpl`；
- `qa/SKILL.md.tmpl`；
- `qa-only/SKILL.md.tmpl`、`qa-only/SKILL.md`；
- `retro/SKILL.md.tmpl`；
- `review/SKILL.md.tmpl`；
- `ship/SKILL.md.tmpl`；
- `investigate/SKILL.md.tmpl`；
- `scrape/SKILL.md.tmpl`；
- `cso/SKILL.md.tmpl`；
- `document-release/sections/release-body.md.tmpl`；
- `review/TODOS-format.md`；
- `scripts/resolvers/review.ts`；
- `scripts/resolvers/utility.ts`；
- `scripts/resolvers/preamble/generate-test-failure-triage.ts`；
- `scripts/gen-skill-docs.ts`、`scripts/discover-skills.ts`；
- `package.json`、`setup`。

直接验证文件：

- `test/docs-config-keys.test.ts`；
- `test/gen-skill-docs.test.ts`；
- `test/no-stale-gstack-brain-refs.test.ts`；
- `test/skill-collision-sentinel.test.ts`；
- `test/skill-validation.test.ts`；
- `test/static-no-legacy-writes.test.ts`。

### ParaX

完整读取当前 22 个 Skill 的全部 38 个 `.tmpl` / `manifest.json` source-of-truth，以及 4 个现有 TODO resolver、resolver 注册、生成器、setup/package 和 4 个直接相关测试，共 50 个文件、9,853 行、472,328 bytes，按相对路径和内容聚合 SHA-256：

```text
514f81b9dc74b140f77b8d80c42a171abad90f01d64fc09776d8eba49df68daf
```

同时扫描了 Claude 生成产物的主文件和 sections，确认 resolver 展开后的实际 TODO 业务只出现在 `plan`、`plan-review`、`plan-eng-review`、`implement`、`review`、`ship` 六个 Skill。没有把只看模板占位符当成最终行为。

本审计没有修改 TODO 或 Design 生产代码。

## 2. gstack 的真实业务链

### 2.1 这是根目录共享 Backlog，不是 QA 私有文件

`TODOS.md` 位于业务仓库根目录。它跨规划、评审、设计、QA、发布和复盘流转：

```text
规划读取已有事项
→ 用户或 Autoplan 决定延期
→ 写入同一份 TODOS.md
→ 后续规划/调查/评审读取上下文
→ design-review / qa 注明已修
→ review 识别本次改动涉及哪些事项
→ ship 用发布 diff 保守地移入 Completed
→ document-release 再做一次保守清理
→ retro 只读统计 backlog 健康度
```

### 2.2 规划阶段

- `office-hours` 只把它当项目上下文读取：`office-hours/SKILL.md.tmpl:84`。
- `autoplan` 先读取，再把 Phase 1 的范围扩张延期项集中写入；`autoplan/SKILL.md.tmpl:193`、`:288`、`:532`、`:587`、`:828-829`。
- `plan-ceo-review` 读取已有事项，判断当前 Plan 会触碰、阻塞或解锁哪些事项；`plan-ceo-review/SKILL.md.tmpl:134`、`:183-187`。每个候选单独让用户决定 Add / Skip / Build now；`plan-ceo-review/sections/review-sections.md.tmpl:298-317`。
- `plan-eng-review` 读取阻塞项和可顺手纳入但不扩张范围的事项；`plan-eng-review/SKILL.md.tmpl:131`。写入选择同样是逐项 Add / Skip / Build now；`plan-eng-review/sections/review-sections.md.tmpl:89-102`。
- `plan-design-review` 读取设计相关事项；`plan-design-review/SKILL.md.tmpl:140`。设计债逐项决定 Add / Skip / Build now；`plan-design-review/sections/review-sections.md.tmpl:99-110`。
- `plan-devex-review` 也提供同样的延期选择；`plan-devex-review/sections/review-sections.md.tmpl:257-268`。

关键事实：三个 planning review 的正文只写到“选 A = Add to TODOS.md”，之后没有明确的 `If A: write ...` 分支。选项有了，但确定性写盘指令没写完；`plan-ceo-review/sections/review-sections.md.tmpl:311-317`、`plan-eng-review/sections/review-sections.md.tmpl:100-102`、`plan-design-review/sections/review-sections.md.tmpl:110-112` 都在选项后直接进入下一节。

Autoplan 的 `auto-write` 也只是散文要求，没有共享 writer 或具体命令；`autoplan/SKILL.md.tmpl:532`。

### 2.3 实现后检查和延期

- `design-review` 仅在文件已存在时写入新延期设计问题，并给已经修复的旧事项加 branch/date 注解；`design-review/SKILL.md.tmpl:291-296`。
- `qa` 做同样的事，内容换成 bug severity、category 和 repro；`qa/SKILL.md.tmpl:335-340`。
- `qa-only` 不读写根目录 TODO，这是有意边界，不是缺口。
- 测试失败分诊在用户选择 “Add as P0 TODO” 后有明确写入分支，存在则按 canonical format 加，不存在则创建；`scripts/resolvers/preamble/generate-test-failure-triage.ts:63-75`。
- `cso` 提供带 security label 的延期选择；`cso/SKILL.md.tmpl:317`。
- `investigate` 只读取相关已知问题；`investigate/SKILL.md.tmpl:158`、`:233`。
- `scrape` 的一次命中只是产品路线说明，不是当前读写业务；`scrape/SKILL.md.tmpl:57`。

### 2.4 Review、Ship、Release、Retro

- `review` 读取 open TODO，指出本次 PR 解决了哪些事项，并用相关事项补充 finding 上下文；它不直接把事项移入 Completed；`review/SKILL.md.tmpl:243-251`。
- `ship` 是主要维护方：文件缺失时先询问是否创建；结构混乱时先询问是否重组并要求保留全部内容；然后用已有 diff 和 commit history 保守判断完成项；`ship/SKILL.md.tmpl:200-240`。
- Ship 只在证据清楚时把完整原事项移到文件底部 `## Completed`，追加版本和日期；不确定就原样保留；`ship/SKILL.md.tmpl:240-249`。
- `document-release` 是第二次保守清理：明确完成的自动完成，过期描述先问，源码中的 TODO/FIXME/HACK/XXX 是否进入 backlog 也先问；`document-release/sections/release-body.md.tmpl:121-140`。
- `retro` 只读，计算 open 数、优先级分布、陈旧项、新增和本期完成数；`retro/SKILL.md.tmpl:196-197`、`:255-267`、`:492-512`。

## 3. gstack 的 canonical format

`review/TODOS-format.md:7-61` 定义：

```markdown
# TODOS

## <Skill/Component>
### <Title>

**What:** One-line description.
**Why:** Concrete problem or value.
**Context:** Enough detail to resume later.
**Effort:** S / M / L / XL
**Priority:** P0 / P1 / P2 / P3 / P4
**Depends on:** prerequisites or None

## Completed
```

规则：

- 按 component 分 H2；
- 每个事项是 H3；
- component 内按 P0 → P4 排序；
- `What`、`Why`、`Context`、`Effort`、`Priority` 必填；
- `Depends on`、`Blocked by` 可选；
- 完成时保留原内容，移动到 `## Completed` 并追加 completion annotation。

确认的上游缺陷：

1. `review/TODOS-format.md:60` 打开最后一个 `markdown` fence，却到文件结束都没关闭；全文件 5 个 fence，是坏 Markdown。
2. canonical reference 和 Ship 写 `vX.Y.Z`；`review/TODOS-format.md:56-61`、`ship/SKILL.md.tmpl:242`。`document-release` 却写 `vX.Y.Z.W`；`document-release/sections/release-body.md.tmpl:128-131`。同一产物的版本格式互相矛盾。
3. planning review 有 Add 选项但缺明确写盘分支。
4. gstack 没有 TODO parser/writer。自证搜索先确认 `ship/SKILL.md.tmpl` 的已知创建文字能命中，再查 TypeScript 的 `writeFile` / `appendFile` / `Bun.write` 与 TODO 同点；唯一命中是测试夹具里写一段带源码 `// TODO` 的 `waitlist.ts`，不是根 backlog writer。
5. gstack 没有 add/reorganize/complete 的真实副作用测试。

## 4. 当前 ParaX 的实际状态

### 4.1 已有真实业务

- `review` 在 standalone 无 Plan 时会把 `TODOS.md` 当 intent fallback，并在 scope drift 中读取；`scripts/resolvers/gen-review-scope-drift.ts:25-38`、`scripts/resolvers/gen-review-completion-audit.ts:211-238`。
- `review` 对 HIGH-impact 缺项给 Stop / Continue+P1 / Dropped 三个选择；选 P1 后明确要求写文件；`scripts/resolvers/gen-review-completion-audit.ts:285-301`。
- `review` 主体还会 cross-reference open TODO；`skills/review/SKILL.md.tmpl:358-364`。
- `implement`、`review`、`ship` 的 test-failure triage 在用户选 P0 后明确要求创建或追加；`scripts/resolvers/gen-test-failure-triage.ts:77-103`，消费位置为 `skills/implement/SKILL.md.tmpl:46`、`skills/review/SKILL.md.tmpl:46`、`skills/ship/sections/tests.md.tmpl:187`。

### 4.2 明确坏掉或缺失的地方

1. `plan`、`plan-review`、`plan-eng-review` 的 outside voice 给出 D) Record a TODO，但 D 后没有任何写入分支；`scripts/resolvers/gen-outside-voice.ts:84-93`。这是假的选项。
2. 当前 P1 延期写成单行 checkbox：`- [ ] P1: ...`；`scripts/resolvers/gen-review-completion-audit.ts:291-301`。它与 gstack 的 H2/H3 + 五个必填字段 canonical format 不兼容。
3. 当前 P0 分诊只说 “standard header”，没有一份可读取的 shared format；`scripts/resolvers/gen-test-failure-triage.ts:94-99`。
4. `autoplan` 没有读取、集中收集或写回共享 backlog。
5. `plan-design-review` 没有读取设计相关 TODO，也没有逐项延期写入。
6. `ship` 只有 scope fallback 和 test-failure P0，没有 gstack 的创建、重组、保守完成、剩余数和 PR summary 维护流程。
7. 当前 22 个 Skill 中只有六个生成产物出现 TODO 业务；其余 16 个没有。这里既包含正确的“不该接入”，也包含上面点名的缺口，不能拿“自动发现了 22 个 Skill”当成业务接线完成。
8. ParaX 没有根 backlog parser/writer。自证搜索先确认 `gen-review-completion-audit.ts` 的已知写盘散文能命中，再查 TypeScript 同点写盘调用，结果为 0。
9. `test/` 中 `TODOS.md` / `TODOS-format.md` 逐字命中为 0；现有四个相关测试只覆盖 resolver 存在或别的 scope/triage 规则，没有验证文件真的创建、追加、去重、完成或保留内容。

## 5. 当前 22 个 Skill 的正确接线矩阵

| Skill | 应有 TODO 行为 | 判断 |
|---|---|---|
| `plan` | 读取相关 backlog 作为项目上下文；用户选 Record/Defer 后真实写入 | 需补 |
| `plan-review` | 读取相关事项；每个延期候选单独决定；选 Add 后真实写入 | 需补 |
| `plan-eng-review` | 读取 blockers/opportunities；逐项决定；选 Add 后真实写入 | 需补 |
| `plan-design-review` | 读取设计事项；设计债逐项决定；选 Add 后真实写入 | 需补 |
| `autoplan` | 开始时读；各 phase 只收集已决定的延期；末尾一次集中写入并报告 | 需补 |
| `implement` | 不把 backlog 当实现清单；只保留用户明确选择的 pre-existing test P0 写入 | 已有业务，格式需统一 |
| `review` | 读 intent/相关事项；用户批准的 P1/P0 延期真实写入；不自行完成事项 | 已有业务，格式需统一 |
| `ship` | 缺失时询问创建；混乱时询问重组；保守移动完成项；输出剩余数 | 主要缺口 |
| `plan-case` | 不读写，CASE 只消费已确认 Plan | 正确排除 |
| `bdd` / `tdd` | 不读写，测试规格和测试循环不能暗改产品 backlog | 正确排除 |
| `checklists` / `careful` | 不读写，它们提供检查规则，不拥有业务延期决定 | 正确排除 |
| `freeze` / `unfreeze` | 不读写，只管理冻结边界 | 正确排除 |
| `context-save` / `context-restore` | 不读写，不能把会话恢复和项目 backlog 混为一物 | 正确排除 |
| `codex` / `codegraph` | 不读写，它们是工具入口 | 正确排除 |
| `learn` | 不读写，学习记录不是待办事项 | 正确排除 |
| `plan-tune` | 不读写，只管理提问偏好 | 正确排除 |
| `parax-upgrade` | 不读写业务仓库 backlog | 正确排除 |

未来已确定的 Design/QA 接线：

| Skill | 应有 TODO 行为 |
|---|---|
| `design-consultation` | 不读写；设计系统提案不是自动 backlog 来源 |
| `design-shotgun` | 不读写；视觉探索未选方向不应变成项目待办 |
| `design-html` | 不读写；原型产物由 implement 消费 |
| `design-review` | 文件存在时读取；新延期问题逐项批准后写；已修事项只加 fixed 注解，交给 Ship 在发布时完成 |
| `qa` | 文件存在时读取；新延期 bug 逐项批准后写；已修事项只加 fixed 注解，交给 Ship 在发布时完成 |
| `qa-only` | 不读源码、不改业务文件、不写 TODO |
| 未来 `retro` | 只读统计，不改内容 |

## 6. 推荐的 ParaX 共享合同

### 6.1 保留 gstack 的业务含义

- 文件仍是业务仓库根目录 `TODOS.md`；
- 人可直接读写的 Markdown，不藏进 `~/.parax`；
- canonical 结构保持 H2 component、H3 item、五个必填字段、P0-P4、底部 Completed；
- 新延期必须先经过现有用户决策；
- Read-only Skill 在文件缺失时静默跳过；
- 用户已经明确选 Add/Defer 时，该选择同时授权创建缺失文件，不重复问“要不要创建”；
- Ship 单纯维护但文件缺失时，仍先问 Create / Skip；
- design-review / qa 只标 fixed，Ship 用真正发布的 diff 和 VERSION 完成事项；
- 只有证据明确才完成，不确定就不动。

### 6.2 修正上游缺陷

1. Completion version 统一为 ParaX Ship 已经强制使用的 npm-compatible `vX.Y.Z`；`bin/parax-next-version.ts:64-83` 只接受三段 semver。日期统一 UTC `YYYY-MM-DD`。
2. 增加稳定的隐藏 machine marker，例如 `<!-- parax-todo-id: ... -->`。人看到的 canonical Markdown 不变；writer、rerun 和 Ship 用 marker 精确找同一事项，避免标题相似时误完成或重复追加。
3. 所有新 ParaX 事项必须带稳定 source key；writer 由 component + source key 生成 marker。相同来源重跑更新同一项或 no-op，不新增第二份。
4. planning review 选 Add 后必须有明确执行分支；不再只显示选项。
5. Autoplan 只集中写已经由各 phase 决定为 defer 的事项；不能把未批准候选全倒进文件。
6. canonical 文件才能由机器 writer 改。遇到 legacy/disorganized 文件先报告具体结构问题并询问是否重组；没有批准不得静默重排。重组必须保留全部原文内容。
7. 单次 writer 只做一次临时文件写入和一次 rename 覆盖目标，符合当前批准的单文件原子写边界；不增加 lock、多文件事务或跨文件一致性协议。

### 6.3 共享实现边界

推荐增加一个共享 Markdown artifact 实现，而不是让六个以上的 Skill 各自拼字符串：

```text
lib/todos-artifact.ts
  parse / validate / add-or-update / annotate-fixed / complete / stats

bin/parax-todos.ts
  check / add / annotate-fixed / complete / stats

scripts/resolvers/gen-todos-policy.ts
  按 read / add / maintain 模式生成相同的 Skill 散文和真实 CLI 命令

docs/TODOS-format.md
  由同一 schema/format source 动态生成的 host-neutral reference
```

`docs/` 已在 `package.json:9-21` 的 npm files 白名单内。两个宿主都通过 `${PARAX_ROOT}/docs/TODOS-format.md` 和同一个 `bin/parax-todos.ts` 访问，不照抄 gstack `setup:808-813`、`:848-852`、`:889-893`、`:1128-1132` 为每个宿主手写复制 `review/TODOS-format.md` 的方式。

`docs/TODOS-format.md` 必须进入 `scripts/gen-skill-docs.ts` 的 build 和 `--dry-run` 新鲜度检查；`{{TODOS_POLICY:<mode>}}` 必须注册到 `scripts/resolvers/index.ts`。新增消费者同时进入 resolver coverage、behavior registry、touchfiles、size baseline、Claude/Codex 生成产物和 npm pack/setup 验证。

不需要新增 Skill，也不需要新增 preamble tier。TODO 是跨 Skill resolver + runtime artifact，不是用户单独调用的业务入口。

## 7. 创建、更新、完成和重跑规则

### Add / Defer

1. 先有逐项用户决定，或 Autoplan 已按其确定规则得出 defer；
2. 调 `check`；missing 可创建，canonical 可写，disorganized 先问；
3. 调 `add`，写 component/title/What/Why/Context/Effort/Priority/依赖/source key；
4. writer 按 marker 去重；同内容 no-op，字段变化只更新同一事项；
5. 成功后输出真实写入的 title/component，不用“已记录”冒充写盘。

### Fixed but not shipped

`design-review` / `qa` 可以给原事项追加：

```markdown
**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship
```

它仍留在 open component。这样修复未发布、回退或换分支时不会被提前当成已交付。

### Complete at Ship

1. Ship 读取确定的 release `vX.Y.Z`；
2. 用 base diff、commit history、事项内容和 marker 判断；
3. 明确完成才把完整事项移动到 `## Completed`；
4. 去掉 pending fixed 状态，追加 `**Completed:** vX.Y.Z (YYYY-MM-DD)`；
5. 已完成 marker 重跑时 no-op；
6. 输出 completed titles、remaining count 和是否创建/重组，供 PR body 消费。

## 8. 验证矩阵

### 免费 gate

1. `todos-artifact` 真实临时仓库测试：missing create、canonical parse、priority order、component insert、字段校验、marker 去重、同源更新、fixed annotation、complete move、stats、no-op mtime/content、坏输入不覆盖。
2. 保留测试：未知 component、用户手写附加段落、可选字段、中文动态内容、CRLF 和 code fence 中的假 heading 不得丢失或误解析。
3. 原子写变异：断言临时文件真实到达目标、rename 发生一次、失败保持原文件逐字不变。
4. CLI 子进程：在临时业务仓库执行 `check/add/annotate-fixed/complete/stats`，不改真实仓库或真实 HOME。
5. 散文命令真跑：从 Claude/Codex 生成 Skill 里抽出同一条 `parax-todos` 命令，送真实子进程并检查文件副作用。
6. 静态业务守卫：逐项决策在写入之前；Add 后存在执行分支；read-only Skill 不写；qa-only 不写；Ship 只保守完成；版本只允许三段 semver。
7. 守卫的守卫：删除 Add 写入分支、去重 marker、Ship uncertain 留存、qa-only 禁写或 Codex resolver 任一接线，测试必须红，并断言变异真实到达被测生成产物。
8. 完整性元守卫：当前 22 个 Skill 和未来 Design/QA Skill 的 read/write/ignore 分类来自一份 registry；新增 Skill 时必须明确登记，不能静默漏出矩阵。
9. 动态构建：generated docs、resolver、sections、host products、`docs/TODOS-format.md` 全部受 dry-run 新鲜度约束。
10. 安装交付：npm pack、Claude/Codex setup、repair/doctor 访问、uninstall 和 package files 检查；不增加 `postinstall`。

### 付费 gate / periodic

1. `plan-review`：模型提出候选，用户选 Add，真实生成 canonical item；同一场景重跑不重复。
2. `autoplan`：两阶段产生延期项，最终只写已决定项，一次汇总，Plan summary 与根文件一致。
3. `plan-design-review`：读取已有设计 TODO，新增设计债经选择后写入正确 component。
4. `review`：HIGH-impact 缺项选 P1 后真实写入；选 Stop/Drop 不写。
5. `ship`：missing 时 Ask；canonical 文件里明确完成项移动、模糊项保留；重跑不重复；PR summary 数字来自真实文件。
6. test-failure triage：选 P0 后真实写完整字段，不再写模糊 header 或单行 checkbox。
7. future `design-review` / `qa`：fixed 只注解 pending ship；Ship 后才进入 Completed；`qa-only` 零业务文件写调用。
8. LLM judge 只判断提案质量、Context 是否足够恢复和完成证据是否匹配，不替代文件副作用断言；judge 故障必须 fail/skip，不能默认 pass。

每个测试继续标 `gate|periodic × free|paid × 方法`。付费用例必须检查真实 `TODOS.md` bytes/结构/marker，不能只看模型口头说“已添加”。

## 9. 审计结论

`TODOS.md` 的业务边界已经梳理清楚。需要对齐的是共享根 backlog、规划延期、评审读取、Design/QA fixed 注解、Ship 保守完成、Release 二次清理和 Retro 统计；不该接入的 16 个当前 Skill 继续不接。

ParaX 不能直接复制 gstack 的四个已确认问题：坏 Markdown fence、三段/四段版本冲突、planning review 假 Add 分支、零真实副作用测试。推荐方案用共享 artifact/CLI、稳定 marker、动态 format reference、双宿主 resolver 和真实文件测试补齐这些问题。

下一步不是直接改生产代码，而是把已确定的 Design 合同和本 TODO 合同合并成逐文件、逐测试、先红后绿的正式实施计划，再按现有计划复核规则执行。
