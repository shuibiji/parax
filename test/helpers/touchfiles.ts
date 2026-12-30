/**
 * @fileoverview 按改动文件选择需要运行的付费测试
 */
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {dirname, join, relative} from "node:path";
import {SKILL_PREAMBLE_TIERS} from "../../scripts/gen-skill-docs.ts";

/**
 * 判断路径是否匹配简化 glob
 * @param file 文件路径
 * @param pattern glob 模式
 * @returns 是否匹配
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
 * 记录每个付费测试文件依赖的源文件模式
 */
const suiteDependencies: Record<string, string[]> = {
    "test/skill-e2e-case-review.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/case-review/**", "skills/bdd/**",
        "bin/parax-case-validate.ts", "bin/parax-plan.ts", "skills/plan-case-review/SKILL.md",
        "bin/parax-review-log.ts", "bin/parax-decision.ts", "bin/parax-phase-tasks.ts", "bin/parax-learning.ts",
    ],
    "test/skill-e2e-design-continuation.test.ts": [
        "scripts/resolvers/gen-design-system-policy.ts", "skills/plan-design-review/SKILL.md",
        "skills/plan-design-review/SKILL.md.tmpl", "lib/design/design-taste.ts", "skills/design-consultation/**",
        "bin/parax-design.ts", "bin/parax-plan.ts",
    ],
    "test/skill-e2e-dynamic-gen-ask-user-format.test.ts": [],
    "test/skill-e2e-dynamic-generators.test.ts": [],
    "test/skill-e2e-config.test.ts": [
        "skills/config/**", "bin/parax-config.ts", "bin/parax-branch-guard.ts",
    ],
    "test/skill-e2e-upgrade.test.ts": [
        "skills/upgrade/**", "bin/parax-upgrade.ts", "bin/parax-upgrade-check.ts", "lib/platform/host-install.ts",
        "bin/parax-config.ts", "lib/file-write.ts", "lib/services/version.ts", "hosts/index.ts", "hosts/claude.ts",
        "hosts/codex.ts", "scripts/host-config.ts", "scripts/models.ts", "lib/browser/browser-state.ts",
        "hosts/agy.ts", "lib/agents/claude.ts",
    ],
    // AUQ 格式契约依赖提问格式生成器
    "test/skill-e2e-auq-format.test.ts": [
        "scripts/resolvers/gen-plan-selection-policy.ts", "skills/plan-eng-review/**", "skills/plan-case-review/**",
        "skills/autoplan/**", "skills/implement/**", "skills/ship/**", "bin/parax-plan.ts",
        "bin/parax-branch-guard.ts", "bin/parax-config.ts", "skills/plan/**", "skills/plan-review/**",
        "skills/review/**", "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "scripts/resolvers/gen-plan-question-format.ts",
    ],
    "test/skill-e2e-auq-fallback.test.ts": [
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-config.ts",
        "skills/implement/**", "skills/plan/**", "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
    ],

    // AUQ 工具调用依赖代理运行器、SDK 和提问记录
    "test/skill-e2e-auq-invocation.test.ts": [
        "hosts/index.ts", "hosts/claude.ts", "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "skills/case-review/**", "skills/context-restore/**", "skills/context-save/**", "skills/learn/**",
        "skills/autoplan/**", "skills/codex/**", "skills/implement/**", "skills/plan-case-review/**",
        "skills/plan-eng-review/**", "skills/plan-review/**", "skills/qa/**", "skills/qa-only/**",
        "skills/review/**", "skills/ship/**", "skills/plan-design-review/**",
        "scripts/resolvers/preamble/gen-routing-injection.ts", "lib/platform/skill-routing-files.ts",
        "bin/parax-skill-routing.ts", "bin/parax-config.ts", "skills/plan/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts", "hosts/agy.ts", "hosts/codex.ts",
        "scripts/host-config.ts", "scripts/models.ts", "lib/platform/upgrade-check.ts",
        "scripts/resolvers/gen-plan-question-format.ts",
    ],

    "test/skill-e2e-plan-design-review.test.ts": [
        "bin/parax-todos.ts", "scripts/resolvers/gen-design-system-policy.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts", "bin/parax-config.ts", "bin/parax-agent.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "skills/plan-design-review/**",
        "scripts/resolvers/gen-design-runtime.ts", "scripts/resolvers/gen-tasks-section.ts",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-plan.ts", "bin/parax-design.ts",
        "bin/parax-phase-tasks.ts", "bin/parax-review-log.ts", "hosts/codex.ts", "hosts/index.ts",
        "scripts/host-config.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts", "scripts/models.ts",
        "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/gpt.md", "docs/TODOS-format.md",
        "bin/parax-slug.ts", "bin/parax-learning.ts", "scripts/resolvers/gen-capture-learnings.ts",
        "scripts/resolvers/gen-parax-review-log.ts", "scripts/resolvers/gen-review-dashboard.ts",
        "scripts/resolvers/gen-plan-file-review-report.ts",
    ],
    "test/skill-e2e-todos.test.ts": [
        "scripts/resolvers/gen-test-failure-triage.ts", "scripts/resolvers/gen-review-completion-audit.ts",
        "bin/parax-plan.ts", "bin/parax-phase-tasks.ts", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-design-review/**", "skills/review/**", "skills/ship/**", "skills/implement/**",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-todos.ts", "docs/TODOS-format.md",
    ],

    "test/skill-e2e-design-review-lite.test.ts": [
        "bin/parax-agent.ts", "scripts/resolvers/gen-planning-voice-protocol.ts", "bin/parax-evidence.ts",
        "skills/ship/**", "scripts/resolvers/gen-design-review-lite.ts", "bin/parax-design.ts",
        "bin/parax-review-log.ts", "lib/design/design-audit.ts",
    ],
    "test/skill-e2e-design-artifact-consumers.test.ts": [
        "skills/implement/**", "bin/parax-design.ts", "bin/parax-pretext-install.ts", "bin/parax-plan.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/gen-plan-selection-policy.ts",
    ],
    "test/skill-e2e-design-auq.test.ts": [
        "skills/design-consultation/**", "skills/design-shotgun/**", "skills/design-html/**",
        "skills/design-review/**", "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "scripts/resolvers/gen-design-html-policy.ts", "scripts/resolvers/gen-design-review-policy.ts",
    ],
    "test/skill-e2e-design-consultation.test.ts": [
        "bin/parax-learning.ts", "bin/parax-browser.ts", "scripts/resolvers/preamble/gen-plan-mode.ts",
        "bin/parax-config.ts", "bin/parax-agent.ts", "bin/parax-review-log.ts",
        "test/helpers/generated-host-products.ts", "hosts/codex.ts", "hosts/index.ts", "scripts/host-config.ts",
        "scripts/host-docs.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts", "scripts/models.ts",
        "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/gpt.md",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "skills/design-consultation/**",
        "scripts/resolvers/gen-design-runtime.ts", "scripts/resolvers/gen-design-system-policy.ts",
        "bin/parax-design.ts", "bin/parax-plan.ts", "lib/design/design-taste.ts", "bin/parax-slug.ts",
        "lib/design/design-board.ts", "lib/design/design-daemon*.ts", "lib/browser/browser-*.ts", "package.json",
    ],
    "test/skill-e2e-design-shotgun.test.ts": [
        "skills/design-shotgun/**", "scripts/resolvers/gen-design-runtime.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts", "lib/agents/codex.ts",
        "bin/parax-plan.ts", "lib/design/design-board.ts", "lib/design/design-daemon*.ts",
        "lib/design/design-taste.ts", "bin/parax-slug.ts", "bin/parax-learning.ts", "bin/parax-browser.ts",
        "lib/browser/browser-manager.ts", "lib/browser/browser-daemon-client.ts",
        "scripts/resolvers/gen-prior-learnings.ts",
        "scripts/resolvers/gen-capture-learnings.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
    ],
    "test/skill-e2e-design-html.test.ts": [
        "bin/parax-browser.ts", "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-plan.ts", "bin/parax-slug.ts", "bin/parax-design-html.ts",
        "lib/design/design-pretext.ts", "assets/pretext/**", "lib/browser/browser-manager.ts",
        "lib/browser/browser-daemon-client.ts", "bin/parax-plan-direction.ts",
    ],
    "test/skill-e2e-design-html-sources.test.ts": [
        "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts", "bin/parax-design.ts",
        "bin/parax-plan.ts", "bin/parax-slug.ts", "bin/parax-browser.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-html-framework.test.ts": [
        "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts", "bin/parax-design.ts",
        "bin/parax-browser.ts", "lib/design/design-finalized.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-system-export.test.ts": [
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts",
        "lib/browser/browser-*.ts", "skills/design-html/SKILL.md", "skills/design-html/SKILL.md.tmpl",
        "skills/design-review/SKILL.md", "skills/design-review/SKILL.md.tmpl",
    ],
    "test/skill-e2e-design-html-preview.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts", "skills/design-html/**",
        "scripts/resolvers/gen-design-html-policy.ts", "bin/parax-design.ts", "bin/parax-design-html.ts",
        "bin/parax-browser.ts", "lib/design/design-pretext.ts", "lib/browser/browser-*.ts", "assets/pretext/**",
        "lib/design/design-finalized.ts",
    ],
    "test/skill-e2e-design-html-finalized.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts", "skills/design-html/**",
        "scripts/resolvers/gen-design-html-policy.ts", "bin/parax-design.ts", "bin/parax-design-html.ts",
        "lib/design/design-pretext.ts", "assets/pretext/**", "bin/parax-browser.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review.test.ts": [
        "bin/parax-browser.ts", "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-plan.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review-intake.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts", "skills/design-review/**",
        "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts",
        "lib/design/design-audit.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review-observation.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts", "skills/design-review/**",
        "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts",
        "lib/browser/browser-*.ts", "bin/parax-plan.ts", "bin/parax-slug.ts",
    ],
    "test/skill-e2e-design-review-audit.test.ts": [
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts",
        "bin/parax-browser.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review-baseline.test.ts": [
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts",
        "bin/parax-browser.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review-source.test.ts": [
        "bin/parax-config.ts", "bin/parax-agent.ts", "scripts/resolvers/gen-design-review-lite.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "skills/design-review/**",
        "scripts/resolvers/gen-design-runtime.ts", "bin/parax-review-log.ts",
    ],
    "test/skill-e2e-design-review-fix.test.ts": [
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts",
        "bin/parax-browser.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review-outcomes.test.ts": [
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts",
        "bin/parax-browser.ts", "lib/browser/browser-*.ts",
    ],
    "test/skill-e2e-design-review-handoff.test.ts": [
        "bin/parax-todos.ts", "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "lib/browser/browser-*.ts", "docs/TODOS-format.md",
    ],

    "test/skill-e2e-qa.test.ts": [
        "bin/parax-config.ts", "bin/parax-plan.ts", "bin/parax-test-plan.ts", "skills/qa/**", "skills/qa-only/**",
        "scripts/resolvers/gen-qa-methodology.ts", "scripts/resolvers/gen-todos-policy.ts", "bin/parax-qa-run.ts",
        "bin/parax-review-log.ts", "lib/services/qa-execution.ts", "bin/parax-todos.ts",
        "bin/parax-case-validate.ts",
    ],

    // Autoplan 无界面链覆盖固定阶段和适用评审
    "test/skill-e2e-autoplan-chain.test.ts": [
        "bin/parax-design.ts", "bin/parax-test-plan.ts", "skills/plan-design-review/SKILL.md",
        "skills/plan-design-review/SKILL.md.tmpl", "skills/plan-case-review/**", "skills/bdd/**",
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "scripts/resolvers/gen-tasks-section.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-phase-tasks.ts", "bin/parax-plan.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "bin/parax-plan-restore.ts", "bin/parax-base-branch.ts", "bin/parax-config.ts",
    ],

    // Autoplan 双声只覆盖计划评审的双通道接线
    "test/skill-e2e-autoplan-dual-voice.test.ts": [
        "skills/autoplan/**", "skills/plan-review/**", "scripts/resolvers/gen-autoplan-voice-rules.ts",
        "bin/parax-config.ts", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-slug.ts", "bin/parax-plan-restore.ts", "bin/parax-base-branch.ts", "bin/parax-review-log.ts",
        "skills/plan-design-review/SKILL.md", "skills/plan-case-review/SKILL.md", "skills/plan-eng-review/SKILL.md",
        "skills/bdd/SKILL.md",
    ],

    // 代码评审双声覆盖正式计划和独立需求
    "test/skill-e2e-review-dual-voice.test.ts": [
        "scripts/resolvers/gen-planning-voice-protocol.ts", "scripts/resolvers/gen-base-branch-detect.ts",
        "lib/services/case.ts", "skills/review/**", "scripts/resolvers/gen-review-adversarial-step.ts",
        "bin/parax-base-branch.ts", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-slug.ts", "bin/parax-config.ts", "bin/parax-agent.ts", "bin/parax-branch-guard.ts",
        "bin/parax-review-log.ts",
    ],

    // 评审须指出夹具中的明确缺陷
    "test/skill-e2e-review-finding-floor.test.ts": [
        "bin/parax-config.ts", "bin/parax-plan.ts", "bin/parax-review-log.ts", "skills/plan-review/**",
        "skills/plan-eng-review/**", "bin/parax-base-branch.ts", "bin/parax-plan-direction.ts",
        "bin/parax-learning.ts", "bin/parax-spec-review.ts", "bin/parax-phase-tasks.ts", "bin/parax-test-plan.ts",
        "bin/parax-decision.ts", "bin/parax-todos.ts", "lib/services/case.ts", "lib/safety/sensitive-scan.ts",
        "scripts/resolvers/gen-parax-review-log.ts", "scripts/resolvers/gen-review-dashboard.ts",
        "scripts/resolvers/gen-plan-file-review-report.ts", "scripts/resolvers/gen-exit-plan-mode-gate.ts",
        "scripts/resolvers/gen-tasks-section.ts", "scripts/resolvers/gen-outside-voice.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts",
    ],

    // 编写题读取八份清单，评审题核对材料交接、发现合并和记账
    "test/skill-e2e-checklist-consumption.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "scripts/resolvers/gen-review-parallel-checklists.ts",
        "bin/parax-checklist-stats.ts", "bin/parax-learning.ts", "skills/implement/**", "skills/review/**",
        "skills/tdd/**", "skills/checklists/**", "bin/parax-base-branch.ts", "bin/parax-config.ts",
        "bin/parax-diff-scope.ts", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-review-log.ts", "bin/parax-slug.ts", "bin/parax-branch-guard.ts",
        "scripts/resolvers/gen-base-branch-detect.ts", "bin/parax-todos.ts",
    ],

    // 分段对照依赖内联夹具和生成器
    "test/skill-e2e-carve-ab.test.ts": [
        "bin/parax-config.ts", "bin/parax-plan.ts", "bin/parax-review-log.ts", "skills/plan-review/**",
        "scripts/resolvers/index.ts", "hosts/claude.ts", "hosts/index.ts", "bin/parax-phase-tasks.ts",
        "bin/parax-plan-direction.ts", "bin/parax-base-branch.ts", "bin/parax-learning.ts",
        "bin/parax-decision.ts", "bin/parax-todos.ts", "lib/safety/sensitive-scan.ts",
        // 内联组先渲染完整模板，再跳过前言执行评审
        "scripts/resolvers/preamble/gen-*.ts", "model-overlays/claude.md",
        "scripts/resolvers/gen-base-branch-detect.ts", "scripts/resolvers/gen-prior-decisions.ts",
        "scripts/resolvers/gen-capture-decisions.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "scripts/resolvers/gen-todos-policy.ts", "scripts/resolvers/gen-prior-learnings.ts",
        "scripts/resolvers/gen-plan-review-requirement-clarification.ts", "scripts/resolvers/gen-counter-evidence.ts",
        "scripts/resolvers/gen-confidence-calibration.ts", "scripts/resolvers/gen-plan-direction.ts",
        "scripts/resolvers/gen-exit-plan-mode-gate.ts", "scripts/resolvers/gen-anti-shortcut.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "scripts/resolvers/gen-tasks-section.ts",
        "scripts/resolvers/gen-outside-voice.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "scripts/resolvers/gen-parax-review-log.ts", "scripts/resolvers/gen-review-dashboard.ts",
        "scripts/resolvers/gen-plan-file-review-report.ts", "scripts/resolvers/gen-capture-learnings.ts",
    ],

    // Codex 适配器、宿主配置和宿主产物生成链
    "test/skill-e2e-codex-real.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "scripts/resolvers/gen-base-branch-detect.ts",
        "bin/parax-base-branch.ts", "scripts/resolvers/preamble/gen-plan-mode.ts",
        "scripts/resolvers/preamble/gen-routing-injection.ts", "skills/codex/**", "skills/learn/**",
        "skills/careful/**", "skills/config/**", "bin/parax-config.ts", "bin/parax-branch-guard.ts",
        "bin/parax-slug.ts", "setup.ts", "bin/parax-codex-safety.ts", "hooks/codex/safety-hook*",
        "lib/safety/careful.ts", "lib/safety/freeze.ts", "lib/platform/codex-hooks.ts", "bin/parax-learning.ts",
        "bin/parax-agent.ts", "hosts/codex.ts", "hosts/index.ts",
        "scripts/host-config.ts", "scripts/host-docs.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts",
        "scripts/models.ts", "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/*.md",
        "bin/parax-review-log.ts", "hooks/codex/recovery-hook*", "lib/recovery/codex-recovery.ts",
        "lib/recovery/recovery.ts", "scripts/resolvers/gen-sections.ts",
    ],

    // Codex 计划宿主覆盖生成协议、真实执行和评审记录
    "test/skill-e2e-codex-planning-host.test.ts": [
        "scripts/resolvers/gen-plan-sections.ts", "scripts/resolvers/preamble/gen-plan-mode.ts", "skills/plan/**",
        "skills/plan-review/**", "scripts/resolvers/gen-planning-voice-protocol.ts", "hosts/codex.ts",
        "hosts/index.ts", "scripts/host-config.ts", "scripts/host-docs.ts", "scripts/gen-llms-txt.ts",
        "scripts/resolvers/index.ts", "scripts/models.ts", "scripts/resolvers/preamble/gen-model-overlay.ts",
        "model-overlays/gpt.md", "bin/parax-plan.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts",
        "scripts/resolvers/gen-sections.ts",
    ],

    // 既有学习必须改变一个下游交付阶段
    "test/skill-e2e-learning-consumption.test.ts": [
        "scripts/resolvers/gen-plan-sections.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "skills/plan/**", "skills/plan-review/**", "skills/plan-eng-review/**", "skills/plan-case-review/**",
        "skills/implement/**", "skills/review/**", "skills/bdd/**", "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/gen-prior-learnings.ts", "bin/parax-config.ts", "bin/parax-slug.ts",
        "bin/parax-review-log.ts", "bin/parax-case-validate.ts", "bin/parax-plan.ts", "bin/parax-base-branch.ts",
        "bin/parax-branch-guard.ts", "bin/parax-todos.ts", "bin/parax-test-plan.ts", "bin/parax-phase-tasks.ts",
        "bin/parax-decision.ts", "bin/parax-diff-scope.ts", "bin/parax-plan-direction.ts",
    ],

    // 流水线主干
    "test/skill-e2e-main-workflows.test.ts": [
        "bin/parax-test-plan.ts", "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/autoplan/**",
        "skills/plan-case-review/**", "skills/plan-eng-review/**", "skills/plan-review/**", "skills/implement/**",
        "skills/review/**", "skills/bdd/**", "skills/tdd/**", "skills/checklists/**", "bin/parax-case-validate.ts",
        "bin/parax-review-log.ts", "bin/parax-slug.ts", "bin/parax-plan.ts", "skills/plan-design-review/**",
        "bin/parax-branch-guard.ts", "bin/parax-base-branch.ts", "bin/parax-config.ts", "bin/parax-phase-tasks.ts",
        "bin/parax-plan-restore.ts", "bin/parax-plan-direction.ts",
    ],
    "test/skill-e2e-pipeline-gates.test.ts": [
        "scripts/resolvers/gen-review-scope-drift.ts", "skills/implement/**", "skills/review/**", "skills/tdd/**",
        "skills/checklists/**", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-review-log.ts", "bin/parax-slug.ts", "bin/parax-case-validate.ts", "bin/parax-branch-guard.ts",
        "bin/parax-base-branch.ts", "bin/parax-config.ts",
    ],
    "test/skill-e2e-no-plan-branches.test.ts": [
        "lib/config/settings.ts", "lib/config/store.ts", "skills/checklists/**", "skills/tdd/**",
        "bin/parax-plan.ts", "scripts/resolvers/gen-plan-selection-policy.ts", "skills/implement/**",
    ],
    "test/skill-e2e-exception-branches.test.ts": [
        "bin/parax-branch-guard.ts", "bin/parax-config.ts", "skills/plan-design-review/**",
        "skills/plan-eng-review/**", "skills/autoplan/**", "skills/review/**", "skills/bdd/**",
        "scripts/resolvers/gen-benefits-from.ts", "skills/implement/**", "skills/plan-case-review/**",
        "skills/plan-review/**", "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-slug.ts",
        "bin/parax-base-branch.ts",
    ],

    // 路由表由前言生成器注入
    "test/skill-e2e-routing.test.ts": [
        "lib/platform/skill-routing-rules.ts", "scripts/resolvers/preamble/gen-routing-injection.ts",
        "skills/**/SKILL.md", "skills/*/SKILL.md.tmpl",
    ],

    // 用例评审写入的用例由实施阶段在同一夹具中定位和读取
    "test/skill-e2e-artifact-handoff.test.ts": [
        "skills/plan-case-review/**", "skills/implement/**", "skills/bdd/**", "skills/tdd/**",
        "skills/checklists/**", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-review-log.ts", "bin/parax-slug.ts", "bin/parax-case-validate.ts", "bin/parax-branch-guard.ts",
        "bin/parax-base-branch.ts", "bin/parax-config.ts", "bin/parax-phase-tasks.ts",
    ],

    // 短链接力、独立接力、损坏的用例和计划及六代理长链共用隔离仓库
    "test/skill-e2e-pipeline-handoffs.test.ts": [
        "bin/parax-config.ts", "bin/parax-test-plan.ts", "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-plan-sections.ts", "scripts/resolvers/preamble/gen-plan-mode.ts", "skills/plan/**",
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**", "skills/plan-case-review/**",
        "skills/bdd/**", "skills/implement/**", "skills/tdd/**", "skills/checklists/**", "skills/review/**",
        "skills/ship/**", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-review-log.ts", "bin/parax-slug.ts", "bin/parax-case-validate.ts", "bin/parax-base-branch.ts",
        "skills/plan-design-review/**", "bin/parax-branch-guard.ts", "bin/parax-plan-restore.ts",
        "bin/parax-phase-tasks.ts", "bin/parax-learning.ts", "bin/parax-todos.ts", "bin/parax-decision.ts",
        "lib/services/version.ts", "lib/safety/sensitive-scan.ts", "scripts/resolvers/gen-base-branch-detect.ts",
        "scripts/resolvers/gen-autoplan-voice-rules.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "scripts/resolvers/gen-tasks-section.ts", "scripts/resolvers/gen-parax-review-log.ts",
        "scripts/resolvers/gen-review-dashboard.ts", "scripts/resolvers/gen-plan-file-review-report.ts",
        "scripts/resolvers/gen-review-parallel-checklists.ts",
    ],
    "test/skill-e2e-plan-case-ledger-recovery.test.ts": [
        "bin/parax-phase-tasks.ts", "lib/config/store.ts", "skills/plan-case-review/**", "bin/parax-plan.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-case-validate.ts", "bin/parax-review-log.ts",
        "skills/bdd/SKILL.md", "scripts/resolvers/gen-parax-review-log.ts",
    ],

    // Ship 变更日志覆盖同时依赖质量判定
    "test/skill-e2e-ship-changelog-coverage.test.ts": [
        "skills/ship/**",
    ],
    "test/skill-e2e-ship-mode-routing.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts", "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**",
    ],
    "test/skill-e2e-ship-complete.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "scripts/resolvers/gen-review-completion-audit.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts", "skills/ship/**", "skills/review/**",
        "skills/checklists/**", "bin/**", "lib/**",
    ],
    "test/skill-e2e-ship-ledger-recovery.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/ship/**", "skills/review/**",
        "skills/checklists/**", "bin/**", "lib/**", "scripts/resolvers/gen-plan-selection-policy.ts",
        "scripts/resolvers/gen-review-completion-audit.ts",
    ],
    "test/skill-e2e-ship-changelog-partial-recovery.test.ts": [
        "skills/ship/**", "bin/parax-version-bump.ts", "lib/services/version.ts", "bin/parax-review-log.ts",
    ],
    "test/skill-e2e-ship-release-steps.test.ts": [
        "bin/parax-config.ts", "bin/parax-version-bump.ts", "bin/parax-next-version.ts", "lib/services/version.ts",
        "skills/ship/**", "bin/parax-evidence.ts", "bin/parax-decision.ts", "bin/parax-todos.ts",
        "scripts/resolvers/gen-todos-policy.ts",
    ],
    "test/skill-e2e-ship-section-loading.test.ts": [
        "scripts/resolvers/gen-ship-subagent-protocol.ts", "scripts/resolvers/gen-sections.ts", "bin/parax-slug.ts",
        "skills/ship/**", "bin/parax-evidence.ts",
    ],
    // 发布子任务分别覆盖冻结计划和独立模式
    "test/skill-e2e-ship-subagent-steps.test.ts": [
        "bin/parax-config.ts", "scripts/resolvers/gen-ship-subagent-protocol.ts",
        "scripts/resolvers/gen-review-completion-audit.ts", "scripts/resolvers/gen-review-adversarial-step.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "skills/ship/**", "skills/review/**",
        "skills/checklists/**", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-diff-scope.ts", "bin/parax-review-log.ts", "bin/parax-learning.ts",
        "scripts/resolvers/gen-review-suppressions.ts", "scripts/resolvers/gen-confidence-calibration.ts",
        "scripts/resolvers/gen-review-parallel-checklists.ts",
    ],

    // 上下文保存与恢复共用项目定位和发现逻辑
    "test/skill-e2e-context-checkpoint.test.ts": [
        "skills/context-save/**", "skills/context-restore/**",
        "skills/plan/SKILL.md", "scripts/resolvers/preamble/gen-context-recovery.ts", "bin/parax-slug.ts",
        "bin/parax-context-checkpoint.ts", "lib/file-write.ts", "lib/services/plan.ts",
    ],

    "test/skill-e2e-careful-activation.test.ts": [
        "skills/careful/**", "hooks/claude/careful-hook*", "lib/safety/careful.ts", "lib/config/settings.ts",
        "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
    ],
    "test/skill-e2e-claude-recovery.test.ts": [
        "bin/parax-recovery.ts", "hooks/claude/recovery-hook*", "hosts/codex.ts", "scripts/host-config.ts",
        "scripts/models.ts", "lib/recovery/codex-recovery.ts", "lib/recovery/agy-recovery.ts",
    ],
    "test/skill-e2e-codex-continuity.test.ts": [
        "skills/codex/**", "bin/parax-agent.ts", "lib/agents/catalog.ts", "lib/orchestrator/runtime-types.ts",
    ],
    "test/skill-e2e-codex-recovery.test.ts": [
        "skills/codex/**", "bin/parax-agent.ts", "bin/parax-slug.ts",
    ],
    "test/skill-e2e-plan-case-outside-review.test.ts": [
        "skills/plan-case-review/**", "skills/bdd/**", "scripts/resolvers/gen-plan-case-adversarial-review.ts",
        "scripts/resolvers/gen-parax-review-log.ts", "bin/parax-config.ts", "bin/parax-agent.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-review-log.ts",
        "bin/parax-slug.ts", "bin/parax-case-validate.ts", "bin/parax-phase-tasks.ts", "bin/parax-learning.ts",
    ],
    "test/skill-e2e-plan-common-mechanisms.test.ts": [
        "scripts/resolvers/gen-prior-learnings.ts", "scripts/resolvers/gen-prior-decisions.ts",
        "bin/parax-decision.ts", "lib/safety/sensitive-scan.ts", "scripts/resolvers/gen-plan-independent-review.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "bin/parax-agent.ts", "skills/plan/**",
        "bin/parax-config.ts", "bin/parax-learning.ts", "scripts/resolvers/gen-todos-policy.ts",
        "bin/parax-plan.ts", "bin/parax-todos.ts",
    ],
    "test/skill-e2e-plan-confirmation-effects.test.ts": [
        "bin/parax-plan.ts", "bin/parax-decision.ts", "scripts/resolvers/gen-plan-question-format.ts",
        "skills/plan/**", "scripts/resolvers/gen-capture-decisions.ts",
    ],
    "test/skill-e2e-planning-question-contract.test.ts": [
        "bin/parax-plan.ts", "skills/plan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "scripts/resolvers/gen-plan-question-format.ts", "scripts/resolvers/gen-counter-evidence.ts",
    ],
    "test/skill-e2e-planning-voice-phases.test.ts": [
        "skills/autoplan/**", "skills/plan-eng-review/**", "scripts/resolvers/gen-outside-voice.ts",
        "scripts/resolvers/gen-autoplan-voice-rules.ts", "bin/parax-config.ts", "bin/parax-agent.ts",
        "bin/parax-plan.ts", "bin/parax-slug.ts",
    ],
    "test/skill-e2e-autoplan-interruption-recovery.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-eng-review/**", "skills/plan-case-review/**", "skills/bdd/**", "bin/**", "lib/**",
        "skills/plan-design-review/SKILL.md", "skills/plan-design-review/SKILL.md.tmpl",
    ],
    "test/skill-e2e-implement-interruption-recovery.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/implement/**", "skills/tdd/**",
        "skills/checklists/**", "bin/**", "lib/**",
    ],
    "test/skill-e2e-plan-case-review-combinations.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "scripts/resolvers/gen-plan-case-adversarial-review.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "skills/plan-case-review/**", "skills/bdd/**", "bin/**",
        "lib/**",
    ],
    "test/skill-e2e-plan-review-interruption-recovery.test.ts": [
        "scripts/resolvers/gen-outside-voice.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "scripts/resolvers/gen-plan-direction.ts", "scripts/resolvers/gen-plan-review-requirement-clarification.ts",
        "skills/plan/**", "scripts/resolvers/gen-plan-sections.ts", "skills/plan-review/**", "bin/**", "lib/**",
        "scripts/resolvers/gen-plan-independent-review.ts", "PARAX.md",
    ],
    "test/skill-e2e-prerequisite-inline-plan.test.ts": [
        "scripts/resolvers/gen-plan-sections.ts", "skills/plan/**", "skills/autoplan/**",
        "skills/plan-eng-review/**", "skills/plan-case-review/**", "scripts/resolvers/gen-benefits-from.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-slug.ts",
        "bin/parax-todos.ts", "bin/parax-decision.ts", "bin/parax-learning.ts", "bin/parax-config.ts",
        "bin/parax-spec-review.ts",
    ],
    "test/skill-e2e-review-interruption-recovery.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/review/**", "skills/checklists/**", "bin/**",
        "lib/**", "scripts/resolvers/gen-review-adversarial-step.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts",
    ],
    "test/skill-e2e-ship-interruption-recovery.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts", "skills/ship/**", "skills/review/**",
        "skills/checklists/**", "bin/**", "lib/**", "scripts/resolvers/gen-plan-selection-policy.ts",
        "scripts/resolvers/gen-review-completion-audit.ts",
    ],
    "test/skill-e2e-bdd.test.ts": [
        "skills/bdd/**",
    ],
    "test/skill-e2e-checklists-entry.test.ts": [
        "skills/checklists/**", "scripts/resolvers/gen-review-parallel-checklists.ts",
    ],
    "test/skill-e2e-tdd-entry.test.ts": [
        "skills/tdd/**",
    ],
    "test/skill-e2e-tdd-branches.test.ts": [
        "skills/tdd/**",
    ],

    "test/skill-e2e-learn.test.ts": [
        "skills/learn/**",
    ],

    // 支撑技能
    "test/skill-e2e-support-workflows.test.ts": [
        "skills/learn/**", "skills/upgrade/**", "skills/codex/**", "bin/parax-upgrade-check.ts",
        "bin/parax-agent.ts", "bin/parax-config.ts", "bin/parax-slug.ts", "lib/services/decision-log.ts",
    ],
};

// 这些配置、产物和测试夹具入口直接读写单库
const dbConsumers = [
    "lib/config/settings.ts", "lib/services/plan.ts", "bin/parax-config.ts", "bin/parax-review-log.ts",
    "bin/parax-design.ts", "bin/parax-evidence.ts", "test/helpers/complete-ship-fixture.ts",
];

/**
 * 记录命中后需要运行全部付费测试的全局依赖
 */
export const GLOBAL_TOUCHFILES: readonly string[] = [
    "test-setup.ts",
    "test/helpers/model-reporting.ts",
    "test/helpers/eval-store.ts",
    "test/helpers/session-runner.ts",
    "test/helpers/hermetic-env.ts",
    "test/helpers/e2e-fixture.ts",
    "test/helpers/touchfiles.ts",
    "scripts/resolvers/gen-preamble.ts",
    "scripts/gen-skill-docs.ts",
];

// 子进程和动态导入的实现文件由入口统一关联
const serviceModules: Record<string, string[]> = {
    "bin/parax-config.ts": [
        "lib/config/store.ts", "lib/config/menu.ts", "lib/agents/catalog.ts", "lib/agents/driver.ts",
        "lib/agents/routes.ts", "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts",
        "lib/safety/branch-guard.ts",
    ],
    "bin/parax-agent.ts": [
        "lib/agents/routes.ts", "lib/agents/driver.ts", "lib/agents/agy.ts", "lib/agents/claude.ts",
        "lib/agents/codex.ts", "lib/file-write.ts", "lib/config/settings.ts",
    ],
    "bin/parax-branch-guard.ts": ["lib/safety/branch-guard.ts"],
    "bin/parax-review-log.ts": ["lib/services/review-log.ts"],
    "bin/parax-plan.ts": ["lib/services/plan.ts"],
    "bin/parax-plan-direction.ts": ["lib/services/plan-direction.ts"],
    "bin/parax-plan-restore.ts": ["lib/services/plan-restore.ts"],
    "bin/parax-phase-tasks.ts": ["lib/services/phase-tasks.ts"],
    "bin/parax-case-validate.ts": ["lib/services/case.ts", "lib/services/case-shape.ts", "lib/services/case-visual-target.ts"],
    "bin/parax-learning.ts": ["lib/services/learning.ts"],
    "bin/parax-decision.ts": ["lib/services/decision-log.ts"],
    "bin/parax-evidence.ts": ["lib/safety/sensitive-scan.ts"],
    "lib/safety/sensitive-scan.ts": ["lib/safety/sensitive-patterns.ts"],
    "bin/parax-todos.ts": ["lib/services/todos.ts"],
    "bin/parax-test-plan.ts": ["lib/services/test-plan.ts"],
    "bin/parax-context-recovery.ts": [
        "lib/services/context-checkpoint.ts", "lib/services/decision-log.ts", "lib/services/learning.ts",
        "lib/services/review-log.ts", "lib/services/plan-direction.ts",
    ],
    "bin/parax-pretext-install.ts": ["lib/design/design-pretext.ts"],
    "bin/parax-upgrade.ts": [
        "lib/platform/process.ts", "lib/platform/skill-routing-files.ts", "lib/platform/skill-routing-rules.ts",
    ],
    "bin/parax-upgrade-check.ts": ["lib/platform/upgrade-check.ts"],
    "lib/agents/codex.ts": ["lib/platform/skill-routing-files.ts", "lib/platform/skill-routing-rules.ts", "lib/image-metadata.ts"],
    "test/helpers/llm-judge.ts": ["test/helpers/agent-sdk-runner.ts"],
};

const ROOT = join(import.meta.dir, "../..");
const scanner = new Bun.Transpiler({loader: "ts"});
// 多个套件共用的夹具和库只扫描一次
const importsByFile = new Map<string, string[]>();

/**
 * 静态读取本地运行时导入，全局依赖和宿主文件沿用各自的登记规则
 * @param file 相对仓库根目录的源码路径
 */
function runtimeImports(file: string): string[] {
    const cached = importsByFile.get(file);
    if (cached) {
        return cached;
    }
    const source = join(ROOT, file);
    const imports = scanner.scanImports(readFileSync(source, "utf8").replace(/^#![^\n]*\n/, ""))
        .filter(({kind, path}) => kind === "import-statement" && path.startsWith(".") && !path.endsWith(".json"))
        .map(({path}) => relative(ROOT, Bun.resolveSync(path, dirname(source))).replaceAll("\\", "/"))
        .filter(path => !GLOBAL_TOUCHFILES.includes(path) && !path.startsWith("hosts/"));
    importsByFile.set(file, imports);
    return imports;
}

// 这些套件跳过前言或直接从业务段开始执行
const withoutPreamble = new Set([
    "qa", "auq-format", "auq-fallback", "todos", "plan-design-review", "design-continuation", "design-auq",
    "design-consultation", "design-shotgun", "design-html", "design-html-sources", "design-html-framework",
    "design-html-preview", "design-html-finalized", "design-review", "design-review-lite", "design-review-source",
    "design-review-intake", "design-review-observation", "design-review-audit", "design-review-baseline",
    "design-review-fix", "design-review-outcomes", "design-review-handoff", "review-finding-floor", "carve-ab",
    "codex-planning-host", "codex-continuity", "codex-recovery", "learn", "learning-consumption", "support-workflows",
    "no-plan-branches", "prerequisite-inline-plan", "plan-case-ledger-recovery", "plan-case-outside-review",
    "plan-common-mechanisms", "plan-confirmation-effects", "planning-question-contract", "planning-voice-phases",
    "ship-changelog-coverage", "ship-changelog-partial-recovery", "ship-release-steps", "ship-section-loading",
    "ship-subagent-steps",
].map(name => `test/skill-e2e-${name}.test.ts`));

for (const [suite, patterns] of Object.entries(suiteDependencies)) {
    const files = new Set([suite]);
    const constantOnly = new Set<string>();
    for (const file of files) {
        for (const dependency of runtimeImports(file)) {
            // 文本生成器只读计划常量，单独记录，避免触发数据库选测
            if (file.startsWith("scripts/resolvers/") && dependency === "lib/services/plan.ts") {
                constantOnly.add(dependency);
            } else {
                files.add(dependency);
            }
        }
    }
    files.delete(suite);
    const paths = new Set([...patterns, ...files]);
    if (!withoutPreamble.has(suite)) {
        for (const [skill, tier] of Object.entries(SKILL_PREAMBLE_TIERS)) {
            if (tier && paths.has(`skills/${skill}/**`)) {
                paths.add("bin/parax-preamble-start.ts");
                paths.add("lib/platform/question-fallback.ts");
                // 提问场景在路由设置结束时停止
                if (tier === 2 && suite !== "test/skill-e2e-auq-invocation.test.ts") {
                    paths.add("bin/parax-context-recovery.ts");
                }
            }
        }
    }
    for (const path of paths) {
        for (const service of serviceModules[path] ?? []) {
            paths.add(service);
        }
    }
    if (!paths.has("lib/**") && dbConsumers.some(path => paths.has(path))) {
        paths.add("lib/db/**");
        paths.add("lib/git-repo.ts");
    }
    if (paths.has("lib/services/decision-log.ts") || paths.has("bin/parax-learning.ts")) {
        paths.add("lib/safety/prompt-injection.ts");
    }
    for (const path of constantOnly) {
        paths.add(path);
    }
    suiteDependencies[suite] = [...paths];
}

export const E2E_TOUCHFILES: Readonly<Record<string, readonly string[]>> = suiteDependencies;

/**
 * 查找首个存在的基线引用
 * @param cwd 仓库目录
 * @returns 基线引用或空值
 */
export function detectBaseBranch(cwd: string): string | null {
    for (const ref of ["origin/main", "origin/master", "main", "master"]) {
        const r = spawnSync("git", ["rev-parse", "--verify", ref], {cwd, stdio: "pipe", timeout: 3000});
        if (r.status === 0) {
            return ref;
        }
    }
    return null;
}

/**
 * 合并基线以来的提交、工作区改动和未跟踪文件
 * @param baseBranch 基线引用
 * @param cwd 仓库目录
 * @returns 改动文件或 Git 失败时的空值
 */
export function getChangedFiles(baseBranch: string, cwd: string): string[] | null {
    const changed = new Set<string>();
    for (const args of [
        ["diff", "--no-renames", "--name-only", "-z", `${baseBranch}...HEAD`],
        ["diff", "--no-renames", "--name-only", "-z", "HEAD"],
        ["ls-files", "--others", "--exclude-standard", "-z"],
    ]) {
        const result = spawnSync("git", args, {cwd, stdio: "pipe", timeout: 5000, encoding: "utf8"});
        if (result.error || result.status !== 0) {
            process.stderr.write(result.stderr || `${result.error?.message ?? `git ${args[0]} failed`}\n`);
            return null;
        }
        for (const path of result.stdout.split("\0").filter(Boolean)) {
            changed.add(path);
        }
    }
    return [...changed];
}

/**
 * 按改动文件选择付费测试
 * @param changedFiles 改动文件
 * @returns 选择结果
 */
export function selectTests(changedFiles: readonly string[]): {selected: string[]; reason: string} {
    for (const file of changedFiles) {
        if (GLOBAL_TOUCHFILES.some((g) => matchGlob(file, g))) {
            return {selected: Object.keys(E2E_TOUCHFILES), reason: `global: ${file}`};
        }
    }
    const selected: string[] = [];
    for (const [name, patterns] of Object.entries(E2E_TOUCHFILES)) {
        if (changedFiles.some((f) => f === name || patterns.some((p) => matchGlob(f, p)))) {
            selected.push(name);
        }
    }
    return {selected, reason: "diff"};
}
