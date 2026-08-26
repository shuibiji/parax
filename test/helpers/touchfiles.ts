/**
 * @fileoverview 按 diff 挑付费用例:只跑依赖被改动的那些。
 *
 * 机制移植自参考实现(gstack test/helpers/touchfiles.ts):每个用例声明自己依赖
 * 哪些源文件,跑之前对一遍 `git diff`,没被碰过的跳过;命中"全局依赖"则全跑。
 * `matchGlob` / `detectBaseBranch` / `getChangedFiles` / `selectTests` 四个函数
 * 与那边逐行同构。
 *
 * ## 一处有意的偏离:按**文件**为键,不按用例名
 *
 * 参考实现按 testName 建表(它的运行器按名字过滤)。parax 这边不这么做,原因是
 * 实测过的教训:本会话里用例名漂移已经咬过两次(改个名字,登记表当场找不到)。
 * parax 有 45+ 条用例名、其中若干是模板字面量拼出来的,按名字建表就是给漂移
 * 留门。付费文件本身只有 1-3 个用例,按文件挑的成本差很小。
 *
 * 代价说明白:同一文件里的用例共享一份依赖,任一依赖被改就整个文件都跑。
 *
 * ## 防漏登记
 *
 * 新增付费文件却忘了登记,会静默地永远不被挑中——比多跑几次糟得多。
 * test/touchfiles.test.ts 有一道完整性门:盘上每个 skill-e2e-*.test.ts
 * 都必须在表里,漏一个就红。
 */
import {spawnSync} from "node:child_process";

/**
 * 路径对 glob。`**` 跨任意层级,`*` 只在单层内匹配。
 * 与参考实现同一份实现。
 */
export function matchGlob(file: string, pattern: string): boolean {
    const regexStr = pattern
        .replace(/\./g, "\\.")
        .replace(/\*\*/g, "{{GLOBSTAR}}")
        .replace(/\*/g, "[^/]*")
        .replace(/\{\{GLOBSTAR\}\}/g, ".*");
    return new RegExp(`^${regexStr}$`).test(file);
}

/**
 * 付费用例文件 → 它依赖的源文件模式。
 *
 * 依赖是从每个文件真实的 `skillName` / `extraSkills` / `runtimePaths` 取出来的,
 * 不是按文件名猜的。改了哪个技能的散文,只有真驱动它的那些用例会被挑中。
 */
export const E2E_TOUCHFILES: Readonly<Record<string, readonly string[]>> = {
    // AUQ:提问格式契约由 preamble 的子生成器产出,所以契约文件是它的直接依赖
    "test/skill-e2e-auq-format.test.ts": [
        "skills/plan/**", "skills/plan-review/**", "skills/review/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-auq-fallback.test.ts": [
        "skills/implement/**", "skills/plan-case/**", "skills/plan/**",
        "skills/tdd/**", "skills/checklists/**",
        "hosts/claude/hooks/auq-fallback-hook.ts",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
    ],

    // AUQ 工具调用:验"散文说要问时，工具真的被调用了"。走 Agent SDK 的 canUseTool，
    // 所以运行器与 SDK 依赖本身也是它的依赖。
    "test/skill-e2e-auq-invocation.test.ts": [
        "skills/plan/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "test/helpers/agent-sdk-runner.ts",
        "test/helpers/claude-bin.ts",
        "test/helpers/auq-capture.ts",
    ],

    "test/skill-e2e-plan-design-review.test.ts": [
        "skills/plan-design-review/**", "scripts/resolvers/gen-plan-design-review.ts",
        "bin/**", "lib/**",
    ],
    "test/skill-e2e-plan-design-semantics.test.ts": [
        "skills/plan-design-review/**", "test/helpers/current-route-judge.ts",
    ],
    "test/skill-e2e-todos.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-design-review/**",
        "skills/review/**", "skills/ship/**", "skills/implement/**",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-todos.ts", "lib/todos-artifact.ts",
        "docs/TODOS-format.md", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/auq-capture.ts", "test/helpers/e2e-fixture.ts",
    ],

    "test/skill-e2e-design-review-lite.test.ts": [
        "skills/ship/**", "scripts/resolvers/gen-design-review-lite.ts",
        "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts",
        "bin/parax-review-log.ts", "lib/design-audit.ts",
        "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
    ],
    "test/skill-e2e-design-artifact-consumers.test.ts": [
        "skills/implement/**", "skills/review/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-pretext-install.ts", "lib/design-artifact.ts",
        "lib/design-finalized.ts", "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
    ],
    "test/skill-e2e-design-auq.test.ts": [
        "skills/design-consultation/**", "skills/design-shotgun/**",
        "skills/design-html/**", "skills/design-review/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
        "test/helpers/e2e-fixture.ts",
    ],
    "test/skill-e2e-design-consultation.test.ts": [
        "skills/design-consultation/**", "scripts/resolvers/gen-design-runtime.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts",
        "bin/parax-plan-artifact.ts", "lib/design-artifact.ts", "lib/design-system-artifact.ts",
        "lib/design-taste.ts", "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
        "test/helpers/llm-judge.ts",
    ],
    "test/skill-e2e-design-shotgun.test.ts": [
        "skills/design-shotgun/**", "scripts/resolvers/gen-design-runtime.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts",
        "bin/parax-codex.ts", "bin/parax-plan-artifact.ts", "lib/design-artifact.ts", "lib/design-board.ts",
        "lib/design-daemon*.ts", "lib/design-taste.ts", "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
    ],
    "test/skill-e2e-design-html.test.ts": [
        "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-design-html.ts", "bin/parax-browser.ts",
        "lib/design-finalized.ts", "lib/pretext-artifact.ts", "lib/browser-*.ts",
        "assets/pretext/**", "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
        "test/helpers/llm-judge.ts",
    ],
    "test/skill-e2e-design-review.test.ts": [
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "bin/parax-plan-artifact.ts",
        "bin/parax-review-log.ts", "bin/parax-todos.ts", "bin/parax-visual-compare.ts",
        "lib/design-artifact.ts", "lib/design-audit.ts", "lib/design-visual-comparison.ts",
        "lib/image-metadata.ts", "lib/case-visual-target.ts", "lib/plan-artifact.ts",
        "lib/browser-*.ts", "lib/todos-artifact.ts",
        "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts", "test/helpers/llm-judge.ts",
    ],

    "test/skill-e2e-qa.test.ts": [
        "skills/qa/**", "skills/qa-only/**", "scripts/resolvers/gen-qa-methodology.ts",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-qa-run.ts", "bin/parax-review-log.ts",
        "lib/qa-artifact.ts", "lib/qa-execution.ts", "lib/plan-artifact.ts",
        "lib/bdd-case-shape.ts", "lib/case-visual-target.ts",
        "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
        "test/helpers/checkout-state.ts", "test/helpers/transcript-analysis.ts",
    ],

    // autoplan 无 UI 全链:固定 Phase 0..4，设计阶段跳过，两个适用评审到最终批准后才落账
    "test/skill-e2e-autoplan-chain.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "bin/parax-plan-locate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
    ],
    "test/skill-e2e-autoplan-ui-chain.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-design-review/**",
        "skills/plan-eng-review/**", "bin/**", "lib/**",
        "test/helpers/autoplan-chain.ts", "test/helpers/transcript-analysis.ts",
    ],

    // autoplan 双声:两个通道都被真的叫起来。只跑到 Phase 1 派发就收工,
    // 所以它盯的是双声接线本身,不含 plan-case / bdd。
    "test/skill-e2e-autoplan-dual-voice.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**",
        "bin/parax-codex.ts", "bin/parax-plan-locate.ts", "bin/parax-slug.ts",
    ],

    // 代码评审双声:共享题面依次交给 Claude subagent 与真实 Codex，并验证有无计划两条路径。
    "test/skill-e2e-review-dual-voice.test.ts": [
        "skills/review/**", "scripts/resolvers/gen-review-adversarial-step.ts",
        "bin/parax-base-branch.ts", "bin/parax-plan-locate.ts", "bin/parax-slug.ts",
        "bin/parax-case-validate.ts", "bin/parax-config.ts", "bin/parax-codex.ts",
        "lib/bdd-case-shape.ts", "test/helpers/autoplan-dual-voice.ts",
    ],

    // 评审底线:埋了硬伤必须提出发现
    "test/skill-e2e-review-finding-floor.test.ts": [
        "skills/plan-review/**", "skills/plan-eng-review/**",
        "test/fixtures/forcing-finding-seeds.ts",
    ],

    // 清单消费效果:implement 把六份领域规则写进代码，review 派发并合并七份规则的发现。
    "test/skill-e2e-checklist-consumption.test.ts": [
        "skills/implement/**", "skills/review/**", "skills/tdd/**", "skills/checklists/**",
        "bin/parax-base-branch.ts", "bin/parax-case-validate.ts", "bin/parax-config.ts",
        "bin/parax-diff-scope.ts", "bin/parax-plan-locate.ts", "bin/parax-review-log.ts",
        "bin/parax-slug.ts", "test/helpers/checklist-consumption.ts",
        "test/helpers/transcript-analysis.ts",
    ],

    // 分段 A/B:分段版 vs 单体版,同一道题比产出。
    // 依赖里必须有 gen-sections.ts —— 对照组就是照它的非 claude 分支造出来的,
    // 那条分支一改,对照组跟着变,这条 A/B 的结论也就跟着变。
    "test/skill-e2e-carve-ab.test.ts": [
        "skills/plan-review/**",
        "test/fixtures/carve-ab-plan.ts", "test/helpers/carve-inline.ts",
        "test/helpers/llm-judge.ts", "scripts/resolvers/gen-sections.ts",
    ],

    // codex:适配器、宿主配置、宿主产物的生成链
    "test/skill-e2e-codex-real.test.ts": [
        "skills/codex/**", "skills/learn/**",
        "bin/parax-codex.ts", "bin/parax-learning.ts",
        "hosts/codex.ts", "scripts/host-docs.ts", "scripts/gen-skill-docs.ts",
    ],

    // Codex planning host: generated single-host protocol, real local Codex, and production ledger write.
    "test/skill-e2e-codex-planning-host.test.ts": [
        "skills/plan-review/**", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "hosts/codex.ts", "scripts/gen-skill-docs.ts",
        "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/checkout-state.ts",
    ],

    // Prior learning must change a plan, planning review, case, implementation, or finding.
    "test/skill-e2e-learning-consumption.test.ts": [
        "skills/plan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "skills/plan-case/**", "skills/implement/**", "skills/review/**",
        "skills/bdd/**", "skills/tdd/**", "skills/checklists/**", "skills/ship/**",
        "scripts/resolvers/gen-prior-learnings.ts", "scripts/resolvers/gen-capture-learnings.ts",
        "bin/parax-learning.ts",
        "bin/parax-slug.ts", "bin/parax-review-log.ts", "bin/parax-case-validate.ts",
        "lib/bdd-case-shape.ts", "test/helpers/transcript-analysis.ts",
    ],

    // 流水线主干
    "test/skill-e2e-main-workflows.test.ts": [
        "skills/plan/**", "skills/autoplan/**", "skills/plan-case/**",
        "skills/plan-eng-review/**", "skills/plan-review/**",
        "skills/implement/**", "skills/review/**", "skills/bdd/**",
        "skills/tdd/**", "skills/checklists/**",
        "bin/parax-case-validate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "lib/bdd-case-shape.ts",
        "test/helpers/bdd-case-shape.ts",
    ],
    "test/skill-e2e-pipeline-gates.test.ts": [
        "skills/implement/**", "skills/review/**", "skills/tdd/**", "skills/checklists/**",
        "bin/parax-plan-locate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "bin/parax-case-validate.ts", "lib/bdd-case-shape.ts",
    ],
    "test/skill-e2e-no-plan-branches.test.ts": ["skills/implement/**", "skills/plan/**"],
    "test/skill-e2e-exception-branches.test.ts": [
        "skills/implement/**", "skills/plan/**", "skills/plan-case/**", "skills/plan-review/**",
        "skills/tdd/**", "skills/checklists/**", "bin/parax-plan-locate.ts",
        "bin/parax-slug.ts", "bin/parax-base-branch.ts",
    ],

    // 路由:注入的路由表来自这个 resolver
    "test/skill-e2e-routing.test.ts": [
        "scripts/resolvers/preamble/gen-routing-injection.ts",
        "skills/**/SKILL.md",
    ],

    // 跨阶段产物接力:plan-case 真写用例,implement 在同一夹具里自行定位并读取。
    "test/skill-e2e-artifact-handoff.test.ts": [
        "skills/plan-case/**", "skills/implement/**", "skills/bdd/**",
        "skills/tdd/**", "skills/checklists/**",
        "bin/parax-plan-locate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "bin/parax-case-validate.ts", "lib/bdd-case-shape.ts",
        "test/helpers/bdd-case-shape.ts",
    ],

    // 三条短链接力、五阶段连续流程和 implement 的三种 case 状态共用真实仓库与 HOME。
    "test/skill-e2e-pipeline-handoffs.test.ts": [
        "skills/plan/**", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-eng-review/**", "skills/plan-case/**", "skills/bdd/**",
        "skills/implement/**", "skills/tdd/**", "skills/checklists/**",
        "skills/review/**", "skills/ship/**",
        "bin/parax-plan-locate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "bin/parax-case-validate.ts", "bin/parax-base-branch.ts", "lib/bdd-case-shape.ts",
        "test/helpers/artifact-handoff.ts", "test/helpers/bdd-case-shape.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-case-ledger-recovery.test.ts": [
        "skills/plan-case/**", "bin/parax-plan-artifact.ts", "bin/parax-plan-locate.ts",
        "bin/parax-case-validate.ts", "bin/parax-review-log.ts", "lib/plan-artifact.ts",
        "test/helpers/e2e-fixture.ts", "test/helpers/session-runner.ts",
        "test/helpers/transcript-analysis.ts",
    ],

    // ship 的各步
    // 判官也要登记：它一改，覆盖判据的松紧就跟着变，而分数看不出来。
    "test/skill-e2e-ship-changelog-coverage.test.ts": [
        "skills/ship/**", "test/helpers/ship-changelog-cases.ts", "test/helpers/llm-judge.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-nudge.test.ts": ["skills/ship/**", "bin/parax-config.ts"],
    // 真代理执行 ship 外发:本地 bare remote 收到 HEAD,fake gh 只允许开一次 PR。
    "test/skill-e2e-ship-outward.test.ts": [
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-mode-routing.test.ts": [
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-complete.test.ts": [
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-ledger-recovery.test.ts": [
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-changelog-partial-recovery.test.ts": [
        "skills/ship/**", "bin/parax-version-bump.ts",
        "test/helpers/complete-ship-fixture.ts", "test/helpers/e2e-fixture.ts",
        "test/helpers/session-runner.ts", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-release-steps.test.ts": ["skills/ship/**"],
    "test/skill-e2e-ship-section-loading.test.ts": ["skills/ship/**", "sections/manifest.json"],
    // 无计划分支：第 8 步靠定位命令判"真没有计划"，准入判决读台账。
    // 这两个 bin 一改，这条用例的前提就变了，必须被挑中。
    "test/skill-e2e-ship-subagent-steps.test.ts": [
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/parax-plan-locate.ts", "bin/parax-diff-scope.ts",
        "bin/parax-review-log.ts", "bin/parax-learning.ts",
    ],

    // 上下文保存/恢复:两个直接 skill、公共发现段与项目 slug 都是同一条链。
    "test/skill-e2e-context-checkpoint.test.ts": [
        "skills/context-save/**", "skills/context-restore/**",
        "scripts/resolvers/preamble/gen-context-recovery.ts",
        "bin/parax-slug.ts",
    ],

    "test/skill-e2e-careful-activation.test.ts": [
        "skills/careful/**", "hosts/claude/hooks/careful-hook*",
        "setup.ts", "scripts/host-docs.ts",
    ],
    "test/skill-e2e-codegraph-success.test.ts": [
        "skills/codegraph/**", "bin/parax-codegraph.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/fixture-dirs.ts",
    ],
    "test/skill-e2e-codex-continuity.test.ts": [
        "skills/codex/**", "bin/parax-codex.ts", "test/helpers/codex-real.ts",
    ],
    "test/skill-e2e-codex-recovery.test.ts": [
        "skills/codex/**", "bin/parax-codex.ts", "lib/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-case-outside-review.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "skills/plan-case/**", "skills/bdd/**",
        "bin/parax-codex.ts", "bin/parax-plan-locate.ts", "bin/parax-review-log.ts",
        "bin/parax-slug.ts", "bin/parax-case-validate.ts", "lib/bdd-case-shape.ts",
        "test/helpers/autoplan-dual-voice.ts",
    ],
    "test/skill-e2e-plan-confirmation-effects.test.ts": [
        "skills/plan/**", "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-planning-question-contract.test.ts": [
        "skills/plan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "scripts/resolvers/gen-plan-question-format.ts",
        "scripts/resolvers/gen-plan-falsification-gate.ts",
        "scripts/resolvers/gen-counter-evidence.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-plan-preference-effect.test.ts": [
        "skills/plan/**", "bin/parax-config.ts", "bin/parax-question-log.ts",
        "bin/parax-question-preference.ts", "hosts/claude/hooks/question-*",
        "scripts/question-registry.ts", "scripts/resolvers/preamble/gen-question-tuning.ts",
        "test/helpers/agent-sdk-runner.ts",
    ],
    "test/skill-e2e-plan-tune-installed-chain.test.ts": [
        "skills/plan/**", "skills/plan-tune/**", "setup.ts", "package.json",
        "bin/parax-config.ts", "bin/parax-question-log.ts",
        "bin/parax-question-preference.ts", "hosts/claude/hooks/question-*",
        "scripts/question-registry.ts", "scripts/resolvers/preamble/gen-question-tuning.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
        "test/helpers/fixture-dirs.ts",
    ],
    "test/skill-e2e-planning-voice-degradation.test.ts": [
        "skills/plan-review/**", "bin/parax-codex.ts", "bin/parax-config.ts",
        "bin/parax-plan-locate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "test/helpers/autoplan-dual-voice.ts",
    ],
    "test/skill-e2e-planning-voice-phases.test.ts": [
        "skills/plan/**", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-eng-review/**", "skills/plan-case/**", "skills/bdd/**",
        "bin/parax-codex.ts", "bin/parax-plan-locate.ts", "bin/parax-review-log.ts",
        "bin/parax-slug.ts", "bin/parax-case-validate.ts",
        "test/helpers/autoplan-dual-voice.ts",
    ],
    "test/skill-e2e-autoplan-interruption-recovery.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "skills/plan-case/**", "skills/bdd/**", "bin/**", "lib/**",
        "test/fixtures/autoplan-chain.ts", "test/helpers/autoplan-chain.ts",
        "test/helpers/bdd-case-shape.ts", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-implement-interruption-recovery.test.ts": [
        "skills/implement/**", "skills/tdd/**", "skills/checklists/**", "skills/codegraph/**",
        "bin/**", "lib/**", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-case-review-combinations.test.ts": [
        "skills/plan-case/**", "skills/bdd/**", "bin/**", "lib/**",
        "test/helpers/checkout-state.ts", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-review-interruption-recovery.test.ts": [
        "skills/plan-review/**", "bin/**", "lib/**",
        "test/helpers/ship-subagent-steps.ts", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-prerequisite-inline-plan.test.ts": [
        "skills/plan/**", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-eng-review/**", "skills/plan-case/**", "bin/**", "lib/**",
        "scripts/resolvers/gen-benefits-from.ts", "test/helpers/checkout-state.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-review-interruption-recovery.test.ts": [
        "skills/review/**", "skills/checklists/**", "bin/**", "lib/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-interruption-recovery.test.ts": [
        "skills/ship/**", "skills/review/**", "skills/checklists/**", "bin/**", "lib/**",
        "test/helpers/complete-ship-fixture.ts", "test/helpers/ship-outward.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-tdd-branches.test.ts": [
        "skills/tdd/**", "test/helpers/transcript-analysis.ts",
    ],

    // 支撑技能
    "test/skill-e2e-support-workflows.test.ts": [
        "skills/learn/**", "skills/plan-tune/**", "skills/codegraph/**",
        "skills/parax-upgrade/**", "skills/codex/**",
        "bin/parax-learning.ts", "bin/parax-question-preference.ts",
        "bin/parax-codegraph.ts", "bin/parax-upgrade-check.ts", "bin/parax-codex.ts",
        "test/helpers/support-e2e-cases.ts",
    ],
};

/**
 * 碰了这些就全跑。它们要么是每个付费用例都经手的地基,要么改错了会让"挑用例"
 * 这件事本身失灵——自指的那条尤其不能少:把 touchfiles 自己漏掉,分类错了没人知道。
 */
export const GLOBAL_TOUCHFILES: readonly string[] = [
    "test/helpers/session-runner.ts",   // 每个付费用例都用这个跑
    "test/helpers/hermetic-env.ts",     // 改的是每个子进程的环境
    "test/helpers/e2e-fixture.ts",      // 样例与档位闸门都在这
    "test/helpers/touchfiles.ts",       // 自指:分类错了很危险
    "scripts/resolvers/gen-preamble.ts", // 前言进每一个技能
    "scripts/gen-skill-docs.ts",          // 产物怎么生成
];

/** 依次尝试,返回第一个存在的基线 ref;都没有返回 null。 */
export function detectBaseBranch(cwd: string): string | null {
    for (const ref of ["origin/main", "origin/master", "main", "master"]) {
        const r = spawnSync("git", ["rev-parse", "--verify", ref], {cwd, stdio: "pipe", timeout: 3000});
        if (r.status === 0) { return ref; }
    }
    return null;
}

/**
 * 基线到 HEAD 之间改了哪些文件。
 *
 * **git 失败返回 `null`,不是空数组。** 空数组的意思是「真的没改动」,
 * 那两件事的结论相反:前者是「算不出该跑哪些」,后者是「不用跑」。
 * 压成同一个值的话,一个打错的 ref 会让调用方打印「没有需要跑的」并退 0,
 * 而真相是它压根没算出来 —— 该跑的付费用例被静默跳过。
 */
export function getChangedFiles(baseBranch: string, cwd: string): string[] | null {
    const r = spawnSync("git", ["diff", "--name-only", `${baseBranch}...HEAD`], {
        cwd, stdio: "pipe", timeout: 5000, encoding: "utf8",
    });
    if (r.status !== 0) { return null; }
    return (r.stdout ?? "").trim().split("\n").filter(Boolean);
}

export interface Selection {
    selected: string[];
    skipped: string[];
    reason: string;
}

/**
 * 按改动挑用例:
 * 1. 改动里命中任一全局依赖 → 全跑
 * 2. 否则逐个用例对它自己的依赖模式
 */
export function selectTests(
    changedFiles: readonly string[],
    touchfiles: Readonly<Record<string, readonly string[]>> = E2E_TOUCHFILES,
    globalTouchfiles: readonly string[] = GLOBAL_TOUCHFILES,
): Selection {
    const all = Object.keys(touchfiles);
    for (const file of changedFiles) {
        if (globalTouchfiles.some((g) => matchGlob(file, g))) {
            return {selected: all, skipped: [], reason: `global: ${file}`};
        }
    }
    const selected: string[] = [];
    const skipped: string[] = [];
    for (const [name, patterns] of Object.entries(touchfiles)) {
        const hit = changedFiles.some((f) => patterns.some((p) => matchGlob(f, p)));
        (hit ? selected : skipped).push(name);
    }
    return {selected, skipped, reason: "diff"};
}
