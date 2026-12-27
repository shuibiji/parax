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
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "skills/case-review/**", "skills/bdd/**", "bin/parax-case-validate.ts", "bin/parax-plan.ts", "skills/plan-case-review/SKILL.md",
        "bin/parax-review-log.ts", "lib/services/plan.ts", "lib/services/case.ts", "lib/git-repo.ts",
        "test/helpers/case-review-fixture.ts", "test/helpers/transcript-analysis.ts", "test/helpers/agent-sdk-runner.ts",
    ],
    "test/skill-e2e-design-continuation.test.ts": [
        "test/helpers/design-plan-e2e-fixture.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "skills/plan-design-review/SKILL.md", "skills/plan-design-review/SKILL.md.tmpl", "lib/design/design-taste.ts",
        "skills/design-consultation/**", "bin/parax-design.ts", "bin/parax-plan.ts", "lib/services/plan.ts",
        "test/helpers/design-e2e-stage.ts", "lib/design/design-system.ts", "test/helpers/plan-case-fixture.ts",
    ],
    "test/skill-e2e-dynamic-gen-ask-user-format.test.ts": [
        "scripts/resolvers/preamble/gen-ask-user-format.ts", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/auq-capture.ts", "test/helpers/llm-judge.ts",
    ],
    "test/skill-e2e-dynamic-generators.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts", "scripts/resolvers/gen-design-review-lite.ts",
        "scripts/resolvers/gen-anti-shortcut.ts", "scripts/resolvers/gen-autoplan-voice-rules.ts",
        "scripts/resolvers/gen-benefits-from.ts", "scripts/resolvers/gen-capture-decisions.ts",
        "scripts/resolvers/gen-capture-learnings.ts", "scripts/resolvers/gen-design-review-policy.ts",
        "scripts/resolvers/gen-design-runtime.ts", "scripts/resolvers/gen-exit-plan-mode-gate.ts",
        "scripts/resolvers/gen-plan-review-requirement-clarification.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "scripts/resolvers/gen-prior-decisions.ts",
        "scripts/resolvers/gen-prior-learnings.ts", "scripts/resolvers/gen-tasks-section.ts",
        "scripts/resolvers/preamble/gen-context-recovery.ts", "bin/parax-context-recovery.ts",
        "scripts/resolvers/gen-counter-evidence.ts",
        "scripts/resolvers/gen-outside-voice.ts", "scripts/resolvers/gen-parax-review-log.ts",
        "scripts/resolvers/gen-review-dashboard.ts", "scripts/resolvers/gen-plan-file-review-report.ts",
        "scripts/resolvers/gen-qa-methodology.ts", "scripts/resolvers/gen-todos-policy.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts", "scripts/resolvers/preamble/gen-completion-status.ts",
        "scripts/resolvers/gen-review-completion-audit.ts", "scripts/resolvers/gen-test-failure-triage.ts",
        "test/helpers/agent-sdk-runner.ts",
    ],
    "test/skill-e2e-config.test.ts": [
        "test/helpers/support-e2e-cases.ts",
        "skills/config/**", "bin/parax-config.ts", "bin/parax-branch-guard.ts", "bin/parax-slug.ts",
        "lib/config/settings.ts", "lib/safety/branch-guard.ts", "lib/file-write.ts", "setup.ts", "scripts/host-docs.ts",
        "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts", "lib/orchestrator/runtime-types.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/claude-bin.ts", "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-upgrade.test.ts": [
        "test/helpers/support-e2e-cases.ts",
        "skills/upgrade/**", "bin/parax-upgrade.ts", "bin/parax-upgrade-check.ts", "lib/platform/host-install.ts",
        "bin/parax-config.ts", "lib/file-write.ts", "lib/config/settings.ts", "lib/safety/branch-guard.ts", "lib/services/version.ts",
        "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts", "lib/orchestrator/runtime-types.ts",
        "hosts/index.ts", "hosts/claude.ts", "hosts/codex.ts", "scripts/host-config.ts", "scripts/models.ts",
        "bin/parax-browser.ts", "bin/parax-slug.ts", "lib/browser/browser-daemon-client.ts", "lib/browser/browser-state.ts", "lib/browser/browser-chromium.ts",
        "lib/git-repo.ts",
        "lib/browser/browser-daemon.ts", "lib/browser/browser-manager.ts",
        "test/helpers/lifecycle-isolation.ts", "test/helpers/transcript-analysis.ts",
    ],
    // AUQ 格式契约依赖提问格式生成器
    "test/skill-e2e-auq-format.test.ts": [
        "test/helpers/support-e2e-cases.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "lib/safety/branch-guard.ts",
        "skills/plan-eng-review/**", "skills/plan-case-review/**", "skills/autoplan/**",
        "skills/implement/**", "skills/ship/**", "test/helpers/plan-case-fixture.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-branch-guard.ts",
        "lib/config/settings.ts",
        "bin/parax-config.ts", "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts",
        "lib/orchestrator/runtime-types.ts",
        "skills/plan/**", "skills/plan-review/**", "skills/review/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "test/helpers/auq-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/claude-bin.ts",
    ],
    "test/skill-e2e-auq-fallback.test.ts": [
        "test/helpers/support-e2e-cases.ts",
        "test/helpers/transcript-analysis.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-slug.ts", "lib/services/plan.ts",
        "bin/parax-config.ts", "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts",
        "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
        "skills/implement/**", "skills/plan/**",
        "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
    ],

    // AUQ 工具调用依赖代理运行器、SDK 和提问记录
    "test/skill-e2e-auq-invocation.test.ts": [
        "hosts/index.ts", "hosts/claude.ts",
        "test/helpers/support-e2e-cases.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/case-review/**", "skills/context-restore/**", "skills/context-save/**",
        "skills/learn/**", "skills/autoplan/**", "skills/codex/**",
        "skills/implement/**", "skills/plan-case-review/**", "skills/plan-eng-review/**",
        "skills/plan-review/**", "skills/qa/**", "skills/qa-only/**",
        "skills/review/**", "skills/ship/**", "skills/plan-design-review/**",
        "scripts/resolvers/preamble/gen-routing-injection.ts", "lib/platform/skill-routing-rules.ts",
        "lib/platform/skill-routing-files.ts", "bin/parax-skill-routing.ts", "bin/parax-config.ts",
        "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts", "lib/config/settings.ts",
        "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
        "skills/plan/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "test/helpers/agent-sdk-runner.ts",
        "test/helpers/claude-bin.ts",
        "test/helpers/auq-capture.ts",
    ],

    "test/skill-e2e-design-quality.test.ts": [
        "test/helpers/llm-judge.ts",
        "test/helpers/agent-sdk-runner.ts",
    ],
    "test/skill-e2e-plan-design-review.test.ts": [
        "test/helpers/artifact-handoff.ts", "bin/parax-todos.ts", "lib/services/todos.ts",
        "scripts/resolvers/gen-design-system-policy.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts",
        "bin/parax-config.ts",
        "bin/parax-agent.ts",
        "lib/design/design-system.ts", "lib/image-metadata.ts", "lib/design/design-daemon-client.ts",
        "lib/design/design-daemon-state.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/plan-design-review/**", "scripts/resolvers/gen-design-runtime.ts",
        "scripts/resolvers/gen-tasks-section.ts", "scripts/resolvers/gen-todos-policy.ts",
        "bin/parax-plan.ts", "bin/parax-design.ts", "bin/parax-phase-tasks.ts",
        "bin/parax-review-log.ts", "lib/services/plan.ts", "lib/design/design-records.ts", "lib/git-repo.ts",
        "hosts/codex.ts", "hosts/index.ts", "scripts/host-config.ts",
        "scripts/host-docs.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts",
        "test/helpers/generated-host-products.ts",
        "scripts/models.ts", "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/gpt.md",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
        "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/design-e2e-stage.ts",
        "test/helpers/llm-judge.ts",
        "docs/TODOS-format.md", "bin/parax-slug.ts", "lib/config/settings.ts",
    ],
    "test/skill-e2e-todos.test.ts": [
        "scripts/resolvers/gen-test-failure-triage.ts", "scripts/resolvers/gen-review-completion-audit.ts",
        "bin/parax-plan.ts", "bin/parax-phase-tasks.ts", "lib/services/plan.ts", "test/helpers/plan-case-fixture.ts",
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-design-review/**",
        "skills/review/**", "skills/ship/**", "skills/implement/**",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-todos.ts", "lib/services/todos.ts", "lib/git-repo.ts",
        "docs/TODOS-format.md", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/auq-capture.ts",
    ],

    "test/skill-e2e-design-review-lite.test.ts": [
        "lib/services/plan.ts", "test/helpers/design-plan-e2e-fixture.ts",
        "bin/parax-agent.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts",
        "lib/design/design-system.ts", "test/helpers/transcript-analysis.ts", "test/helpers/command-file-operands.ts",
        "bin/parax-evidence.ts",
        "skills/ship/**", "scripts/resolvers/gen-design-review-lite.ts",
        "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts",
        "bin/parax-review-log.ts", "lib/design/design-audit.ts", "lib/git-repo.ts",
    ],
    "test/skill-e2e-design-artifact-consumers.test.ts": [
        "test/helpers/design-e2e-stage.ts",
        "skills/implement/**", "skills/review/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-pretext-install.ts", "lib/design/design-records.ts",
        "lib/design/design-finalized.ts",
        "test/helpers/plan-case-fixture.ts", "bin/parax-plan.ts",
        "lib/services/plan.ts",
    ],
    "test/skill-e2e-design-auq.test.ts": [
        "skills/design-consultation/**", "skills/design-shotgun/**",
        "skills/design-html/**", "skills/design-review/**",
        "scripts/resolvers/preamble/gen-ask-user-format.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-design-consultation.test.ts": [
        "lib/browser/browser-chromium.ts",
        "bin/parax-learning.ts", "bin/parax-browser.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts",
        "bin/parax-config.ts",
        "bin/parax-agent.ts", "bin/parax-review-log.ts", "lib/git-repo.ts", "lib/agents/codex.ts",
        "lib/design/design-daemon-client.ts", "lib/design/design-daemon-state.ts", "test/helpers/plan-case-fixture.ts",
        "test/helpers/generated-host-products.ts", "hosts/codex.ts", "hosts/index.ts", "scripts/host-config.ts",
        "scripts/host-docs.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts",
        "test/helpers/skill-coverage-registry.ts",
        "scripts/models.ts", "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/gpt.md",
        "scripts/resolvers/gen-planning-voice-protocol.ts",
        "test/helpers/command-file-operands.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/design-consultation/**", "scripts/resolvers/gen-design-runtime.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "lib/design/design-records.ts", "lib/design/design-system.ts",
        "lib/design/design-taste.ts",
        "test/helpers/llm-judge.ts",
        "test/helpers/design-e2e-stage.ts",
        "test/helpers/agent-sdk-runner.ts",
        "test/helpers/autoplan-dual-voice.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
    ],
    "test/skill-e2e-design-shotgun.test.ts": [
        "lib/browser/browser-chromium.ts",
        "test/helpers/design-plan-e2e-fixture.ts",
        "test/helpers/plan-case-fixture.ts", "lib/services/plan.ts", "lib/image-metadata.ts",
        "test/helpers/skill-coverage-registry.ts",
        "test/helpers/command-file-operands.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/design-shotgun/**", "scripts/resolvers/gen-design-runtime.ts",
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts",
        "lib/agents/codex.ts", "bin/parax-plan.ts", "lib/design/design-records.ts", "lib/design/design-board.ts",
        "lib/design/design-daemon*.ts", "lib/design/design-taste.ts",
        "test/helpers/design-e2e-stage.ts",
        "test/helpers/llm-judge.ts",
        "test/helpers/agent-sdk-runner.ts",
        "test/helpers/autoplan-dual-voice.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
    ],
    "test/skill-e2e-design-html.test.ts": [
        "bin/parax-browser.ts",
        "scripts/resolvers/gen-design-runtime.ts",
        "test/helpers/skill-coverage-registry.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-plan.ts", "bin/parax-slug.ts", "lib/config/settings.ts", "bin/parax-design-html.ts",
        "lib/design/design-finalized.ts", "lib/services/plan.ts", "lib/design/design-pretext.ts",
        "test/helpers/design-html-e2e-fixture.ts", "test/helpers/design-plan-e2e-fixture.ts",
        "test/helpers/design-e2e-stage.ts",
    ],
    "test/skill-e2e-design-html-sources.test.ts": [
        "skills/design-html/**",
        "scripts/resolvers/gen-design-html-policy.ts", "bin/parax-design.ts", "bin/parax-plan.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "bin/parax-browser.ts", "lib/design/design-records.ts", "lib/design/design-finalized.ts",
        "lib/git-repo.ts",
        "lib/services/plan.ts", "lib/image-metadata.ts", "lib/browser/browser-*.ts",
        "test/helpers/design-html-e2e-fixture.ts", "test/helpers/design-plan-e2e-fixture.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/command-file-operands.ts",
    ],
    "test/skill-e2e-design-html-framework.test.ts": [
        "test/helpers/design-plan-e2e-fixture.ts",
        "skills/design-html/**",
        "scripts/resolvers/gen-design-html-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts", "lib/git-repo.ts",
        "lib/design/design-finalized.ts", "lib/browser/browser-*.ts", "lib/image-metadata.ts",
        "test/helpers/design-html-e2e-fixture.ts", "test/helpers/design-html-review-capture.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-design-system-export.test.ts": [
        "skills/design-html/**", "skills/design-review/**",
        "scripts/resolvers/gen-design-system-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts", "lib/git-repo.ts",
        "lib/design/design-system.ts", "lib/browser/browser-*.ts", "test/helpers/design-e2e-stage.ts",
        "test/helpers/design-html-e2e-fixture.ts", "test/helpers/design-review-e2e-fixture.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/command-file-operands.ts",
    ],
    "test/skill-e2e-design-html-preview.test.ts": [
        "test/helpers/design-plan-e2e-fixture.ts",
        "scripts/resolvers/gen-browser-capability-probe.ts",
        "lib/image-metadata.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-design-html.ts", "bin/parax-browser.ts", "lib/git-repo.ts",
        "lib/design/design-pretext.ts", "lib/browser/browser-*.ts", "assets/pretext/**",
        "test/helpers/design-html-e2e-fixture.ts",
    ],
    "test/skill-e2e-design-html-finalized.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts",
        "lib/image-metadata.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-html/**", "scripts/resolvers/gen-design-html-policy.ts",
        "bin/parax-design.ts", "bin/parax-design-html.ts", "lib/design/design-finalized.ts",
        "lib/design/design-pretext.ts", "assets/pretext/**", "test/helpers/design-html-e2e-fixture.ts",
        "bin/parax-browser.ts", "lib/browser/browser-*.ts", "lib/git-repo.ts",
    ],
    "test/skill-e2e-design-review.test.ts": [
        "bin/parax-browser.ts",
        "test/helpers/design-html-e2e-fixture.ts", "test/helpers/skill-coverage-registry.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-plan.ts", "lib/design/design-finalized.ts", "lib/services/plan.ts",
        "test/helpers/design-review-e2e-fixture.ts", "test/helpers/design-plan-e2e-fixture.ts",
    ],
    "test/skill-e2e-design-review-intake.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts",
        "skills/design-review/**",
        "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts", "lib/git-repo.ts",
        "lib/design/design-audit.ts", "lib/browser/browser-*.ts", "test/helpers/design-review-e2e-fixture.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/command-file-operands.ts",
        "test/helpers/design-html-e2e-fixture.ts", "test/helpers/design-e2e-stage.ts",
    ],
    "test/skill-e2e-design-review-observation.test.ts": [
        "scripts/resolvers/gen-browser-capability-probe.ts",
        "lib/image-metadata.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts", "test/helpers/design-e2e-stage.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "lib/design/design-audit.ts", "lib/browser/browser-*.ts",
        "lib/git-repo.ts",
        "test/helpers/design-review-e2e-fixture.ts",
        "bin/parax-plan.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "lib/services/plan.ts", "test/helpers/design-plan-e2e-fixture.ts",
        "test/helpers/design-html-e2e-fixture.ts",
    ],
    "test/skill-e2e-design-review-audit.test.ts": [
        "lib/image-metadata.ts", "test/helpers/design-html-e2e-fixture.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "lib/design/design-audit.ts", "lib/browser/browser-*.ts",
        "lib/git-repo.ts",
        "test/helpers/design-review-e2e-fixture.ts",
    ],
    "test/skill-e2e-design-review-baseline.test.ts": [
        "lib/image-metadata.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "lib/design/design-audit.ts", "lib/browser/browser-*.ts",
        "lib/git-repo.ts",
        "test/helpers/design-review-e2e-fixture.ts",
        "test/helpers/design-html-e2e-fixture.ts",
    ],
    "test/skill-e2e-design-review-source.test.ts": [
        "bin/parax-config.ts", "bin/parax-agent.ts",
        "scripts/resolvers/gen-design-review-lite.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-runtime.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "test/helpers/design-e2e-stage.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/agent-sdk-runner.ts",
    ],
    "test/skill-e2e-design-review-fix.test.ts": [
        "lib/image-metadata.ts", "test/helpers/design-html-review-capture.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "lib/design/design-audit.ts", "lib/browser/browser-*.ts",
        "lib/git-repo.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
    ],
    "test/skill-e2e-design-review-outcomes.test.ts": [
        "skills/design-review/**",
        "scripts/resolvers/gen-design-review-policy.ts", "bin/parax-design.ts", "bin/parax-browser.ts", "lib/git-repo.ts",
        "lib/design/design-audit.ts", "lib/image-metadata.ts", "lib/browser/browser-*.ts",
        "test/helpers/design-review-e2e-fixture.ts", "test/helpers/design-html-e2e-fixture.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/command-file-operands.ts",
    ],
    "test/skill-e2e-design-review-handoff.test.ts": [
        "lib/services/plan.ts", "bin/parax-todos.ts",
        "lib/services/todos.ts", "lib/image-metadata.ts", "test/helpers/design-html-e2e-fixture.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/design-html-review-capture.ts", "test/helpers/agent-sdk-runner.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
        "skills/design-review/**", "scripts/resolvers/gen-design-review-policy.ts",
        "bin/parax-design.ts", "bin/parax-browser.ts", "lib/design/design-audit.ts", "lib/browser/browser-*.ts",
        "lib/git-repo.ts",
        "docs/TODOS-format.md", "test/helpers/design-review-e2e-fixture.ts",
    ],

    "test/skill-e2e-qa.test.ts": [
        "bin/parax-config.ts", "bin/parax-plan.ts",
        "bin/parax-test-plan.ts", "lib/services/test-plan.ts",
        "test/helpers/command-file-operands.ts",
        "test/helpers/plan-case-fixture.ts", "test/helpers/skill-coverage-registry.ts",
        "skills/qa/**", "skills/qa-only/**", "scripts/resolvers/gen-qa-methodology.ts",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-qa-run.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "lib/services/qa.ts", "lib/services/qa-execution.ts", "lib/services/plan.ts",
        "lib/services/case.ts", "lib/services/case-shape.ts", "lib/services/case-visual-target.ts",
        "test/helpers/checkout-state.ts", "test/helpers/transcript-analysis.ts",
    ],

    // Autoplan 无界面链覆盖固定阶段和适用评审
    "test/skill-e2e-autoplan-chain.test.ts": [
        "test/helpers/command-file-operands.ts", "bin/parax-design.ts",
        "lib/services/plan-restore.ts", "test/helpers/artifact-handoff.ts", "test/helpers/case-review-fixture.ts",
        "bin/parax-test-plan.ts", "lib/services/test-plan.ts",
        "test/fixtures/autoplan-chain.ts", "test/helpers/autoplan-chain.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/plan-design-review/SKILL.md", "skills/plan-design-review/SKILL.md.tmpl",
        "skills/plan-case-review/**", "skills/bdd/**",
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "scripts/resolvers/gen-tasks-section.ts", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-phase-tasks.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "lib/services/case.ts", "lib/config/store.ts",
    ],

    // Autoplan 双声只覆盖计划评审的双通道接线
    "test/skill-e2e-autoplan-dual-voice.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/checkout-state.ts", "test/fixtures/autoplan-chain.ts",
        "skills/autoplan/**", "skills/plan-review/**",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "scripts/resolvers/gen-autoplan-voice-rules.ts",
        "bin/parax-config.ts", "bin/parax-agent.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
    ],

    // 代码评审双声覆盖 Claude 子任务和真实 Codex 的两条计划路径
    "test/skill-e2e-review-dual-voice.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "scripts/resolvers/gen-base-branch-detect.ts",
        "lib/services/case.ts", "test/helpers/command-file-operands.ts",
        "test/helpers/plan-case-fixture.ts",
        "skills/review/**", "scripts/resolvers/gen-review-adversarial-step.ts",
        "bin/parax-base-branch.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
        "bin/parax-case-validate.ts", "bin/parax-config.ts", "bin/parax-agent.ts",
        "lib/services/case-shape.ts", "test/helpers/autoplan-dual-voice.ts",
    ],

    // 评审底线:埋了硬伤必须提出发现
    "test/skill-e2e-review-finding-floor.test.ts": [
        "bin/parax-config.ts",
        "test/helpers/llm-judge.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/command-file-operands.ts",
        "test/helpers/plan-case-fixture.ts", "bin/parax-plan.ts", "lib/services/plan.ts",
        "test/helpers/review-finding-floor.ts", "test/helpers/agent-sdk-runner.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "skills/plan-review/**", "skills/plan-eng-review/**",
        "test/fixtures/forcing-finding-seeds.ts",
    ],

    // 编写题读取八份清单，评审题核对材料交接、发现合并和记账
    "test/skill-e2e-checklist-consumption.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-review-parallel-checklists.ts", "bin/parax-checklist-stats.ts", "bin/parax-learning.ts",
        "skills/implement/**", "skills/review/**", "skills/tdd/**", "skills/checklists/**",
        "bin/parax-base-branch.ts", "bin/parax-case-validate.ts", "bin/parax-config.ts",
        "bin/parax-diff-scope.ts", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-review-log.ts",
        "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "test/helpers/checklist-consumption.ts",
        "test/helpers/transcript-analysis.ts",
    ],

    // 分段对照依赖内联夹具和生成器
    "test/skill-e2e-carve-ab.test.ts": [
        "test/helpers/support-e2e-cases.ts",
        "bin/parax-config.ts", "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts",
        "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/command-file-operands.ts",
        "test/helpers/plan-case-fixture.ts", "bin/parax-plan.ts", "lib/services/plan.ts",
        "test/helpers/review-finding-floor.ts", "test/helpers/agent-sdk-runner.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "skills/plan-review/**",
        "test/fixtures/carve-ab-plan.ts", "test/helpers/carve-inline.ts",
        "test/helpers/llm-judge.ts", "scripts/resolvers/gen-sections.ts",
        "scripts/host-docs.ts", "scripts/resolvers/index.ts", "hosts/claude.ts", "hosts/index.ts",
    ],

    // Codex 适配器、宿主配置和宿主产物生成链
    "test/skill-e2e-codex-real.test.ts": [
        "lib/services/plan.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-base-branch-detect.ts", "bin/parax-base-branch.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts", "scripts/resolvers/preamble/gen-routing-injection.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/fixture-dirs.ts", "test/helpers/codex-real.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/codex/**", "skills/learn/**", "skills/careful/**", "skills/config/**",
        "bin/parax-config.ts", "bin/parax-branch-guard.ts", "bin/parax-slug.ts",
        "lib/config/settings.ts", "lib/safety/branch-guard.ts", "lib/file-write.ts", "setup.ts",
        "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts", "lib/orchestrator/runtime-types.ts",
        "bin/parax-codex-safety.ts", "hooks/codex/safety-hook*", "lib/safety/careful.ts",
        "lib/safety/freeze.ts",
        "lib/platform/codex-hooks.ts", "bin/parax-learning.ts", "lib/services/decision-log.ts",
        "bin/parax-agent.ts", "lib/agents/codex.ts",
        "hosts/codex.ts", "hosts/index.ts", "scripts/host-config.ts",
        "scripts/host-docs.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts",
        "scripts/models.ts", "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/*.md",
    ],

    // Codex 计划宿主覆盖生成协议、真实执行和评审记录
    "test/skill-e2e-codex-planning-host.test.ts": [
        "test/helpers/codex-real.ts",
        "scripts/resolvers/gen-plan-sections.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts",
        "test/helpers/e2e-finalization.ts", "test/helpers/generated-host-products.ts",
        "skills/plan/**", "skills/plan-review/**", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "hosts/codex.ts", "hosts/index.ts", "scripts/host-config.ts",
        "scripts/host-docs.ts", "scripts/gen-llms-txt.ts", "scripts/resolvers/index.ts",
        "scripts/models.ts", "scripts/resolvers/preamble/gen-model-overlay.ts", "model-overlays/gpt.md",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/checkout-state.ts",
    ],

    // 既有学习必须改变一个下游交付阶段
    "test/skill-e2e-learning-consumption.test.ts": [
        "test/helpers/pipeline-gates.ts",
        "test/helpers/plan-case-fixture.ts", "test/helpers/support-e2e-cases.ts",
        "scripts/resolvers/gen-plan-sections.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "test/helpers/checkout-state.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/artifact-handoff.ts",
        "skills/plan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "skills/plan-case-review/**", "skills/implement/**", "skills/review/**",
        "skills/bdd/**", "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/gen-prior-learnings.ts",
        "bin/parax-learning.ts", "lib/services/decision-log.ts", "lib/file-write.ts",
        "bin/parax-config.ts", "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts",
        "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
        "bin/parax-slug.ts", "bin/parax-review-log.ts", "bin/parax-case-validate.ts", "lib/git-repo.ts",
        "lib/services/case-shape.ts", "test/helpers/transcript-analysis.ts",
        "lib/services/case.ts", "lib/services/plan.ts", "bin/parax-plan.ts",
    ],

    // 流水线主干
    "test/skill-e2e-main-workflows.test.ts": [
        "bin/parax-test-plan.ts", "lib/services/test-plan.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "test/helpers/skill-coverage-registry.ts", "test/helpers/autoplan-chain.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/artifact-handoff.ts",
        "skills/plan/**", "skills/autoplan/**", "skills/plan-case-review/**",
        "skills/plan-eng-review/**", "skills/plan-review/**",
        "skills/implement/**", "skills/review/**", "skills/bdd/**",
        "skills/tdd/**", "skills/checklists/**", "lib/config/store.ts",
        "bin/parax-case-validate.ts", "bin/parax-review-log.ts", "bin/parax-slug.ts", "lib/config/settings.ts",
        "lib/git-repo.ts",
        "lib/services/case-shape.ts",
        "lib/services/case.ts", "bin/parax-plan.ts", "lib/services/plan.ts",
        "skills/plan-design-review/**",
    ],
    "test/skill-e2e-pipeline-gates.test.ts": [
        "scripts/resolvers/gen-review-scope-drift.ts",
        "test/helpers/pipeline-gates.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/artifact-handoff.ts",
        "skills/implement/**", "skills/review/**", "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "lib/config/store.ts",
        "bin/parax-case-validate.ts", "lib/services/case-shape.ts",
        "lib/services/case.ts",
    ],
    "test/skill-e2e-no-plan-branches.test.ts": [
        "test/helpers/transcript-analysis.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "lib/config/store.ts",
        "skills/checklists/**", "skills/tdd/**",
        "bin/parax-plan.ts", "lib/services/plan.ts", "test/helpers/agent-sdk-runner.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "skills/implement/**", "skills/plan/**",
    ],
    "test/skill-e2e-exception-branches.test.ts": [
        "test/helpers/command-file-operands.ts", "bin/parax-branch-guard.ts",
        "test/helpers/support-e2e-cases.ts",
        "bin/parax-config.ts", "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts",
        "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
        "test/helpers/transcript-analysis.ts",
        "lib/services/plan.ts",
        "skills/plan-design-review/**", "skills/plan-eng-review/**", "skills/autoplan/**",
        "skills/review/**", "skills/bdd/**", "test/helpers/plan-case-fixture.ts",
        "test/helpers/agent-sdk-runner.ts", "scripts/resolvers/gen-benefits-from.ts",
        "skills/implement/**", "skills/plan/**", "skills/plan-case-review/**", "skills/plan-review/**",
        "skills/tdd/**", "skills/checklists/**", "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts",
        "bin/parax-slug.ts", "bin/parax-base-branch.ts",
    ],

    // 路由:注入的路由表来自这个 resolver
    "test/skill-e2e-routing.test.ts": [
        "setup.ts", "scripts/host-docs.ts", "test/helpers/routing-section.ts",
        "lib/platform/skill-routing-rules.ts",
        "scripts/resolvers/preamble/gen-routing-injection.ts",
        "skills/**/SKILL.md", "skills/*/SKILL.md.tmpl",
    ],

    // 跨阶段产物接力:plan-case-review 真写用例,implement 在同一夹具里自行定位并读取。
    "test/skill-e2e-artifact-handoff.test.ts": [
        "test/helpers/stage-eval-attribution.ts",
        "test/helpers/pipeline-gates.ts",
        "test/helpers/transcript-analysis.ts",
        "test/helpers/artifact-handoff.ts",
        "skills/plan-case-review/**", "skills/implement/**", "skills/bdd/**",
        "skills/tdd/**", "skills/checklists/**",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "lib/config/store.ts",
        "bin/parax-case-validate.ts", "lib/services/case-shape.ts",
        "lib/services/case.ts",
    ],

    // 三条短链接力、五阶段连续流程和 implement 的三种 case 状态共用真实仓库与 HOME。
    "test/skill-e2e-pipeline-handoffs.test.ts": [
        "test/helpers/case-review-fixture.ts", "test/helpers/pipeline-gates.ts", "bin/parax-config.ts",
        "bin/parax-test-plan.ts", "lib/services/test-plan.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-plan-sections.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts",
        "test/helpers/autoplan-chain.ts", "test/helpers/stage-eval-attribution.ts",
        "skills/plan/**", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-eng-review/**", "skills/plan-case-review/**", "skills/bdd/**",
        "skills/implement/**", "skills/tdd/**", "skills/checklists/**",
        "skills/review/**", "skills/ship/**",
        "scripts/resolvers/gen-plan-selection-policy.ts", "bin/parax-plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
        "bin/parax-case-validate.ts", "bin/parax-base-branch.ts", "lib/services/case-shape.ts",
        "test/helpers/artifact-handoff.ts",
        "test/helpers/transcript-analysis.ts",
        "lib/services/case.ts",
        "skills/plan-design-review/**",
        "lib/services/plan.ts",
    ],
    "test/skill-e2e-plan-case-ledger-recovery.test.ts": [
        "test/helpers/case-review-fixture.ts", "test/helpers/artifact-handoff.ts", "bin/parax-phase-tasks.ts",
        "test/helpers/plan-case-fixture.ts", "lib/config/store.ts",
        "skills/plan-case-review/**", "bin/parax-plan.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-case-validate.ts", "bin/parax-review-log.ts", "lib/services/plan.ts", "lib/git-repo.ts",
        "test/helpers/transcript-analysis.ts",
    ],

    // Ship 变更日志覆盖同时依赖质量判定
    "test/skill-e2e-ship-changelog-coverage.test.ts": [
        "skills/ship/**", "test/helpers/ship-changelog-cases.ts", "test/helpers/llm-judge.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    // 真实代理外发到本地远端并通过伪造的 gh 创建一次 PR
    "test/skill-e2e-ship-outward.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "test/helpers/ship-outward.ts",
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-mode-routing.test.ts": [
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "scripts/resolvers/preamble/gen-plan-mode.ts",
        "test/helpers/ship-outward.ts",
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-complete.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-review-completion-audit.ts",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "test/helpers/ship-outward.ts",
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-ledger-recovery.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "test/helpers/ship-outward.ts",
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-changelog-partial-recovery.test.ts": [
        "skills/ship/**", "bin/parax-version-bump.ts", "lib/services/version.ts",
        "test/helpers/complete-ship-fixture.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-release-steps.test.ts": [
        "bin/parax-config.ts", "test/helpers/artifact-handoff.ts", "bin/parax-version-bump.ts", "bin/parax-next-version.ts", "lib/services/version.ts",
        "test/helpers/transcript-analysis.ts", "test/helpers/command-file-operands.ts",
        "skills/ship/**", "bin/parax-evidence.ts",
    ],
    "test/skill-e2e-ship-section-loading.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "scripts/resolvers/gen-ship-subagent-protocol.ts",
        "scripts/resolvers/gen-sections.ts",
        "test/helpers/skill-coverage-registry.ts",
        "test/helpers/transcript-analysis.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts",
        "skills/ship/**", "bin/parax-evidence.ts", "test/helpers/command-file-operands.ts",
    ],
    // 无计划 Ship 依赖计划定位和评审账本
    "test/skill-e2e-ship-subagent-steps.test.ts": [
        "bin/parax-config.ts", "test/helpers/command-file-operands.ts",
        "scripts/resolvers/gen-ship-subagent-protocol.ts",
        "scripts/resolvers/gen-review-completion-audit.ts",
        "scripts/resolvers/gen-review-adversarial-step.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "test/helpers/plan-case-fixture.ts", "test/helpers/ship-subagent-steps.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/ship/**", "skills/review/**", "skills/checklists/**",
        "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-diff-scope.ts",
        "bin/parax-review-log.ts", "bin/parax-learning.ts", "lib/git-repo.ts",
    ],

    // 上下文保存/恢复:两个直接 skill、公共发现段与项目 slug 都是同一条链。
    "test/skill-e2e-context-checkpoint.test.ts": [
        "bin/parax-decision.ts", "lib/services/decision-log.ts", "lib/git-repo.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/transcript-analysis.ts",
        "skills/context-save/**", "skills/context-restore/**", "skills/plan/SKILL.md",
        "scripts/resolvers/preamble/gen-context-recovery.ts",
        "bin/parax-slug.ts", "bin/parax-context-checkpoint.ts",
        "lib/services/context-checkpoint.ts", "lib/file-write.ts", "lib/config/settings.ts",
        "lib/orchestrator/runtime-types.ts",
        "lib/services/plan.ts",
        "test/helpers/command-file-operands.ts",
    ],

    "test/skill-e2e-careful-activation.test.ts": [
        "test/helpers/checkout-state.ts", "test/helpers/e2e-finalization.ts", "test/helpers/autoplan-dual-voice.ts",
        "skills/careful/**", "hooks/claude/careful-hook*",
        "lib/safety/careful.ts", "bin/parax-slug.ts",
        "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts", "lib/safety/branch-guard.ts",
        "setup.ts", "scripts/host-docs.ts",
    ],
    "test/skill-e2e-claude-recovery.test.ts": [
        "bin/parax-recovery.ts", "lib/recovery/claude-recovery.ts",
        "lib/recovery/recovery.ts", "lib/file-write.ts", "lib/config/settings.ts",
        "lib/orchestrator/runtime-types.ts",
        "hooks/claude/recovery-hook*", "hooks/claude/hooks.json", "setup.ts",
    ],
    "test/skill-e2e-codex-continuity.test.ts": [
        "test/helpers/autoplan-dual-voice.ts", "test/helpers/checkout-state.ts", "test/helpers/e2e-finalization.ts",
        "skills/codex/**", "test/helpers/codex-real.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "lib/file-write.ts",
        "bin/parax-agent.ts", "lib/agents/catalog.ts", "lib/agents/codex.ts", "lib/agents/driver.ts",
        "lib/agents/routes.ts", "lib/orchestrator/runtime-types.ts",
    ],
    "test/skill-e2e-codex-recovery.test.ts": [
        "bin/parax-config.ts", "test/helpers/command-file-operands.ts",
        "test/helpers/skill-coverage-registry.ts", "test/helpers/checkout-state.ts",
        "test/helpers/e2e-finalization.ts", "test/helpers/autoplan-dual-voice.ts",
        "skills/codex/**", "bin/parax-agent.ts", "bin/parax-slug.ts", "lib/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-case-outside-review.test.ts": [
        "test/helpers/artifact-handoff.ts", "test/helpers/case-review-fixture.ts",
        "test/helpers/e2e-finalization.ts", "test/helpers/plan-case-fixture.ts",
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "skills/plan-case-review/**", "skills/bdd/**",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "scripts/resolvers/gen-plan-case-adversarial-review.ts",
        "scripts/resolvers/gen-parax-review-log.ts", "bin/parax-config.ts",
        "bin/parax-agent.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "bin/parax-case-validate.ts", "lib/services/case-shape.ts", "lib/services/case.ts",
        "test/helpers/autoplan-dual-voice.ts",
    ],
    "test/skill-e2e-plan-common-mechanisms.test.ts": [
        "scripts/resolvers/gen-prior-learnings.ts",
        "scripts/resolvers/gen-prior-decisions.ts", "bin/parax-decision.ts", "lib/services/decision-log.ts", "lib/git-repo.ts",
        "scripts/resolvers/gen-plan-independent-review.ts", "scripts/resolvers/gen-planning-voice-protocol.ts", "bin/parax-agent.ts",
        "skills/plan/**", "bin/parax-config.ts", "bin/parax-learning.ts", "lib/config/settings.ts",
        "scripts/resolvers/gen-todos-policy.ts", "bin/parax-plan.ts", "bin/parax-todos.ts", "lib/services/todos.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
        "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/e2e-finalization.ts",
    ],
    "test/skill-e2e-plan-confirmation-effects.test.ts": [
        "test/helpers/artifact-handoff.ts", "bin/parax-plan.ts",
        "bin/parax-decision.ts", "lib/services/decision-log.ts", "lib/git-repo.ts",
        "scripts/resolvers/gen-plan-question-format.ts",
        "lib/services/plan.ts", "test/helpers/autoplan-dual-voice.ts", "test/helpers/e2e-finalization.ts",
        "skills/plan/**", "scripts/resolvers/gen-capture-decisions.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-planning-question-contract.test.ts": [
        "test/helpers/checkout-state.ts", "test/helpers/e2e-finalization.ts",
        "test/helpers/command-file-operands.ts", "test/helpers/transcript-analysis.ts",
        "test/helpers/plan-case-fixture.ts", "bin/parax-plan.ts", "lib/services/plan.ts",
        "skills/plan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "scripts/resolvers/gen-plan-question-format.ts",
        "scripts/resolvers/gen-counter-evidence.ts",
        "test/helpers/agent-sdk-runner.ts", "test/helpers/auq-capture.ts",
    ],
    "test/skill-e2e-planning-voice-phases.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "test/helpers/checkout-state.ts", "test/helpers/e2e-finalization.ts",
        "test/helpers/transcript-analysis.ts",
        "skills/plan/**", "skills/autoplan/**", "skills/plan-review/**",
        "skills/plan-eng-review/**", "skills/plan-case-review/**", "skills/bdd/**",
        "scripts/resolvers/gen-planning-voice-protocol.ts", "scripts/resolvers/gen-outside-voice.ts",
        "scripts/resolvers/gen-autoplan-voice-rules.ts", "bin/parax-config.ts",
        "bin/parax-agent.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "bin/parax-plan.ts", "lib/services/plan.ts", "bin/parax-review-log.ts", "lib/git-repo.ts",
        "bin/parax-slug.ts", "lib/config/settings.ts", "bin/parax-case-validate.ts",
        "test/helpers/autoplan-dual-voice.ts",
    ],
    "test/skill-e2e-autoplan-interruption-recovery.test.ts": [
        "test/helpers/artifact-handoff.ts", "test/helpers/case-review-fixture.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "skills/autoplan/**", "skills/plan-review/**", "skills/plan-eng-review/**",
        "skills/plan-case-review/**", "skills/bdd/**", "bin/**", "lib/**",
        "test/fixtures/autoplan-chain.ts", "test/helpers/autoplan-chain.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-implement-interruption-recovery.test.ts": [
        "test/helpers/checkout-state.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "skills/implement/**", "skills/tdd/**", "skills/checklists/**",
        "bin/**", "lib/**", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-case-review-combinations.test.ts": [
        "test/helpers/case-review-fixture.ts", "test/helpers/artifact-handoff.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/gen-plan-case-adversarial-review.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "test/helpers/plan-case-fixture.ts",
        "skills/plan-case-review/**", "skills/bdd/**", "bin/**", "lib/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-plan-review-interruption-recovery.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "scripts/resolvers/gen-outside-voice.ts", "scripts/resolvers/gen-planning-voice-protocol.ts",
        "scripts/resolvers/gen-plan-direction.ts",
        "scripts/resolvers/gen-plan-review-requirement-clarification.ts", "skills/plan/**",
        "scripts/resolvers/gen-plan-sections.ts",
        "test/helpers/autoplan-dual-voice.ts",
        "skills/plan-review/**", "bin/**", "lib/**",
        "test/helpers/checkout-state.ts", "test/helpers/e2e-finalization.ts", "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-prerequisite-inline-plan.test.ts": [
        "test/helpers/command-file-operands.ts",
        "scripts/resolvers/gen-plan-sections.ts",
        "test/helpers/e2e-finalization.ts",
        "skills/plan/**", "skills/autoplan/**",
        "skills/plan-eng-review/**", "skills/plan-case-review/**", "bin/**", "lib/**",
        "scripts/resolvers/gen-benefits-from.ts", "scripts/resolvers/gen-plan-selection-policy.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-review-interruption-recovery.test.ts": [
        "test/helpers/artifact-handoff.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "test/helpers/plan-case-fixture.ts",
        "skills/review/**", "skills/checklists/**", "bin/**", "lib/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-ship-interruption-recovery.test.ts": [
        "skills/qa-only/**", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "skills/ship/**", "skills/review/**", "skills/checklists/**", "bin/**", "lib/**",
        "test/helpers/complete-ship-fixture.ts", "test/helpers/ship-outward.ts",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-bdd.test.ts": [
        "test/helpers/llm-judge.ts", "test/helpers/agent-sdk-runner.ts",
        "skills/bdd/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-checklists-entry.test.ts": [
        "skills/checklists/**",
        "scripts/resolvers/gen-review-parallel-checklists.ts",
    ],
    "test/skill-e2e-tdd-entry.test.ts": [
        "test/helpers/llm-judge.ts", "test/helpers/agent-sdk-runner.ts",
        "skills/tdd/**",
        "test/helpers/transcript-analysis.ts",
    ],
    "test/skill-e2e-tdd-branches.test.ts": [
        "test/helpers/checkout-state.ts", "test/helpers/autoplan-dual-voice.ts", "test/helpers/llm-judge.ts",
        "test/helpers/command-file-operands.ts", "test/helpers/agent-sdk-runner.ts",
        "skills/tdd/**",
    ],

    "test/skill-e2e-learn.test.ts": [
        "lib/services/plan.ts", "test/helpers/support-e2e-cases.ts",
        "test/helpers/agent-sdk-runner.ts",
        "skills/learn/**", "bin/parax-learning.ts", "bin/parax-slug.ts",
        "lib/services/decision-log.ts", "lib/file-write.ts",
        "lib/config/settings.ts", "lib/orchestrator/runtime-types.ts",
        "test/helpers/transcript-analysis.ts", "test/helpers/autoplan-dual-voice.ts",
        "test/helpers/command-file-operands.ts",
    ],

    // 支撑技能
    "test/skill-e2e-support-workflows.test.ts": [
        "test/helpers/transcript-analysis.ts",
        "skills/learn/**", "skills/upgrade/**", "skills/codex/**",
        "bin/parax-learning.ts", "bin/parax-upgrade-check.ts",
        "bin/parax-agent.ts", "lib/agents/codex.ts",
        "test/helpers/support-e2e-cases.ts", "test/helpers/fixture-dirs.ts", "test/helpers/command-file-operands.ts",
        "lib/platform/host-install.ts", "lib/config/settings.ts", "lib/safety/branch-guard.ts",
        "lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts", "lib/orchestrator/runtime-types.ts",
        "lib/platform/skill-routing-files.ts", "lib/platform/skill-routing-rules.ts",
        "bin/parax-config.ts", "bin/parax-slug.ts",
        "lib/services/decision-log.ts", "lib/file-write.ts",
    ],
};

// 这些配置、产物和测试夹具入口直接读写单库
const dbConsumers = [
    "lib/config/settings.ts", "lib/services/plan.ts", "bin/parax-config.ts", "bin/parax-review-log.ts",
    "bin/parax-design.ts", "bin/parax-evidence.ts", "test/helpers/complete-ship-fixture.ts",
];

// 按套件实际使用的入口和 Skill 层级补齐依赖
for (const [suite, patterns] of Object.entries(suiteDependencies)) {
    if (!patterns.includes("lib/**") && dbConsumers.some(path => patterns.includes(path))) {
        patterns.push("lib/db/**");
        if (!patterns.includes("lib/git-repo.ts")) {
            patterns.push("lib/git-repo.ts");
        }
    }
    if (patterns.includes("lib/services/decision-log.ts") || patterns.includes("bin/parax-learning.ts")) {
        patterns.push("lib/safety/prompt-injection.ts");
    }
    // QA 夹具从正文开始，未装入前言
    if (suite === "test/skill-e2e-qa.test.ts") {
        continue;
    }
    const tiers = Object.entries(SKILL_PREAMBLE_TIERS)
        .filter(([skill]) => patterns.includes(`skills/${skill}/**`))
        .map(([, tier]) => tier);
    if (tiers.includes(1) || tiers.includes(2)) {
        patterns.push("bin/parax-preamble-start.ts", "lib/platform/question-fallback.ts");
    }
    if (tiers.includes(2)) {
        patterns.push("bin/parax-context-recovery.ts");
    }
}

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

// 命令行调用和按需加载的菜单需要显式关联到实现文件
const serviceModules: Record<string, string[]> = {
    "bin/parax-config.ts": ["lib/config/store.ts", "lib/config/menu.ts"],
    "bin/parax-review-log.ts": ["lib/services/review-log.ts"],
    "bin/parax-plan-direction.ts": ["lib/services/plan-direction.ts"],
    "bin/parax-phase-tasks.ts": ["lib/services/phase-tasks.ts"],
    "bin/parax-learning.ts": ["lib/services/learning.ts"],
    "bin/parax-upgrade-check.ts": ["lib/platform/upgrade-check.ts"],
    "bin/parax-agy-safety.ts": ["lib/safety/agy-session.ts"],
    "lib/agents/codex.ts": ["lib/platform/skill-routing-files.ts", "lib/platform/skill-routing-rules.ts"],
    "lib/services/qa.ts": ["lib/services/qa-common.ts", "lib/services/qa-visual-comparison.ts"],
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

// 只沿套件源码的静态导入展开，手工登记的路径仍按原范围匹配
for (const [suite, patterns] of Object.entries(suiteDependencies)) {
    const files = new Set([suite]);
    for (const file of files) {
        for (const dependency of runtimeImports(file)) {
            // 安装入口共用的宿主构建脚本按各套件的登记选测
            if (file === "setup.ts" && dependency.startsWith("scripts/host-")) {
                continue;
            }
            // 安装入口只用目录枚举，文本生成器只取计划阶段常量，保留直接依赖即可
            if ((file === "setup.ts" && dependency === "scripts/gen-llms-txt.ts")
                || (file.startsWith("scripts/resolvers/") && dependency === "lib/services/plan.ts")) {
                patterns.push(dependency);
            } else {
                files.add(dependency);
            }
        }
    }
    files.delete(suite);
    const paths = [...patterns, ...files];
    const services = paths.flatMap(path => serviceModules[path] ?? []);
    suiteDependencies[suite] = [...new Set([...paths, ...services])];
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
