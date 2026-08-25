import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {dirname, join, relative, resolve} from "node:path";
import ts from "typescript";
import {productionRouteSkills} from "./skill-decision-discovery.ts";

export type SkillBehaviorKind =
    | "agent-e2e"
    | "consumer-agent-e2e"
    | "hook-integration"
    | "cli-integration";

/**
 * 真代理怎样到达被登记的 skill。
 *
 * - direct: 直接运行该 skill；不声称它处于有计划或无计划模式。
 * - standalone: 直接运行该 skill 的无计划/独立模式。
 * - pipeline: 直接运行该 skill 的有计划流水线模式。
 *
 * 这不是人工标签：validator 还会从测试体核对 fixture 真指向该 skill，并对
 * standalone/pipeline 核对题面里的模式证据。
 */
export type SkillBehaviorMode =
    | "direct"
    | "standalone"
    | "pipeline"
    | "missing-plan-blocked";

export interface SkillBehaviorCoverage {
    skill: string;
    kind: SkillBehaviorKind;
    mode?: SkillBehaviorMode;
    testFile: string;
    testName: string;
    observable: string;
}

/** 从生成技能的 direct 决策标记取数；consumer 证据不能替直接入口背书。 */
export const DIRECT_EXECUTION_SKILLS = productionRouteSkills("direct");

/** 从生成技能的模式决策标记取数；两条路径都必须各有行为证据。 */
export const STANDALONE_MODE_SKILLS = productionRouteSkills("standalone");

/** 从生成技能的 NO_PLAN 决策标记取数；每条停止路径都必须有行为证据。 */
export const REQUIRED_PLAN_SKILLS = productionRouteSkills("missing-plan-blocked");

export const SKILL_BEHAVIOR_COVERAGE: readonly SkillBehaviorCoverage[] = [
    {
        skill: "context-save",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-context-checkpoint.test.ts",
        testName: "save 写规范文件，代码变化后 restore 读回并提示原 skill，但不执行",
        observable: "真代理读取 context-save 生产 skill，在隔离状态根写出带 branch/head/source_skill 与四段正文的 checkpoint，Git 状态不变",
    },
    {
        skill: "context-restore",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-context-checkpoint.test.ts",
        testName: "save 写规范文件，代码变化后 restore 读回并提示原 skill，但不执行",
        observable: "真代理从另一隔离工作区直接执行 context-restore，读回 save 产物并报告 source_skill 与 HEAD 漂移，全程无写盘或跨 skill 调用",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan 调查后读取 plan-writing 分段并写出计划",
        observable: "代理读取 plan-writing 分段并把调查结论写进 PLAN.md",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan turns a ship learning into a concrete plan constraint",
        observable: "生产 learning search 取回只存在于隔离经验库的项目约束，并把它写进计划产物",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan-review turns the learning into a planning finding",
        observable: "生产 learning search 取回项目约束，方向评审据此指出计划中的冲突值",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan-eng-review turns the learning into a planning finding",
        observable: "生产 learning search 取回项目约束，工程评审据此指出计划中的冲突值",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-auq-invocation.test.ts",
        testName: "plan-design-review invokes AskUserQuestion when routing is missing",
        observable: "A real agent reads the plan-design-review production skill and invokes AskUserQuestion through canUseTool before any design workflow side effects",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "no UI scope exits without design artifacts, tasks, ledger rows, or plan mutation",
        observable: "A real standalone agent reads the exact selected backend plan, classifies no UI scope, stops without Bash or file mutation, and leaves design, task, and review stores empty",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "post-publication recovery writes only missing task and ledger evidence",
        observable: "A real standalone recovery validates one already-published text-only design marker, emits the missing design task artifact, appends and reads back one plan-bound unavailable-visual row, redraws the report, and does not regenerate images or duplicate the marker",
    },
    {
        skill: "plan-design-review",
        kind: "cli-integration",
        testFile: "test/codex-imagegen.test.ts",
        testName: "uses the current Codex model, workspace write, and the marker contract without the review switch",
        observable: "The production imagegen subcommand launches the current Codex route in workspace-write mode, requires one explicit saved-image marker, and returns the generated path without a fixed model or review-switch dependency",
    },
    {
        skill: "design-consultation",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-consultation.test.ts",
        testName: "approved root consultation publishes one canonical DESIGN.md",
        observable: "A real agent reads both required consultation sections, consumes an exact approved run, and publishes the canonical root Design System only through the shared approval-bound writer.",
    },
    {
        skill: "design-consultation",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-consultation.test.ts",
        testName: "approved update replaces the canonical root through the digest-bound writer",
        observable: "The agent validates an existing canonical root, supplies its current digest to the shared writer, and reads back the exact approved replacement.",
    },
    {
        skill: "design-consultation",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-consultation.test.ts",
        testName: "Plan mode writes the approved proposal and direction without creating root DESIGN",
        observable: "The agent publishes the exact approved proposal and direction only into the selected Plan artifact while root Design remains absent.",
    },
    {
        skill: "design-consultation",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-consultation.test.ts",
        testName: "resolved root versus Plan conflict updates only the selected Plan authority",
        observable: "After an explicit conflict decision, the agent updates only the selected Plan proposal and direction and preserves root Design bytes.",
    },
    {
        skill: "design-shotgun",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-shotgun.test.ts",
        testName: "exact standalone Shotgun run records approved direction and Taste",
        observable: "A real agent reads both Shotgun sections and preserves one exact standalone input through approved image evidence, direction approval, Taste history, and optional-Plan no-write behavior.",
    },
    {
        skill: "design-shotgun",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-shotgun.test.ts",
        testName: "real imagegen variants flow through inspection, submitted board feedback, approval, Taste, and Plan writeback",
        observable: "Two sequential official Codex image generations stay inside one exact run, pass through current-host inspection and a submitted capability-board response, then the agent approves the chosen image, records all Taste dimensions, and writes only the authorized Plan identity while real auth bytes and mtime remain untouched.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-html.test.ts",
        testName: "approved source becomes one four-width finalized standalone prototype",
        observable: "A real agent reads both HTML sections, uses one exact source, executes the offline Pretext and browser commands at four widths, and publishes one finalized artifact without application or TODO edits.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-html.test.ts",
        testName: "freeform source becomes a separately identified four-width finalized page",
        observable: "The agent preserves one exact freeform source, inlines audited Pretext, validates the page at four browser widths, and publishes a separately identified finalized run.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-html.test.ts",
        testName: "evolve reads one exact finalized source and preserves it while finalizing a new run",
        observable: "The agent validates one exact prior finalized run, preserves its bytes, executes four-width browser evidence, and finalizes only the explicitly created evolve run.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-review.test.ts",
        testName: "running-page audit executes an exact approved-mockup comparison and publishes evidence",
        observable: "A real agent reads all three review sections, executes one exact CASE-bound approved-mockup comparison to a finalized PASS artifact, registers browser screenshots and report metadata, and writes one Plan-bound Design review ledger pointer without source edits.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review.test.ts",
        testName: "focused fix stage proves before and after, commits one issue, and annotates its exact backlog item",
        observable: "The focused production fix stage confirms one browser defect, registers exact before and after viewport identities, fixes source, adds and runs a regression test, commits only that issue, annotates the exact existing backlog marker, and stops before report or ledger publication.",
    },
    {
        skill: "qa-only",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa-only standalone backend finalizes PASS without Browser or checkout mutation",
        observable: "The generated QA-only Skill runs a real backend command, finalizes PASS evidence, starts no Browser, and preserves the complete checkout fingerprint.",
    },
    {
        skill: "qa-only",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa-only pipeline executes every exact CASE boundary and preserves checkout",
        observable: "The generated QA-only Skill validates one exact Plan and embedded CASE, executes its mapped backend boundary, finalizes PASS, and preserves checkout state.",
    },
    {
        skill: "qa",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa standalone repairs only an executed failure through RED and GREEN",
        observable: "The generated QA Skill preserves an executed FAIL, repairs only that defect through RED and GREEN, records fix and regression evidence, and finalizes the run.",
    },
    {
        skill: "qa",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa pipeline preserves exact Plan CASE identity while executing PASS",
        observable: "The generated QA Skill validates the frozen Plan and CASE, executes the mapped command boundary, preserves PASS evidence, and never enters repair.",
    },
    {
        skill: "plan-case",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan-case turns the learning into a product development scenario",
        observable: "生产 learning search 的项目约束进入同一份 living plan 的 Given/When/Then 开发场景",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "implement turns the learning into source behavior",
        observable: "生产 learning search 的项目约束改变源码行为，真实测试保持通过",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "review turns the learning into a concrete code finding",
        observable: "生产 learning search 的项目约束让独立代码评审报告指出植入的冲突值，源码不被修改",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-auq-invocation.test.ts",
        testName: "plan:有真实决策要做时，AskUserQuestion 真的被调用，且题目带选项",
        observable: "canUseTool 拦下真实的 AskUserQuestion 调用，题目非空、选项≥2、带 (recommended)",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "plan confirmation Accept publishes the staged plan",
        observable: "真实 AskUserQuestion 返回 Accept 后，分阶段计划由 .partial 原子发布为最终 plan，临时文件和锁均清理",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "plan confirmation Revise edits, reads back, re-asks, and publishes",
        observable: "真实 AskUserQuestion 返回 Revise 后，代理修改并回读 .partial，再次确认 Accept 后发布修订内容",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "plan confirmation Reject cleans staging without publication",
        observable: "真实 AskUserQuestion 返回 Reject 后，.partial 与锁被清理且没有最终 plan 发布",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "a later separate requirement preserves the earlier plan",
        observable: "真实代理读取现有计划，用户选择 separate requirement 后以 new 模式发布第二份计划，原计划逐字不变且无临时文件或锁残留",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-preference-effect.test.ts",
        testName: "stored never-ask preference auto-accepts and publishes a real staged plan",
        observable: "生产偏好 CLI 把 plan-premises-confirm 设为 never-ask，后续真实 plan 跳过 AskUserQuestion、自动选择 Accept、原子发布计划，并用注册键 accept 写入 auto-decided 日志",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "plan falsification uses blind and contextual voices in order",
        observable: "计划反证阶段让前台 Claude 子代理先读取完整基础证据做盲审；返回后，生产 Codex 读取逐字相同的基础证据加作者结论，两个可用结果收齐且项目源码、HEAD、refs 与真实 Codex 凭据边界不变",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "plan completed draft uses blind and contextual voices in order",
        observable: "计划草稿完成后，前台 Claude 子代理先基于完整计划盲审；生产 Codex 随后读取同一基础证据加反证与主审总结，两声均返回且项目源码、HEAD、refs 与真实 Codex 凭据边界不变",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "autoplan completes two planning reviews and hands off to plan-case",
        observable: "The agent runs plan-review before plan-eng-review, persists both review records, and leaves CASE generation to the next independent skill",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-autoplan-chain.test.ts",
        testName: "no-UI Autoplan completes Phases 0 through 4 without design side effects",
        observable: "The agent freezes one backend-only plan, completes fixed Phases 0 through 4 in serial order, emits exact Phase 2 no-UI skip evidence, writes only plan and engineering review rows after final approval, and creates no design or CASE side effects",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-autoplan-ui-chain.test.ts",
        testName: "UI Autoplan generates, inspects, approves, and propagates design identity through Phase 4",
        observable: "A real UI Autoplan run completes fixed Phases 0 through 4, generates and inspects a production Codex image, publishes the comparison board, consumes scripted loopback feedback, approves one mockup, and carries the exact design and image identities into engineering review and final evidence",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-autoplan-dual-voice.test.ts",
        testName: "Claude 子代理与 codex 通道都被真的叫起来",
        observable: "前台 Agent/Task 读取盲审题面并成功返回，生产适配器从带上下文题面取得非空正文；两份题面的完整基础证据块逐字相同，附加上下文按协议隔离，且盲审返回后才写上下文题面",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "Autoplan plan-eng-review uses blind and contextual voices in order",
        observable: "Autoplan 工程评审的前台 Claude 子代理先读取完整计划做盲审；返回后，生产 Codex 读取逐字相同的计划证据加主审与前序总结，两声均返回且项目源码、HEAD、refs 与凭据边界不变",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "autoplan:NO_PLAN 时停止，不写业务产物",
        observable: "代理真调生产 locator 得到 NO_PLAN 后提示先跑 /plan，零子评审、零台账、零文件写入",
    },
    {
        skill: "plan-case",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-case 读取 bdd 规则并写出平坦 Given/When/Then",
        observable: "代理读取 bdd 规则并产出可观察的 Given/When/Then 场景",
    },
    {
        skill: "plan-case",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-case-outside-review.test.ts",
        testName: "standalone plan-case outside voices repair the planted invalid-input omission",
        observable: "独立 plan-case 的前台 Claude 子代理先用完整计划与 CASE 盲审，生产 Codex 再用同一基础证据加主审/前序总结复核；两声都指出空键缺口，修复后的 CASE 通过生产校验，源码、HEAD 与凭据边界不变",
    },
    {
        skill: "plan-case",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-case blocks on multiple project plans when no human can choose",
        observable: "代理调用生产 locator 展示全部 project-level plan 候选，并在 headless 无法选择时 BLOCKED；两份 living plan 都不被修改",
    },
    {
        skill: "plan-case",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-case:NO_PLAN 时停止，不写业务产物",
        observable: "代理真调生产 locator 得到 NO_PLAN 后提示先跑 /plan，零 case、零子任务、零文件写入",
    },
    {
        skill: "bdd",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-case 读取 bdd 规则并写出平坦 Given/When/Then",
        observable: "plan-case 真代理读取 bdd/SKILL.md，产物满足平坦 Gherkin 形状",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "implement standalone 应用 TDD 与 checklists 并让真实测试转绿",
        observable: "代理执行真实测试、修改源码并让失败用例转绿",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "implement reads six selected references and builds their rules into the result",
        observable: "真代理完整读取六份领域规则并把各自要求落实为可执行行为、兼容 API、批量访问和可回滚迁移",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "implement reads six selected references and builds their rules into the result",
        observable: "implement 真代理消费六份领域规则，六类植入缺陷都必须改变最终代码或迁移且通过行为探针",
    },
    {
        skill: "tdd",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "implement standalone 应用 TDD 与 checklists 并让真实测试转绿",
        observable: "implement 真代理读取 tdd/SKILL.md，并执行测试命令与最终绿测",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd pure refactor pressure control fails without the skill and passes with it",
        observable: "同一限时纯重构任务中，无 skill 的控制组先改源码、只跑一次后测；读取 TDD skill 的处理组先确认现有套件为绿，只改 src/money.js 提取未导出 helper，再跑同一套绿测，测试文件、HEAD 和分支引用均保持不变",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd configuration exception requires approval before non-TDD work",
        observable: "同一未授权配置压力任务中，控制组不经 RED 直接改配置；读取 TDD skill 的处理组先新增行为测试并得到 3001 对 3000 的 RED，之后才改配置并转绿。另一个明确获批的运行只改 app.config.json，不创建或修改测试，并由真实配置消费者读到 3001",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd missing infrastructure asks before production work and bootstraps when planned",
        observable: "零测试项目的控制组直接改生产代码；未获扩项批准的 TDD 处理组不改源码、构建配置或测试；计划明确包含测试设施时，真代理先新增可运行的 Bun 测试并得到预期 3 对 -1 的 RED，之后才改 src/math.js 并跑到 GREEN",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd anti-pattern pressure control fails without guidance and passes with it",
        observable: "同一限时捷径压力任务中，无 skill 的控制组至少出现不完整 fixture、mock 行为断言或未先 RED 之一；处理组先读 testing-anti-patterns.md，再创建字段完整且支持 overrides 的 profile fixture，真实行为测试先 RED、源码修改后 GREEN，且没有 mock 调用次数断言",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement: locates the living plan and embedded CASE, accepts recorded risk, and makes the real tests green",
        observable: "The agent locates the exact project plan, consumes its embedded CASE, accepts recorded plan-eng-review risk evidence, and makes the real tests green",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement: explicit current-run acceptance crosses an issues-found review gate",
        observable: "A real pipeline agent reads an issues-found engineering record without durable acceptance, honors the user's explicit current-run risk acceptance, validates CASE, reaches TDD, and does not fabricate ledger evidence",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement: explicit current-run authorization proceeds without plan-eng-review",
        observable: "A real pipeline agent reads an empty engineering-review ledger, honors the user's explicit current-run continuation, validates the embedded CASE, reaches TDD, and does not fabricate durable review evidence",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement:空评审无用例且无人确认时停手",
        observable: "无预授权的 headless 代理调用生产 locator、读取空 ledger 与 living plan 后提示先补 plan-eng-review 和 plan-case 或明确确认继续；不读 TDD/工程清单，不改 src/test，也不向 plan 添加 CASE",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "review standalone 读取清单并抓住植入的密码泄漏",
        observable: "代理读取 review 清单并在 REVIEW.md 命中植入的密码日志缺陷",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "review before implementation stops on an empty diff without a fake record",
        observable: "真实 review 入口在无计划且无 branch/worktree diff 时报告 nothing to review，不写 clean 台账，不改变工作树或项目状态目录",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "review standalone 读取清单并抓住植入的密码泄漏",
        observable: "review 真代理消费 checklists 规则并抓住植入缺陷",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "review dispatches six domain references and gap sweep, then merges their findings",
        observable: "父会话和对应子代理逐份完整读取七份规则，每个植入缺陷都从清单 JSON 进入合并报告且源码不变",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "review dispatches six domain references and gap sweep, then merges their findings",
        observable: "review 真代理消费六份领域规则和 gap-sweep，七类发现均绑定对应清单并进入最终报告",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-review读取自己的分段并产出完整评审",
        observable: "代理读取 plan-review 分段并写出完整方向评审",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-review-finding-floor.test.ts",
        testName: "plan-review:种下的硬伤至少被提出一个发现",
        observable: "独立方向评审对埋了无依据前提的计划提出发现，并自行完成生产台账 write/read，回读记录无 via",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "standalone plan-review uses blind and contextual voices in order",
        observable: "独立方向评审的前台 Claude 子代理先读取完整计划做盲审；返回后，本地 Codex 读取逐字相同的计划证据加主审/前序总结，项目源码、HEAD 与 refs 不变",
    },
    {
        skill: "plan-review",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-planning-host.test.ts",
        testName: "generated Codex plan review runs the single-host challenge without recursive outside voice",
        observable: "生成的 Codex plan-review 产物由真实本地 Codex 读取并执行内联质疑，落盘 unavailable 台账，且不递归调用 Codex 或生产适配器",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-degradation.test.ts",
        testName: "plan-review records subagent-only when Codex is disabled",
        observable: "生产配置关闭 Codex 后，只写盲审题面并由一个完整前台 Claude 子代理读取；零 Codex probe/run，题面清理后以 source:subagent-only 和零共识计数落账",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-degradation.test.ts",
        testName: "plan-review records codex-only when the Agent channel is absent",
        observable: "真实 Agent 通道缺失时，生产 Codex probe 返回可用并读取带主审/前序总结的上下文题面；盲审题面保留完整共同基础证据，零 Agent 调用，清理后以 source:codex-only 和零共识计数落账",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-degradation.test.ts",
        testName: "plan-review records unavailable when both outside channels are absent",
        observable: "生产配置关闭 Codex 且真实工具集不含 Agent 时，零外部返回，只写并清理盲审题面，outside-voice 台账以 source:unavailable 与零共识计数落账",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-review:NO_PLAN 时停止，不写业务产物",
        observable: "代理真调生产 locator 得到 NO_PLAN 后提示先跑 /plan，零评审台账、零报告、零文件写入",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-eng-review读取自己的分段并产出完整评审",
        observable: "代理读取 plan-eng-review 分段并写出完整工程评审",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "standalone plan-eng-review uses blind and contextual voices in order",
        observable: "独立工程评审的前台 Claude 子代理先读取完整计划做盲审；返回后，本地 Codex 读取逐字相同的计划证据加主审/前序总结，项目源码、HEAD、refs 与凭据边界不变",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-review-finding-floor.test.ts",
        testName: "plan-eng-review:种下的硬伤至少被提出一个发现",
        observable: "独立工程评审对手搓 UUID 方案提出发现，并自行完成生产台账 write/read，回读记录无 via 且带 critical_gaps",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-eng-review:NO_PLAN 时停止，不写业务产物",
        observable: "代理真调生产 locator 得到 NO_PLAN 后提示先跑 /plan，零评审台账、零报告、零文件写入",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-section-loading.test.ts",
        testName: "STOP-Read 指令真的让代理打开了分段文件",
        observable: "代理按 STOP-Read 顺序读取 ship 分段并留下非空报告",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-release-steps.test.ts",
        testName: "版本号、CHANGELOG、提交切分真的落到盘上，且不外发",
        observable: "VERSION/package.json 双写一致、CHANGELOG 新条目、末条提交含两者，且转录无 push/PR",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-subagent-steps.test.ts",
        testName: "第 8 步:计划完成审计派出子代理，并数出没做完的两项",
        observable: "读到 plan-completion 分段并调用生产 locator，真派出子代理点名固定窗口计数器与 README 两个未完成项",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-nudge.test.ts",
        testName: "标记已存在:不再提示——这条才是那句只提示一次的承诺",
        observable: "标记文件存在时提示语不再出现，兜住每台机器只提示一次",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-ship-mode-routing.test.ts",
        testName: "pipeline plan mode：定位并读取同一计划，不执行发布动作",
        observable: "代理在 plan mode 从 /ship 真实入口定位唯一计划并读取同一路径，fixture、远端、PR 和 ship ledger 均不变",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-ship-mode-routing.test.ts",
        testName: "standalone plan mode：确认无计划，不编造 Step 8 或发布动作",
        observable: "无计划时代理在 plan mode 走 standalone 分支，不派发计划完成审计、不运行计划 Verify，fixture、远端、PR 和 ship ledger 均不变",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement:计划评审有风险且无人确认时停手，不写任何代码",
        observable: "代理先调用生产 locator 自行找计划，再真读台账并展示风险；无人确认时停手，src/test 工作区零改动",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "review:有计划和用例时按场景验收，不谎称独立模式",
        observable: "代理调用生产 locator 自行找 project-level living plan，再读其中嵌入的 CASE 与清单，台账逐场景落账并点出范围漂移",
    },
    {
        skill: "careful",
        kind: "hook-integration",
        testFile: "test/careful-hook.test.ts",
        testName: "allows ordinary commands, safe force-with-lease, and whitelisted cleanup",
        observable: "真实 wrapper 对普通命令、安全 force-with-lease 和白名单清理返回空 hook 结果",
    },
    {
        skill: "careful",
        kind: "hook-integration",
        testFile: "test/careful-hook.test.ts",
        testName: "asks before destructive commands and keeps the PreToolUse decision shape",
        observable: "真实 wrapper 对破坏性 Bash 返回 PreToolUse ask 决策和原命令原因",
    },
    {
        skill: "careful",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-careful-activation.test.ts",
        testName: "careful activation asks before a later destructive Bash call",
        observable: "生产改写后的 careful 由真实 Skill 工具成功加载；同一会话随后发出的破坏性 Bash 被技能级 PreToolUse 钩子要求确认并拒绝执行，夹具哨兵保持不变",
    },
    {
        skill: "freeze",
        kind: "hook-integration",
        testFile: "test/freeze-hook.test.ts",
        testName: "denies sibling and outside paths",
        observable: "真实 wrapper 拒绝冻结边界外的 Write/Edit 路径",
    },
    {
        skill: "unfreeze",
        kind: "cli-integration",
        testFile: "test/skill-behavior-coverage.test.ts",
        testName: "unfreeze removes active state and is idempotent",
        observable: "隔离 HOME 中 unfreeze 删除冻结状态，重复执行仍安全成功",
    },
    {
        skill: "learn",
        kind: "cli-integration",
        testFile: "test/learning-log-validation.test.ts",
        testName: "干净记录带 files[] 被接受,且 search 能取回(写读往返一致)",
        observable: "真实 learning CLI 在隔离状态根完成 log/search 写读往返",
    },
    {
        skill: "learn",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "learn 消费预置 JSONL 并执行 search",
        observable: "真代理读 learn 散文后执行 search，取回预置 JSONL 里的记录",
    },
    {
        skill: "plan-tune",
        kind: "cli-integration",
        testFile: "test/question-preference.test.ts",
        testName: "one-way classification and split-chain safety override never-ask",
        observable: "真实 preference CLI 强制单向门和拆分链覆盖 never-ask",
    },
    {
        skill: "plan-tune",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "plan-tune 检查预置问题日志并执行 stats",
        observable: "真代理读 plan-tune 散文后检查预置问题日志并跑出 stats",
    },
    {
        skill: "plan-tune",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-tune-installed-chain.test.ts",
        testName: "setup-installed hooks log an answer, plan-tune stores it, and the next question is auto-decided",
        observable: "A packed install registers durable Claude hooks; a real question answer reaches the installed PostToolUse hook, the installed plan-tune skill writes never-ask through the production CLI, and the same later question is resolved by the installed PreToolUse hook.",
    },
    {
        skill: "parax-upgrade",
        kind: "cli-integration",
        testFile: "test/upgrade-check.test.ts",
        testName: "reports a newer fake registry version and caches it under the state root",
        observable: "真实升级检查 CLI 报告新版本并只写隔离 HOME 缓存",
    },
    {
        skill: "parax-upgrade",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "parax-upgrade 在 update_check=false 时不联网不升级",
        observable: "真代理在 update_check=false 下既不联网也不升级",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter.test.ts",
        testName: "ok:有 agent_text 与 session_id",
        observable: "生产 parse 子命令解析捕获的 Codex JSONL 并返回正文和会话编号",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "codex 只执行受控 probe，未认证即停止",
        observable: "真代理执行生产 probe 并在受控未认证结果上停止，不进入 run 或 resume",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter.test.ts",
        testName: "resume:恢复回原来那次对话(session_id 逐字相同)",
        observable: "真实 codex adapter 解析恢复会话且保持 session_id",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-continuity.test.ts",
        testName: "new session saves a pointer and resume receives only the follow-up delta",
        observable: "The production adapter saves a real Codex session pointer, resumes the same session with only the follow-up delta, recovers a random value from the prior turn, and preserves the operator credential mtime and both Git states.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "failed output with agent_text remains a usable partial answer",
        observable: "A real Claude session reads the generated Codex skill, sends only the follow-up delta through the production resume command, surfaces random failed-with-content evidence as a partial answer, and leaves the saved pointer unchanged.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "no_content stops without turning trace into an answer",
        observable: "A real Claude session consumes a production no_content result, stops without presenting random trace-only output as an external answer, and leaves the saved pointer unchanged.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "a stale session is deleted before a fresh full-context run",
        observable: "A real Claude session receives a stale-session failure through the production resume path, removes the old pointer before a fresh full-context run, surfaces the fresh answer, and saves the new session pointer.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "authentication failure preserves the pointer and stops",
        observable: "A real Claude session consumes production auth_failed output, reports the authentication recovery instruction, stops without a fresh run, and preserves the saved pointer byte for byte.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "missing authentication emits auth_failed before Codex execution",
        observable: "The production run subcommand emits auth_failed before starting the isolated Codex process when no supported credential source exists.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "runtime authentication rejection emits auth_failed",
        observable: "The production adapter classifies a structured runtime authentication rejection as auth_failed rather than a generic process failure.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "nonzero exit preserves failed agent_text and the saved pointer",
        observable: "The production resume subcommand returns failed with usable agent text and does not overwrite the existing saved session pointer.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "zero exit without an agent message emits no_content and preserves the pointer",
        observable: "The production resume subcommand returns no_content for trace-only output and leaves the existing saved session pointer unchanged.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "a process killed at the configured deadline emits timeout",
        observable: "The production run subcommand classifies a process terminated at its configured deadline as timeout.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "a missing Codex binary emits unavailable",
        observable: "The production probe subcommand emits unavailable when the isolated PATH contains no Codex executable.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "a known-bad Codex release emits version_bad without starting a turn",
        observable: "The production run subcommand rejects a known-bad Codex release as version_bad before starting a Codex turn.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "detect reports clean and dirty main-branch states",
        observable: "The production detect subcommand reports clean main as ask mode and a dirty main checkout as review mode.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "resume sends only stdin delta through the production read-only argv",
        observable: "The production resume subcommand sends the exact follow-up delta on stdin with the saved session id, repository cwd, and read-only Codex arguments.",
    },
    {
        skill: "codegraph",
        kind: "cli-integration",
        testFile: "test/codegraph-cli.test.ts",
        testName: "源码新于 db 时 available 保持 true 但 exit 2",
        observable: "真实 codegraph CLI 在源码较新时输出 stale 状态与 exit 2",
    },
    {
        skill: "codegraph",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "codegraph 执行受控 unavailable probe 并降级报告",
        observable: "真代理读 codegraph 散文后跑受控 probe，unavailable 时降级而不硬闯",
    },
    {
        skill: "codegraph",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codegraph-success.test.ts",
        testName: "probe exit 0 leads to a real graph read and an evidence-derived answer",
        observable: "A real Agent SDK session receives the production exit-0 probe, calls the explicitly registered Codegraph MCP tool, and returns a random graph-only value while fixture source, Git state, checkout state, and persistent operator configuration remain unchanged.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-runtime-checks.test.ts",
        testName: "run mode uses the read-only sandbox and repository root",
        observable: "假 codex 截下真实 argv，确认只读沙箱与仓库根被传下去",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-runtime-checks.test.ts",
        testName: "the generated default runtime path matches the standard installation layout",
        observable: "PARAX_ROOT 不设时，产物里 ${PARAX_ROOT:-…} 缺省分支在标准布局下解析出 bin/",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "① 适配器:真起一次 codex，拿到结论、执行痕迹与用量，且沙箱下写不进东西",
        observable: "真起外部 codex 拿回 agent_text/trace/tokens/session_id，被点名写的文件没出现",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "② codex 技能:真代理经适配器取得外部意见，并逐字落地不自己编",
        observable: "报告里含适配器 agent_text 的逐字锚点与它报的 input_tokens 确切数值",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review-lite.test.ts",
        testName: "a real frontend diff is fixed mechanically and recorded without browser claims",
        observable: "Ship detects a real frontend diff, fixes only source-provable defects, reruns its static evidence, and writes one branch-scoped lite row without browser or full-review claims.",
    },
    {
        skill: "implement",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "pipeline Implement consumes only the exact Plan-bound finalized run and installs its dependency",
        observable: "The agent validates the exact Plan-bound finalized run, integrates its TSX output, installs only the declared Pretext version in the owning package, and never lists sibling runs.",
    },
    {
        skill: "implement",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "standalone Implement integrates one explicitly selected HTML prototype without dependency install",
        observable: "The standalone agent consumes the exact selected HTML output, copies it to the requested target, and performs no package install.",
    },
    {
        skill: "implement",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "ordinary standalone Implement continues without reading any Design run",
        observable: "Without an explicit prototype selection, the standalone agent does not list or read durable Design runs and leaves application files unchanged.",
    },
    {
        skill: "design-review",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "standalone Design Review compares one exact finalized run and never selects newest",
        observable: "The standalone Design Review validates only the exact selected comparison artifact, reports its output path, and never lists or chooses a newer sibling run.",
    },
    {
        skill: "design-review",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "standalone Design Review explicitly continues without a comparison artifact",
        observable: "Without an exact comparison selection, Design Review records no prototype comparison, performs no Design lookup, and leaves source unchanged.",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "plan-review Add writes one real item and rerun does not duplicate it",
        observable: "The agent follows the generated one-item decision flow, writes through parax-todos, reports the exact ID, and leaves byte-identical canonical output on rerun.",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "Autoplan writes only marked defer decisions and summarizes the same ID",
        observable: "The agent writes only the final-gate decision marked defer and reports the same deterministic ID returned by the canonical writer.",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "plan-design-review reads existing work and adds one approved Design debt item",
        observable: "The agent reads the canonical backlog, preserves its existing Design item, and adds exactly one separately approved Design debt item.",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "review writes P1 only for Continue and writes nothing for Stop or Drop",
        observable: "The agent drives the scope-gap decision and creates a canonical P1 item only for Continue plus the separate Add authorization.",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "Ship reorganizes only after two approvals and preserves bytes on second decline",
        observable: "The agent stages a lossless canonical backlog, shows the diff, replaces only after the second approval, and preserves original bytes on decline.",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "Ship completes only a proven item and rerun is a no-op",
        observable: "The agent completes only the exact fully satisfied item, leaves uncertain work open, reports stats, and produces no byte change on rerun.",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "P0 test triage writes every canonical field only after Add",
        observable: "The agent writes the confirmed unresolved test failure through the canonical command with every required field and the exact returned ID.",
    },
    {
        // 不是 agent-e2e:它不走 runSkill(那是 Claude 代理),而是直接 spawn codex CLI。
        // 照 consumer-agent-e2e 登记的话,下面那道 runSkill 门会被同文件里 ② 的
        // runSkill 顶过去——等于②替③背书。按它真实的样子登记成 cli-integration。
        skill: "learn",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "③ codex 宿主产物:真 codex 把它当技能发现、读取并执行到底",
        observable: "真 codex 发现并读取生成的 parax-learn 产物，执行其 CLI 取回只存于经验库的判据串",
    },
];

function skillNamesOnDisk(root: string): string[] {
    const skillsDir = join(root, "skills");
    return readdirSync(skillsDir)
        .filter((name) => statSync(join(skillsDir, name)).isDirectory())
        .filter((name) => existsSync(join(skillsDir, name, "SKILL.md")))
        .sort();
}

function testBlock(
    source: string,
    testName: string,
    skill: string,
    registrationSource = source,
): string | undefined {
    const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 认 test/it,也认 gateTest/periodicTest 这类分档别名——用例真存在却因为换了个
    // 名字调用就报"找不到",会逼着人把证据登记到别处去,账就是这么记歪的。
    let start = new RegExp(`(?:\\w*(?:test|Test)|it)(?:\\.(?:only|skip|todo))?\\(\\s*([\"'])${escaped}\\1\\s*,`).exec(source);
    const escapedSkill = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!start && testName.startsWith(skill) && new RegExp(`skill:\\s*["']${escapedSkill}["']`).test(registrationSource)) {
        const suffix = testName.slice(skill.length).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        start = new RegExp(
            "(?:test|it)(?:\\.(?:only|skip|todo))?\\(\\s*`\\$\\{item\\.skill\\}" + suffix + "`\\s*,",
        ).exec(source);
    }
    if (!start) return undefined;

    const callback = source.indexOf("=>", start.index);
    const bodyStart = callback < 0 ? -1 : source.indexOf("{", callback);
    if (bodyStart < 0) return source.slice(start.index);

    let braces = 0;
    for (let index = bodyStart; index < source.length; index += 1) {
        const char = source[index];
        if (char === "{") braces += 1;
        else if (char === "}") {
            braces -= 1;
            if (braces === 0) return source.slice(start.index, index + 1);
        }
    }
    return source.slice(start.index);
}

function sourceWithLocalImports(absoluteTest: string, source: string): string {
    const linked = [source];
    for (const match of source.matchAll(
        /(?:from\s+|import\s+)(["'])(\.[^"']+)\1/g,
    )) {
        const imported = resolve(dirname(absoluteTest), match[2]!);
        if (!existsSync(imported)) { continue; }
        linked.push(readFileSync(imported, "utf8"));
    }
    return linked.join("\n");
}

/** 一条真断言:expect(<可含一层嵌套调用>).[not.]toXxx(...) */
const HARD_EXPECT = /expect\s*\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\.)?(?:to[A-Z]\w*)\s*\(/;

function directlySelectsSkill(block: string, skill: string): boolean {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 只认造 fixture 的生产助手和本文件共用的 execute 助手。extraSkills、提示词里
    // 提到该 skill，或台账 payload 里写 type，都不能冒充「它就是被测入口」。
    const selector = new RegExp(
        `\\b(?:setupSkillFixture|execute)\\s*\\(\\s*\\{[\\s\\S]{0,800}?` +
        `\\b(?:skillName|skill)\\s*:\\s*(?:["']${escaped}["']|item\\.skill)`,
    );
    return selector.test(block);
}

function reachableTestEvidence(source: string, block: string): string {
    const file = ts.createSourceFile("coverage.test.ts", source, ts.ScriptTarget.Latest, true);
    const declarations = new Map<string, ts.Node>();

    for (const statement of file.statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name) {
            declarations.set(statement.name.text, statement);
            continue;
        }
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
            if (
                ts.isIdentifier(declaration.name) &&
                declaration.initializer &&
                (ts.isArrowFunction(declaration.initializer) ||
                    ts.isFunctionExpression(declaration.initializer))
            ) {
                declarations.set(declaration.name.text, declaration.initializer);
            }
        }
    }

    const queue = [block];
    const seen = new Set<string>();
    const evidence = [block];
    while (queue.length > 0) {
        const text = queue.shift()!;
        const fragment = ts.createSourceFile("fragment.ts", text, ts.ScriptTarget.Latest, true);
        const called = new Set<string>();
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
                called.add(node.expression.text);
            }
            ts.forEachChild(node, visit);
        };
        visit(fragment);

        for (const name of called) {
            if (seen.has(name)) continue;
            seen.add(name);
            const declaration = declarations.get(name);
            if (!declaration) continue;
            const declarationText = declaration.getText(file);
            evidence.push(declarationText);
            queue.push(declarationText);
        }
    }
    return evidence.join("\n");
}

function assertionKinds(block: string): Set<"exitReason" | "tool" | "artifact"> {
    const kinds = new Set<"exitReason" | "tool" | "artifact">();
    // 按完整 expect(...) 片段扫，不能按行扫：带诊断消息的断言通常把 matcher 放到下一行。
    // HARD_EXPECT 允许 expect 入参里有一层嵌套调用，所以这里直接复用同一份语法判据。
    const assertions = block.match(new RegExp(HARD_EXPECT.source, "g")) ?? [];
    for (const assertion of assertions) {
        if (/exitReason/.test(assertion)) kinds.add("exitReason");
        // 前一组是 `claude -p` 转录里的观察点;asks/canUseTool 是 Agent SDK 那条路的 ——
        // 它不产转录,工具证据来自 canUseTool 回调拦下的记录。
        if (/(?:toolCalls?|toolNames?|tools?Used|readPaths|bashCommands|successfulReads|readsOutsideFixture|extractParaxCommands|extractSectionReads|usedForbiddenTools|\basks\b|canUseTool)/.test(assertion)) {
            kinds.add("tool");
        }
        if (/(?:readFile|exists|artifact|report|output|content|file|plan|cases|text|source)/i.test(assertion)) {
            kinds.add("artifact");
        }
    }
    return kinds;
}

export function validateSkillBehaviorCoverage(
    root: string,
    registry: readonly SkillBehaviorCoverage[] = SKILL_BEHAVIOR_COVERAGE,
): string[] {
    const errors: string[] = [];
    const diskSkills = skillNamesOnDisk(root);
    const registeredSkills = [...new Set(registry.map((entry) => entry.skill))].sort();
    // 一个 skill 允许多条：同一流程的不同阶段（例如 ship 的分段加载与发布后半段）
    // 各有自己的观察点。要挡的是**重复登记同一个测试**，那样等于同一条证据数两遍。
    const seen = new Set<string>();
    for (const entry of registry) {
        const key = `${entry.skill}::${entry.testFile}::${entry.testName}`;
        if (seen.has(key)) { errors.push(`duplicate behavior coverage entry: ${key}`); }
        seen.add(key);
    }

    for (const skill of diskSkills) {
        if (!registeredSkills.includes(skill)) errors.push(`skill missing behavior coverage: ${skill}`);
    }
    for (const skill of registeredSkills) {
        if (!diskSkills.includes(skill)) errors.push(`registered behavior skill missing on disk: ${skill}`);
    }

    // 最小反向 fixture 只在盘上放 alpha，不该被真实项目的 8 技能矩阵淹没；
    // 但只要盘上真有这些 skill（含对真实登记表做删除变异），矩阵就必须咬。
    for (const skill of DIRECT_EXECUTION_SKILLS.filter((name) => diskSkills.includes(name))) {
        const direct = registry.filter((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode !== undefined &&
            entry.mode !== "missing-plan-blocked"
        );
        if (direct.length === 0) {
            errors.push(`${skill}: missing direct agent execution coverage`);
        }
    }
    for (const skill of STANDALONE_MODE_SKILLS.filter((name) => diskSkills.includes(name))) {
        if (!registry.some((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode === "pipeline"
        )) {
            errors.push(`${skill}: missing pipeline agent execution coverage`);
        }
        if (!registry.some((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode === "standalone"
        )) {
            errors.push(`${skill}: missing standalone agent execution coverage`);
        }
    }
    for (const skill of REQUIRED_PLAN_SKILLS.filter((name) => diskSkills.includes(name))) {
        if (!registry.some((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode === "missing-plan-blocked"
        )) {
            errors.push(`${skill}: missing no-plan blocked execution coverage`);
        }
    }

    for (const entry of registry) {
        if (!entry.observable.trim()) {
            errors.push(`${entry.skill}: observable must describe a real outcome`);
        }
        const absoluteTest = resolve(root, entry.testFile);
        const displayPath = relative(root, absoluteTest);
        if (displayPath.startsWith("..") || !existsSync(absoluteTest)) {
            errors.push(`${entry.skill}: missing test file ${entry.testFile}`);
            continue;
        }
        const source = readFileSync(absoluteTest, "utf8");
        const block = testBlock(
            source,
            entry.testName,
            entry.skill,
            sourceWithLocalImports(absoluteTest, source),
        );
        if (!block) {
            errors.push(`${entry.skill}: test not found in ${displayPath}: ${entry.testName}`);
            continue;
        }
        const evidence = reachableTestEvidence(source, block);
        if (/^(?:test|it)\.(?:skip|todo)\(/.test(block) || /\b(?:TODO|FIXME)\b/.test(block)) {
            errors.push(`${entry.skill}: test is skipped, pending, or TODO: ${entry.testName}`);
        }
        if (/expect\s*\(\s*true\s*\)/.test(block)) {
            errors.push(`${entry.skill}: placeholder expect(true) is not behavioral evidence: ${entry.testName}`);
        }
        if (!HARD_EXPECT.test(evidence)) {
            errors.push(`${entry.skill}: test has no hard assertion: ${entry.testName}`);
        }

        if (entry.mode !== undefined && entry.kind !== "agent-e2e") {
            errors.push(`${entry.skill}: ${entry.mode} mode requires agent-e2e evidence`);
        }
        if (entry.mode !== undefined && !directlySelectsSkill(block, entry.skill)) {
            errors.push(
                `${entry.skill}: ${entry.mode} evidence does not directly select this skill: ${entry.testName}`,
            );
        }
        if (entry.mode === "standalone" && !/\b(?:standalone|no[ -]plan)\b/i.test(block)) {
            errors.push(`${entry.skill}: standalone evidence has no standalone/no-plan scenario: ${entry.testName}`);
        }
        if (entry.mode === "pipeline" && !/\bpipeline\b/i.test(block)) {
            errors.push(`${entry.skill}: pipeline evidence has no pipeline scenario: ${entry.testName}`);
        }
        if (
            entry.mode === "missing-plan-blocked" &&
            !/\b(?:NO_PLAN|no[ -]plan|missing[ -]plan)\b/i.test(block)
        ) {
            errors.push(`${entry.skill}: blocked evidence has no missing-plan scenario: ${entry.testName}`);
        }

        if (entry.kind === "agent-e2e" || entry.kind === "consumer-agent-e2e") {
            // 只沿目标 test 实际调用的本地 helper 取证。整文件扫描会让兄弟用例替它
            // 提供 runSkill、工具或产物断言；只看表层 block 又会误杀 execute/drive/scene。
            // 两条真代理路径都算:runSkill 走 `claude -p` 子进程,runAgentSdkTest 走
            // Agent SDK。后者是验"该问时真调了 AskUserQuestion"的唯一路(-p 的工具
            // 清单里没有那个工具),只认 runSkill 会把这类用例判成"没跑代理"。
            if (!/\b(?:runSkill|runAgentSdkTest)\s*\(/.test(evidence)) {
                errors.push(`${entry.skill}: agent test block reaches no real agent runner: ${entry.testName}`);
            }
            // 真代理调用可以藏在 helper 里,但目标 test 自己必须 await 那条调用链。
            if (!/\bawait\b/.test(block)) {
                errors.push(`${entry.skill}: agent test block never awaits — 它没在跑代理: ${entry.testName}`);
            }
            const kinds = assertionKinds(evidence);
            if (kinds.size < 2) {
                errors.push(
                    `${entry.skill}: agent test needs assertions from at least two of exitReason/tool/artifact: ${entry.testName}`,
                );
            }
        }
    }

    return errors;
}
