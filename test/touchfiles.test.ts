/**
 * @fileoverview 验证付费用例按改动选择的匹配规则与登记完整性
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, relative} from "node:path";
import {
    E2E_TOUCHFILES,
    GLOBAL_TOUCHFILES,
    getChangedFiles,
    matchGlob,
    selectTests,
} from "./helpers/touchfiles.ts";

const ROOT = join(import.meta.dir, "..");

describe("touchfile glob matching", () => {
    test("single star stays within a segment and double star crosses segments", () => {
        expect(matchGlob("skills/plan/SKILL.md", "skills/*/SKILL.md")).toBe(true);
        expect(matchGlob("skills/plan/sections/SKILL.md", "skills/*/SKILL.md")).toBe(false);
        expect(matchGlob("skills/plan/sections/a.md", "skills/plan/**")).toBe(true);
        expect(matchGlob("skills/plan/SKILL.md", "skills/**/SKILL.md")).toBe(true);
    });

    test("treats dots as literals", () => {
        expect(matchGlob("bin/parax-agent.ts", "bin/parax-agent.ts")).toBe(true);
        expect(
            matchGlob("bin/parax-agentXts", "bin/parax-agent.ts"),
            "Dot was treated as a wildcard",
        ).toBe(false);
    });

    test("anchors the entire path", () => {
        expect(matchGlob("other/skills/plan/SKILL.md", "skills/**")).toBe(false);
        expect(matchGlob("skills/plan/SKILL.md.tmpl", "skills/*/SKILL.md")).toBe(false);
    });
});

describe("paid test selection by changed files", () => {
    test("selects every test when a global dependency changes", () => {
        const result = selectTests(["test/helpers/session-runner.ts"]);
        expect(result.selected).toEqual(Object.keys(E2E_TOUCHFILES));
        expect(result.reason).toBe("global: test/helpers/session-runner.ts");
    });

    test("selects every suite for changes to shared setup, model reporting and evaluation storage", () => {
        for (const path of ["test-setup.ts", "test/helpers/model-reporting.ts", "test/helpers/eval-store.ts"]) {
            expect(selectTests([path]).selected, path).toEqual(Object.keys(E2E_TOUCHFILES));
        }
    });

    test("selects only tests driven by one Skill product", () => {
        const result = selectTests(["skills/ship/SKILL.md"]);
        expect(result.selected).toContain("test/skill-e2e-ship-mode-routing.test.ts");
        expect(result.selected).toContain("test/skill-e2e-auq-format.test.ts");
        expect(result.selected).not.toContain("test/skill-e2e-bdd.test.ts");
        expect(result.selected).not.toContain("test/skill-e2e-learning-consumption.test.ts");
        expect(result.reason).toBe("diff");
    });

    test("a paid file selects itself without a matching dependency", () => {
        const file = "test/skill-e2e-auq-format.test.ts";
        expect(selectTests([file]).selected).toEqual([file]);
    });

    test.each([
        ["no-plan-branches", "plan-case-fixture"],
        ["plan-common-mechanisms", "checkout-state"],
        ["plan-case-review-combinations", "checkout-state"],
        ["tdd-branches", "transcript-analysis"],
    ])("excludes %s when only the unused %s helper changes", (suite, helper) => {
        expect(selectTests([`test/helpers/${helper}.ts`]).selected).not.toContain(`test/skill-e2e-${suite}.test.ts`);
    });

    test("selects consumers of routing, formal Plans and review receipts", () => {
        for (const [suites, dependencies] of [
            [["auq-invocation"], ["case-review", "context-restore", "context-save", "learn", "autoplan", "codex", "implement", "plan-case-review", "plan-eng-review", "plan-review", "qa", "qa-only", "review", "ship", "plan-design-review"].map((skill) => `skills/${skill}/SKILL.md`)],
            [["auq-format"], ["plan", "plan-review", "review", "plan-eng-review", "plan-case-review", "autoplan", "implement"].map((skill) => `skills/${skill}/SKILL.md`)],
            [["exception-branches"], ["autoplan", "plan-review", "plan-design-review", "plan-eng-review", "plan-case-review", "implement", "review"].map((skill) => `skills/${skill}/SKILL.md`)],
            [["no-plan-branches"], ["skills/implement/SKILL.md"]],
            [["exception-branches"], ["test/helpers/plan-case-fixture.ts"]],
            [["exception-branches"], ["test/helpers/agent-sdk-runner.ts"]],
            [["design-continuation"], ["skills/plan-design-review/SKILL.md", "skills/plan-design-review/SKILL.md.tmpl", "lib/design/design-taste.ts"]],
            [["context-checkpoint"], ["skills/plan/SKILL.md"]],
            [["upgrade", "ship-release-steps", "ship-changelog-partial-recovery"], ["lib/services/version.ts"]],
            [["case-review"], ["skills/plan-case-review/SKILL.md"]],
            [["autoplan-chain", "main-workflows", "pipeline-gates", "no-plan-branches", "artifact-handoff", "plan-case-ledger-recovery"], ["lib/config/store.ts"]],
            [["plan-common-mechanisms"], ["lib/config/settings.ts"]],
            [["plan-design-review"], ["lib/services/todos.ts"]],
            [["carve-ab"], ["model-overlays/claude.md", "scripts/resolvers/gen-planning-voice-protocol.ts"]],
            [["carve-ab", "review-finding-floor"], ["test/helpers/review-finding-floor.ts", "test/helpers/command-file-operands.ts", "test/helpers/agent-sdk-runner.ts", "bin/parax-review-log.ts"]],
            [["carve-ab", "review-finding-floor", "auq-format", "planning-question-contract"], ["test/helpers/plan-case-fixture.ts", "lib/services/plan.ts", "bin/parax-plan.ts"]],
            [["planning-question-contract", "plan-confirmation-effects"], ["scripts/resolvers/gen-plan-question-format.ts"]],
            [["exception-branches", "auq-fallback"], ["lib/services/plan.ts"]],
            [[
                "autoplan-chain", "ship-subagent-steps", "main-workflows", "pipeline-gates", "artifact-handoff",
                "design-consultation", "autoplan-dual-voice", "review-dual-voice", "codex-planning-host",
                "plan-case-outside-review", "planning-voice-phases",
            ], ["lib/services/plan.ts"]],
            [["auq-fallback"], ["bin/parax-plan.ts"]],
            [["design-consultation", "design-shotgun", "tdd-branches"], ["test/helpers/command-file-operands.ts"]],
            [["review-finding-floor", "bdd", "tdd-entry", "tdd-branches"], ["test/helpers/llm-judge.ts"]],
            [["bdd", "tdd-entry", "tdd-branches"], ["test/helpers/agent-sdk-runner.ts"]],
            [["checklist-consumption"], ["scripts/resolvers/gen-review-parallel-checklists.ts", "bin/parax-checklist-stats.ts", "bin/parax-learning.ts"]],
            [["dynamic-generators", "ship-subagent-steps", "ship-complete"], ["scripts/resolvers/gen-review-completion-audit.ts"]],
            [["review-dual-voice", "ship-subagent-steps"], ["scripts/resolvers/gen-review-adversarial-step.ts", "scripts/resolvers/gen-planning-voice-protocol.ts"]],
            [["review-dual-voice"], ["scripts/resolvers/gen-base-branch-detect.ts", "lib/services/case.ts", "test/helpers/command-file-operands.ts"]],
            [["todos"], ["scripts/resolvers/gen-test-failure-triage.ts"]],
            [["pipeline-gates"], ["scripts/resolvers/gen-review-scope-drift.ts"]],
            [["dynamic-generators"], ["scripts/resolvers/gen-browser-capability-probe.ts", "scripts/resolvers/gen-design-review-lite.ts"]],
            [["plan-design-review", "design-consultation", "design-review-source", "design-review-lite", "autoplan-dual-voice", "plan-case-outside-review", "planning-voice-phases", "plan-common-mechanisms", "plan-review-interruption-recovery", "plan-case-review-combinations"], ["scripts/resolvers/gen-planning-voice-protocol.ts"]],
            [["dynamic-generators", "plan-review-interruption-recovery"], ["scripts/resolvers/gen-plan-review-requirement-clarification.ts"]],
            [["plan-review-interruption-recovery"], ["skills/plan/SKILL.md.tmpl", "skills/plan/sections/plan-writing.md.tmpl"]],
            [["plan-common-mechanisms"], ["scripts/resolvers/gen-plan-independent-review.ts", "scripts/resolvers/gen-prior-decisions.ts"]],
            [["plan-common-mechanisms", "plan-confirmation-effects"], ["bin/parax-decision.ts", "lib/services/decision-log.ts"]],
            [["dynamic-generators", "planning-voice-phases", "plan-review-interruption-recovery"], ["scripts/resolvers/gen-outside-voice.ts"]],
            [["plan-case-outside-review", "plan-case-review-combinations"], ["scripts/resolvers/gen-plan-case-adversarial-review.ts"]],
            [["qa"], ["lib/services/case.ts"]],
            [["ship-complete", "ship-interruption-recovery", "ship-ledger-recovery"], [
                "skills/qa-only/SKILL.md", "skills/qa/templates/qa-report-template.md", "skills/qa/references/issue-taxonomy.md",
            ]],
            [["autoplan-chain"], ["bin/parax-design.ts", "skills/plan-design-review/SKILL.md", "skills/plan-case-review/SKILL.md", "skills/bdd/SKILL.md", "bin/parax-phase-tasks.ts"]],
            [["qa", "autoplan-chain", "main-workflows", "pipeline-handoffs"], ["bin/parax-test-plan.ts", "lib/services/test-plan.ts"]],
            [["autoplan-chain"], ["skills/plan-design-review/SKILL.md.tmpl"]],
            [["routing"], ["skills/browse/SKILL.md.tmpl"]],
            [["design-review-lite"], ["lib/design/design-system.ts"]],
            [["auq-invocation", "review-finding-floor", "carve-ab", "main-workflows", "ship-subagent-steps"], ["test/helpers/transcript-analysis.ts"]],
            [["design-review-lite", "ship-release-steps"], ["bin/parax-evidence.ts"]],
            [["auq-format"], ["lib/safety/branch-guard.ts", "bin/parax-branch-guard.ts", "lib/config/settings.ts"]],
            [["auq-invocation", "routing"], ["lib/platform/skill-routing-rules.ts"]],
            [["codex-real"], ["scripts/resolvers/gen-base-branch-detect.ts", "bin/parax-base-branch.ts"]],
            [["auq-invocation", "routing", "codex-real"], ["scripts/resolvers/preamble/gen-routing-injection.ts"]],
            [["auq-invocation"], ["lib/platform/skill-routing-files.ts", "bin/parax-skill-routing.ts", "bin/parax-config.ts"]],
            [["auq-invocation"], ["bin/parax-preamble-start.ts", "lib/platform/question-fallback.ts"]],
        ] as const) {
            for (const path of dependencies) {
                const selected = selectTests([path]).selected;
                for (const suite of suites) {
                    expect(selected, path).toContain(`test/skill-e2e-${suite}.test.ts`);
                }
            }
        }
        expect(selectTests(["scripts/resolvers/gen-tasks-section.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-autoplan-chain.test.ts",
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-dynamic-generators.test.ts",
            "test/skill-e2e-pipeline-handoffs.test.ts",
            "test/skill-e2e-plan-design-review.test.ts",
            "test/skill-e2e-review-finding-floor.test.ts",
        ]);
        expect(selectTests(["scripts/resolvers/gen-plan-direction.ts"]).selected)
            .toEqual(["test/skill-e2e-carve-ab.test.ts", "test/skill-e2e-plan-review-interruption-recovery.test.ts"]);
        expect(selectTests(["scripts/resolvers/gen-plan-independent-review.ts"]).selected)
            .not.toContain("test/skill-e2e-planning-question-contract.test.ts");
        expect(selectTests(["skills/plan-design-review/sections/review-sections.md"]).selected)
            .not.toContain("test/skill-e2e-autoplan-chain.test.ts");
        for (const path of ["bin/parax-preamble-start.ts", "lib/platform/question-fallback.ts", "bin/parax-context-recovery.ts"]) {
            const {selected} = selectTests([path]);
            expect(selected).toContain("test/skill-e2e-context-checkpoint.test.ts");
            expect(selected).not.toContain("test/skill-e2e-qa.test.ts");
            for (const name of ["carve-ab", "design-continuation", "design-auq", "design-system-export", "learn", "no-plan-branches", "prerequisite-inline-plan", "review-finding-floor"]) {
                expect(selected, path).not.toContain(`test/skill-e2e-${name}.test.ts`);
            }
            expect(selected).not.toContain("test/skill-e2e-tdd-entry.test.ts");
        }
        for (const path of ["model-overlays/gpt.md", "scripts/resolvers/index.ts", "scripts/host-config.ts", "hosts/index.ts", "hosts/codex.ts"]) {
            const codexSuite = selectTests([path]);
            expect(codexSuite.reason).toBe("diff");
            expect(codexSuite.selected.sort()).toEqual([
                ...(["scripts/host-config.ts", "hosts/index.ts", "hosts/codex.ts"].includes(path) ? ["test/skill-e2e-auq-invocation.test.ts"] : []),
                ...(["scripts/resolvers/index.ts", "hosts/index.ts"].includes(path) ? ["test/skill-e2e-carve-ab.test.ts"] : []),
                ...(["scripts/host-config.ts", "hosts/codex.ts"].includes(path) ? ["test/skill-e2e-claude-recovery.test.ts"] : []),
                "test/skill-e2e-codex-planning-host.test.ts",
                "test/skill-e2e-codex-real.test.ts",
                "test/skill-e2e-design-consultation.test.ts",
                "test/skill-e2e-plan-design-review.test.ts",
                ...(["scripts/host-config.ts", "hosts/index.ts", "hosts/codex.ts"].includes(path) ? ["test/skill-e2e-upgrade.test.ts"] : []),
            ]);
        }
        expect(selectTests(["hosts/claude.ts"]).selected).toEqual([
            "test/skill-e2e-upgrade.test.ts", "test/skill-e2e-auq-invocation.test.ts", "test/skill-e2e-carve-ab.test.ts",
        ]);
        expect(selectTests(["lib/platform/codex-hooks.ts"]).selected).toContain("test/skill-e2e-codex-real.test.ts");
        for (const path of ["skills/plan/SKILL.md.tmpl", "bin/parax-plan.ts"]) {
            expect(selectTests([path]).selected).toContain("test/skill-e2e-codex-planning-host.test.ts");
        }
    });

    test.each(["scripts/gen-llms-txt.ts", "scripts/host-docs.ts"])("selects the exact setup and build consumers of %s", (path) => {
        const expected = [
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-codex-planning-host.test.ts",
            "test/skill-e2e-codex-real.test.ts",
            "test/skill-e2e-design-consultation.test.ts",
            "test/skill-e2e-plan-design-review.test.ts",
        ];
        if (path === "scripts/host-docs.ts") {
            expected.push("test/skill-e2e-careful-activation.test.ts", "test/skill-e2e-config.test.ts", "test/skill-e2e-routing.test.ts");
        }
        expect(selectTests([path]).selected.sort()).toEqual(expected.sort());
    });

    test("follows static runtime imports through helpers without expanding global or type-only imports", () => {
        const ship = "test/skill-e2e-ship-changelog-partial-recovery.test.ts";
        expect(selectTests(["test/helpers/claude-bin.ts"]).selected).toContain("test/skill-e2e-design-artifact-consumers.test.ts");
        for (const path of ["lib/services/case-shape.ts", "lib/services/case-visual-target.ts"]) {
            expect(selectTests([path]).selected, path).toContain("test/skill-e2e-case-review.test.ts");
        }
        const store = selectTests(["lib/config/store.ts"]).selected;
        expect(store).toContain(ship);
        expect(store).not.toContain("test/skill-e2e-design-auq.test.ts");
        expect(selectTests(["lib/config/menu.ts"]).selected).not.toContain(ship);
    });

    test("selects workflows for services behind registered commands and QA", () => {
        for (const [suite, paths] of [
            ["auq-fallback", ["lib/config/store.ts", "lib/config/menu.ts"]],
            ["case-review", ["lib/services/review-log.ts", "bin/parax-phase-tasks.ts", "bin/parax-decision.ts", "bin/parax-learning.ts"]],
            ["context-checkpoint", ["lib/services/decision-log.ts", "lib/services/learning.ts", "lib/services/plan-direction.ts", "lib/services/review-log.ts"]],
            ["carve-ab", ["bin/parax-base-branch.ts", "bin/parax-decision.ts", "bin/parax-todos.ts", "lib/services/decision-log.ts", "lib/services/todos.ts"]],
            ["learning-consumption", ["bin/parax-plan-direction.ts", "lib/services/plan-direction.ts"]],
            ["plan-common-mechanisms", ["lib/services/plan.ts"]],
            ["ship-changelog-coverage", ["test/helpers/agent-sdk-runner.ts"]],
            ["ship-release-steps", ["lib/services/todos.ts", "lib/services/decision-log.ts", "scripts/resolvers/gen-todos-policy.ts"]],
            ["qa", ["bin/parax-case-validate.ts", "lib/services/todos.ts"]],
            ["autoplan-dual-voice", ["lib/services/plan-restore.ts", "bin/parax-base-branch.ts", "skills/bdd/SKILL.md"]],
            ["prerequisite-inline-plan", ["bin/parax-spec-review.ts", "lib/services/decision-log.ts", "lib/services/todos.ts"]],
            ["design-artifact-consumers", ["lib/design/design-pretext.ts", "scripts/resolvers/gen-design-system-policy.ts"]],
            ["design-html", ["assets/pretext/pretext.js", "bin/parax-plan-direction.ts", "lib/browser/browser-manager.ts"]],
            ["design-html-preview", ["lib/design/design-finalized.ts"]],
            ["design-consultation", ["test/helpers/generated-host-products.ts", "lib/design/design-board.ts", "package.json"]],
            ["design-auq", ["scripts/resolvers/gen-design-html-policy.ts", "scripts/resolvers/gen-design-review-policy.ts"]],
            ["review-finding-floor", ["bin/parax-spec-review.ts", "lib/services/test-plan.ts", "scripts/resolvers/gen-outside-voice.ts"]],
            ["review-interruption-recovery", ["scripts/resolvers/gen-review-adversarial-step.ts"]],
            ["plan-review-interruption-recovery", ["scripts/resolvers/gen-plan-independent-review.ts", "PARAX.md"]],
            ["todos", ["lib/services/phase-tasks.ts"]],
            ["design-consultation", ["lib/services/learning.ts"]],
            ["upgrade", ["lib/platform/upgrade-check.ts"]],
            ["qa", ["lib/services/qa-common.ts", "lib/services/qa-visual-comparison.ts"]],
        ] as const) {
            for (const path of paths) {
                expect(selectTests([path]).selected, path).toContain(`test/skill-e2e-${suite}.test.ts`);
            }
        }
    });

    test("selects only the five Ship transcript consumers", () => {
        const selected = selectTests(["test/helpers/ship-transcript.ts"]).selected;
        expect(selected.sort()).toEqual([
            "pipeline-handoffs", "ship-complete", "ship-interruption-recovery", "ship-ledger-recovery",
            "ship-mode-routing",
        ].map((name) => `test/skill-e2e-${name}.test.ts`));
        expect(selected).not.toContain("test/skill-e2e-ship-subagent-steps.test.ts");
    });

    test("keeps QA on shared transcript analysis and drops the four detached suites", () => {
        const selected = selectTests(["test/helpers/transcript-analysis.ts"]).selected;
        expect(selected).toContain("test/skill-e2e-qa.test.ts");
        for (const name of ["case-review", "design-review-lite", "ship-ledger-recovery", "planning-question-contract"]) {
            expect(selected).not.toContain(`test/skill-e2e-${name}.test.ts`);
        }
    });

    test("selects Plan Review recovery for checkout and finalization changes but not Ship steps", () => {
        const suite = "test/skill-e2e-plan-review-interruption-recovery.test.ts";
        expect(selectTests(["test/helpers/checkout-state.ts"]).selected).toContain(suite);
        expect(selectTests(["test/helpers/e2e-finalization.ts"]).selected).toContain(suite);
        expect(selectTests(["test/helpers/ship-outward.ts"]).selected).not.toContain(suite);
    });

    test("selects the direct consumers of each learning generator", () => {
        expect(selectTests(["scripts/resolvers/gen-capture-learnings.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-design-shotgun.test.ts",
            "test/skill-e2e-dynamic-generators.test.ts",
            "test/skill-e2e-plan-design-review.test.ts",
        ]);
        expect(selectTests(["scripts/resolvers/gen-prior-learnings.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-design-shotgun.test.ts",
            "test/skill-e2e-dynamic-generators.test.ts",
            "test/skill-e2e-learning-consumption.test.ts",
            "test/skill-e2e-plan-common-mechanisms.test.ts",
        ]);
    });

    test("selects every suite that depends on Plan selection", () => {
        expect(selectTests(["scripts/resolvers/gen-plan-selection-policy.ts"]).selected.sort()).toEqual([
            "artifact-handoff", "auq-fallback", "auq-format", "autoplan-chain", "autoplan-dual-voice", "carve-ab",
            "checklist-consumption", "design-artifact-consumers", "design-shotgun", "dynamic-generators", "exception-branches", "learning-consumption",
            "no-plan-branches", "pipeline-gates", "pipeline-handoffs", "plan-case-ledger-recovery",
            "plan-case-outside-review", "prerequisite-inline-plan", "review-dual-voice",
            "ship-complete", "ship-interruption-recovery", "ship-ledger-recovery", "ship-mode-routing", "ship-subagent-steps",
        ].map((suite) => `test/skill-e2e-${suite}.test.ts`));
    });

    test("selects the five suites that consume Plan fields", () => {
        expect(selectTests(["scripts/resolvers/gen-plan-sections.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-codex-planning-host.test.ts",
            "test/skill-e2e-learning-consumption.test.ts",
            "test/skill-e2e-pipeline-handoffs.test.ts",
            "test/skill-e2e-plan-review-interruption-recovery.test.ts",
            "test/skill-e2e-prerequisite-inline-plan.test.ts",
        ]);
    });

    test("selects only the three suites that consume the prerequisite Plan offer", () => {
        expect(selectTests(["scripts/resolvers/gen-benefits-from.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-dynamic-generators.test.ts",
            "test/skill-e2e-exception-branches.test.ts",
            "test/skill-e2e-prerequisite-inline-plan.test.ts",
        ]);
    });

    test("selects section-loading suites when the resolver changes", () => {
        expect(selectTests(["scripts/resolvers/gen-sections.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-codex-planning-host.test.ts",
            "test/skill-e2e-codex-real.test.ts",
            "test/skill-e2e-ship-section-loading.test.ts",
        ]);
    });

    test("selects only the two Ship audit suites when the subagent protocol changes", () => {
        expect(selectTests(["scripts/resolvers/gen-ship-subagent-protocol.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-ship-section-loading.test.ts",
            "test/skill-e2e-ship-subagent-steps.test.ts",
        ]);
    });

    test("selects question-format consumers and their own dependencies", () => {
        expect(selectTests(["scripts/resolvers/preamble/gen-ask-user-format.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-auq-fallback.test.ts",
            "test/skill-e2e-auq-format.test.ts",
            "test/skill-e2e-auq-invocation.test.ts",
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-design-auq.test.ts",
            "test/skill-e2e-dynamic-gen-ask-user-format.test.ts",
        ]);
        for (const helper of ["agent-sdk-runner", "claude-bin"]) {
            expect(selectTests([`test/helpers/${helper}.ts`]).selected).toContain("test/skill-e2e-auq-format.test.ts");
        }
        expect(selectTests(["skills/plan-case-review/SKILL.md"]).selected).not.toContain("test/skill-e2e-auq-fallback.test.ts");
    });

    test("selects only suites that consume the preamble startup block", () => {
        expect(selectTests(["scripts/resolvers/preamble/gen-preamble-bash.ts"]).selected.sort()).toEqual([
            "auq-invocation", "autoplan-interruption-recovery", "carve-ab", "case-review", "checklist-consumption", "codex-real",
            "implement-interruption-recovery", "main-workflows", "pipeline-handoffs", "plan-case-review-combinations",
            "review-interruption-recovery", "ship-complete", "ship-interruption-recovery", "ship-ledger-recovery",
            "ship-mode-routing",
        ].map((suite) => `test/skill-e2e-${suite}.test.ts`));
    });

    test("selects only suites that consume plan mode", () => {
        expect(selectTests(["scripts/resolvers/preamble/gen-plan-mode.ts"]).selected.sort()).toEqual([
            "test/skill-e2e-carve-ab.test.ts",
            "test/skill-e2e-codex-planning-host.test.ts",
            "test/skill-e2e-codex-real.test.ts",
            "test/skill-e2e-design-consultation.test.ts",
            "test/skill-e2e-pipeline-handoffs.test.ts",
            "test/skill-e2e-plan-design-review.test.ts",
            "test/skill-e2e-ship-mode-routing.test.ts",
        ]);
    });

    test("selects every suite that imports the artifact handoff helper", () => {
        expect(selectTests(["test/helpers/artifact-handoff.ts"]).selected.sort()).toEqual([
            "artifact-handoff", "autoplan-chain", "autoplan-dual-voice", "autoplan-interruption-recovery",
            "checklist-consumption", "learning-consumption", "main-workflows", "pipeline-gates", "pipeline-handoffs",
            "plan-case-ledger-recovery", "plan-case-outside-review", "plan-case-review-combinations", "plan-confirmation-effects",
            "plan-design-review", "plan-review-interruption-recovery", "planning-voice-phases", "review-dual-voice",
            "review-interruption-recovery", "ship-release-steps", "ship-section-loading",
        ].map((name) => `test/skill-e2e-${name}.test.ts`));
    });

    test("keeps CASE and Plan fixture dependencies separate from handoff imports", () => {
        const suites = [
            "test/skill-e2e-artifact-handoff.test.ts",
            "test/skill-e2e-learning-consumption.test.ts",
            "test/skill-e2e-main-workflows.test.ts",
            "test/skill-e2e-pipeline-gates.test.ts",
            "test/skill-e2e-pipeline-handoffs.test.ts",
        ];
        const selected = selectTests(["lib/services/case.ts"]).selected;
        expect(selected).toContain("test/skill-e2e-autoplan-chain.test.ts");
        expect(selected).toContain("test/skill-e2e-plan-case-outside-review.test.ts");
        for (const suite of suites) {
            expect(selected).toContain(suite);
        }
        expect(selectTests(["test/helpers/plan-case-fixture.ts"]).selected)
            .toContain("test/skill-e2e-design-artifact-consumers.test.ts");
    });

    test("selects design stages through their actual helpers", () => {
        const entries = ["plan-design-review", "design-consultation", "design-shotgun"]
            .map((name) => `test/skill-e2e-${name}.test.ts`);
        expect(selectTests(["test/helpers/design-e2e-stage.ts"]).selected.sort()).toEqual([
            ...entries,
            "test/skill-e2e-design-artifact-consumers.test.ts",
            "test/skill-e2e-design-continuation.test.ts",
            "test/skill-e2e-design-html.test.ts",
            "test/skill-e2e-design-review-intake.test.ts",
            "test/skill-e2e-design-review-observation.test.ts",
            "test/skill-e2e-design-review-source.test.ts",
            "test/skill-e2e-design-system-export.test.ts",
        ].sort());
        for (const helper of ["llm-judge", "agent-sdk-runner", "autoplan-dual-voice"]) {
            const selected = selectTests([`test/helpers/${helper}.ts`]).selected;
            for (const entry of entries) {
                expect(selected).toContain(entry);
            }
        }
    });

    test("selects HTML source decisions and design review stages through their dependencies", () => {
        const html = "test/skill-e2e-design-html.test.ts";
        expect(selectTests([html]).selected).toEqual([html]);
        for (const [file, dependencies] of [
            ["test/skill-e2e-design-html-preview.test.ts", ["scripts/resolvers/gen-browser-capability-probe.ts"]],
            ["test/skill-e2e-design-html-finalized.test.ts", ["lib/browser/browser-chromium.ts", "bin/parax-browser.ts",
                "scripts/resolvers/gen-browser-capability-probe.ts"]],
            ["test/skill-e2e-design-review-observation.test.ts", ["test/helpers/design-html-e2e-fixture.ts",
                "scripts/resolvers/gen-browser-capability-probe.ts"]],
            ["test/skill-e2e-design-review-baseline.test.ts", ["test/helpers/design-html-e2e-fixture.ts"]],
            ["test/skill-e2e-design-html-sources.test.ts", [
                "skills/design-html/sections/source-and-generation.md", "lib/design/design-records.ts",
                "lib/services/plan.ts", "test/helpers/design-plan-e2e-fixture.ts",
            ]],
            ["test/skill-e2e-design-review-intake.test.ts", [
                "skills/design-review/sections/intake-and-browser.md", "scripts/resolvers/gen-design-review-policy.ts",
                "scripts/resolvers/gen-browser-capability-probe.ts",
                "lib/browser/browser-manager.ts", "test/helpers/design-review-e2e-fixture.ts",
                "test/helpers/design-html-e2e-fixture.ts",
            ]],
            ["test/skill-e2e-design-review-outcomes.test.ts", [
                "skills/design-review/sections/audit-and-fix.md", "lib/design/design-audit.ts",
                "lib/browser/browser-manager.ts", "test/helpers/design-review-e2e-fixture.ts",
            ]],
        ] as const) {
            expect(selectTests([file]).selected).toEqual([file]);
            for (const dependency of dependencies) {
                expect(selectTests([dependency]).selected).toContain(file);
            }
        }
    });

    test("selects checkpoint E2E through its runtime dependencies and own test file", () => {
        const file = "test/skill-e2e-context-checkpoint.test.ts";
        for (const dependency of [
            "bin/parax-context-checkpoint.ts", "bin/parax-slug.ts",
            "lib/services/context-checkpoint.ts", "lib/file-write.ts", "lib/config/settings.ts", "test/helpers/command-file-operands.ts", file,
        ]) {
            const result = selectTests([dependency]);
            expect(result.selected).toContain(file);
            expect(result.reason).toBe("diff");
        }
        expect(selectTests([file]).selected).toEqual([file]);
    });

    test("selects both config hosts for shared inputs and only the changed host suite for its own file", () => {
        const claude = "test/skill-e2e-config.test.ts";
        const codex = "test/skill-e2e-codex-real.test.ts";
        for (const dependency of ["skills/config/SKILL.md.tmpl", "skills/config/SKILL.md", "bin/parax-config.ts",
            "bin/parax-branch-guard.ts", "lib/safety/branch-guard.ts", "lib/config/settings.ts",
            "lib/file-write.ts", "scripts/host-docs.ts"]) {
            const selected = selectTests([dependency]);
            expect(selected.reason).toBe("diff");
            expect(selected.selected).toContain(claude);
            expect(selected.selected).toContain(codex);
        }
        expect(selectTests(["bin/parax-slug.ts"]).selected).toContain(codex);
        expect(selectTests(["setup.ts"]).selected).toEqual([codex]);
        for (const file of [claude, codex]) {
            expect(selectTests([file]).selected).toEqual([file]);
        }
        expect(selectTests(["test/helpers/agent-sdk-runner.ts"]).selected).toContain(claude);
        expect(selectTests(["test/helpers/agent-sdk-runner.ts"]).selected).not.toContain(codex);
    });

    test("selects Learn E2E through its runtime dependencies and own test file", () => {
        const file = "test/skill-e2e-learn.test.ts";
        for (const dependency of [
            "skills/learn/SKILL.md.tmpl", "skills/learn/SKILL.md",
            "bin/parax-learning.ts", "lib/services/learning.ts",
            "test/helpers/transcript-analysis.ts", "test/helpers/autoplan-dual-voice.ts", file,
        ]) {
            const result = selectTests([dependency]);
            expect(result.selected).toContain(file);
            expect(result.reason).toBe("diff");
        }
        expect(selectTests([file]).selected).toEqual([file]);
    });

    test("selects learning, Codex and upgrade suites for changes to their runtime dependencies", () => {
        for (const [suite, paths] of [
            ["learning-consumption", ["lib/services/decision-log.ts", "lib/file-write.ts"]],
            ["codex-continuity", ["lib/config/settings.ts", "lib/file-write.ts"]],
            ["codex-real", ["lib/services/decision-log.ts"]],
            ["upgrade", ["scripts/models.ts", "bin/parax-config.ts", "lib/file-write.ts", "lib/config/settings.ts", "lib/safety/branch-guard.ts",
                "lib/browser/browser-state.ts", "lib/platform/process.ts", "lib/agents/claude.ts", "hosts/agy.ts"]],
        ] as const) {
            for (const path of paths) {
                expect(selectTests([path]).selected, path).toContain(`test/skill-e2e-${suite}.test.ts`);
            }
        }
    });

    test("selects runtime consumers for each changed dependency without a global match", () => {
        const seeded = ["auq-fallback", "carve-ab", "learning-consumption", "exception-branches"];
        const codex = ["codex-real", "codex-continuity", "support-workflows"];
        const agents = ["config", "upgrade", "auq-format", "auq-invocation", ...seeded, ...codex];
        for (const [suites, paths] of [
            [["artifact-handoff", "main-workflows", "pipeline-gates", "pipeline-handoffs"], ["bin/parax-branch-guard.ts", "bin/parax-config.ts", "bin/parax-base-branch.ts"]],
            [["artifact-handoff", "carve-ab", "main-workflows", "pipeline-handoffs"], ["bin/parax-phase-tasks.ts"]],
            [["main-workflows", "pipeline-handoffs", "autoplan-chain"], ["bin/parax-plan-restore.ts", "lib/services/plan-restore.ts"]],
            [["plan-design-review", "design-shotgun", "carve-ab", "plan-case-outside-review"], ["bin/parax-learning.ts", "lib/services/learning.ts", "lib/safety/prompt-injection.ts"]],
            [["carve-ab", "review-finding-floor", "plan-common-mechanisms", "ship-release-steps", "design-review-lite",
                "ship-section-loading", "pipeline-handoffs"], ["lib/safety/sensitive-scan.ts", "lib/safety/sensitive-patterns.ts"]],
            [["checklist-consumption", "review-dual-voice"], ["bin/parax-branch-guard.ts", "bin/parax-review-log.ts"]],
            [["codex-recovery", "codex-real", "support-workflows"], ["lib/agents/claude.ts", "lib/agents/agy.ts", "lib/image-metadata.ts"]],
            [["codex-real"], ["hooks/codex/recovery-hook.ts", "lib/recovery/codex-recovery.ts", "scripts/pack-release.ts", "lib/platform/host-install.ts"]],
            [["design-review-source", "design-review-lite", "review-dual-voice"], ["lib/agents/codex.ts"]],
            [agents, ["lib/agents/catalog.ts", "lib/agents/driver.ts", "lib/agents/routes.ts"]],
            [[...agents, "context-checkpoint", "careful-activation", "claude-recovery", "learn"], ["lib/orchestrator/runtime-types.ts"]],
            [[...seeded, "auq-invocation", "careful-activation", "claude-recovery", "learn"], ["lib/config/settings.ts"]],
            [[
                "plan-design-review", "design-consultation", "design-shotgun", "design-html", "design-html-sources",
                "design-review-observation", "autoplan-chain", "autoplan-dual-voice", "review-dual-voice",
                "checklist-consumption", "codex-planning-host", "main-workflows", "pipeline-gates", "no-plan-branches",
                "artifact-handoff", "pipeline-handoffs", "plan-case-outside-review", "planning-voice-phases",
            ], ["lib/config/settings.ts"]],
            [[
                "case-review", "upgrade", "plan-design-review", "todos", "design-review-lite", "design-consultation",
                "design-html-sources", "design-html-framework", "design-system-export", "design-html-preview",
                "design-html-finalized", "design-review-intake", "design-review-observation", "design-review-audit",
                "design-review-baseline", "design-review-source", "design-review-fix", "design-review-outcomes",
                "design-review-handoff", "qa", "autoplan-chain", "review-finding-floor", "checklist-consumption",
                "carve-ab", "codex-planning-host", "learning-consumption", "main-workflows", "pipeline-gates",
                "artifact-handoff", "pipeline-handoffs", "plan-case-ledger-recovery", "ship-subagent-steps",
                "context-checkpoint", "plan-case-outside-review", "plan-common-mechanisms", "plan-confirmation-effects",
                "planning-voice-phases",
            ], ["lib/git-repo.ts"]],
            [["config", "careful-activation", "ship-release-steps"], ["lib/git-repo.ts"]],
            [["codex-real", "learning-consumption", "context-checkpoint", "plan-common-mechanisms", "plan-confirmation-effects",
                "learn", "support-workflows", "design-consultation", "checklist-consumption", "ship-subagent-steps"], ["lib/safety/prompt-injection.ts"]],
            [["codex-recovery", "ship-section-loading"], ["bin/parax-slug.ts", "lib/config/settings.ts"]],
            [[...seeded, "auq-invocation", "careful-activation"], ["lib/safety/branch-guard.ts"]],
            [codex, ["bin/parax-agent.ts", "lib/agents/codex.ts"]],
            [["design-shotgun", "design-consultation"], ["lib/agents/codex.ts"]],
            [[
                "codex-recovery", "review-dual-voice", "plan-design-review", "design-consultation",
                "design-review-lite", "design-review-source", "autoplan-dual-voice",
                "plan-case-outside-review", "plan-common-mechanisms", "planning-voice-phases",
            ], ["bin/parax-agent.ts"]],
            [[...agents, "careful-activation", "claude-recovery", "learn", "qa", "plan-design-review", "review-dual-voice",
                "design-consultation", "context-checkpoint", "ship-release-steps", "design-review-handoff", "ship-changelog-partial-recovery"], ["lib/db/connection.ts", "lib/db/schema.ts"]],
            [["codex-real"], ["lib/safety/freeze.ts", "hooks/codex/safety-hook", "hooks/codex/safety-hook.ts"]],
            [["careful-activation"], ["hooks/claude/careful-hook", "hooks/claude/careful-hook.ts"]],
            [["claude-recovery"], ["hooks/claude/recovery-hook", "hooks/claude/recovery-hook.ts"]],
            [["claude-recovery"], ["lib/recovery/recovery.ts", "lib/file-write.ts"]],
            [[...codex, "design-consultation", "design-shotgun"], ["lib/platform/skill-routing-files.ts", "lib/platform/skill-routing-rules.ts"]],
        ] as const) {
            for (const path of paths) {
                const {selected, reason} = selectTests([path]);
                expect(reason, path).toBe("diff");
                for (const suite of suites) {
                    expect(selected, path).toContain(`test/skill-e2e-${suite}.test.ts`);
                }
            }
        }
        const config = selectTests(["bin/parax-config.ts"]);
        expect(config.reason).toBe("diff");
        for (const suite of ["auq-format", ...seeded, "support-workflows"]) {
            expect(config.selected).toContain(`test/skill-e2e-${suite}.test.ts`);
        }
        expect(config.selected).not.toContain("test/skill-e2e-codex-continuity.test.ts");
    });

    test("excludes unrelated commands, sections and type-only dependencies", () => {
        for (const [path, suites] of [
            ["test/helpers/auq-capture.ts", ["config", "plan-design-review", "todos", "design-auq", "plan-common-mechanisms", "plan-confirmation-effects"]],
            ["test/helpers/generated-host-products.ts", ["codex-planning-host"]],
            ["test/helpers/agent-sdk-runner.ts", ["no-plan-branches"]],
            ["skills/plan/SKILL.md", ["no-plan-branches", "exception-branches", "main-workflows", "planning-voice-phases"]],
            ["skills/design-review/sections/intake-and-browser.md", ["design-system-export"]],
            ["skills/autoplan/SKILL.md", ["plan-case-outside-review"]],
            ["bin/parax-context-recovery.ts", ["dynamic-generators", "auq-invocation"]],
            ["bin/parax-config.ts", ["codex-recovery"]],
            ["bin/parax-case-validate.ts", ["planning-voice-phases", "review-dual-voice", "checklist-consumption"]],
            ["bin/parax-decision.ts", ["context-checkpoint"]],
            ["lib/safety/sensitive-scan.ts", ["context-checkpoint"]],
            ["bin/parax-slug.ts", ["no-plan-branches", "auq-fallback", "codex-continuity", "config", "upgrade", "learn"]],
            ["lib/browser/browser-manager.ts", ["codex-recovery", "prerequisite-inline-plan", "upgrade"]],
            ["lib/services/plan.ts", ["learn", "codex-real"]],
            ["scripts/resolvers/gen-design-runtime.ts", ["design-html"]],
            ["scripts/resolvers/gen-design-review-policy.ts", ["design-review-lite"]],
        ] as const) {
            const {selected} = selectTests([path]);
            for (const suite of suites) {
                expect(selected, path).not.toContain(`test/skill-e2e-${suite}.test.ts`);
            }
        }
    });

    test("database changes leave text-only scenarios out of the selection", () => {
        const {selected} = selectTests(["lib/db/records.ts"]);
        expect(selected).not.toContain("test/skill-e2e-dynamic-generators.test.ts");
        expect(selected).not.toContain("test/skill-e2e-design-auq.test.ts");
    });

    test("selects support workflows through shared runtime dependencies and their own test file", () => {
        const file = "test/skill-e2e-support-workflows.test.ts";
        for (const dependency of ["bin/parax-slug.ts", "lib/services/decision-log.ts", "lib/file-write.ts", "test/helpers/fixture-dirs.ts",
            "test/helpers/command-file-operands.ts", "lib/platform/host-install.ts", "lib/config/settings.ts", "lib/safety/branch-guard.ts", file]) {
            expect(selectTests([dependency]).selected).toContain(file);
        }
    });

    test("selects no tests for an unrelated file", () => {
        const result = selectTests(["README.md"]);
        expect(result.selected).toEqual([]);
    });

    test("selects no tests for an empty change list", () => {
        expect(selectTests([]).selected).toEqual([]);
    });
});

describe("paid test registry completeness", () => {
    test("registers every paid test file on disk", () => {
        const onDisk = readdirSync(join(ROOT, "test"))
            .filter((file) => file.startsWith("skill-e2e-") && file.endsWith(".test.ts"))
            .map((file) => `test/${file}`)
            .sort();
        const registered = Object.keys(E2E_TOUCHFILES).sort();
        const missing = onDisk.filter((file) => !registered.includes(file));
        const stale = registered.filter((file) => !onDisk.includes(file));
        expect(onDisk).toHaveLength(80);
        expect(missing, "Paid test files are missing from the touchfile registry").toEqual([]);
        expect(stale, "Touchfile registry entries do not exist on disk").toEqual([]);
    });

    test("selects each paid suite for all its direct local runtime imports", () => {
        const scanner = new Bun.Transpiler({loader: "ts"});
        const missing: string[] = [];
        for (const suite of Object.keys(E2E_TOUCHFILES)) {
            const source = readFileSync(join(ROOT, suite), "utf8");
            for (const {path} of scanner.scanImports(source)) {
                if (!path.startsWith(".")) {
                    continue;
                }
                const dependency = relative(ROOT, Bun.resolveSync(path, import.meta.dir)).replaceAll("\\", "/");
                if (!selectTests([dependency]).selected.includes(suite)) {
                    missing.push(`${suite}: ${dependency}`);
                }
            }
        }
        expect(missing).toEqual([]);
    });

    test("selects consumers of CLI paths embedded in paid workflows", () => {
        for (const [command, suites] of [
            ["branch-guard", ["exception-branches"]],
            ["phase-tasks", ["plan-case-ledger-recovery"]],
            ["plan", ["plan-confirmation-effects", "qa"]], ["todos", ["plan-design-review", "design-review-handoff"]],
            ["learning", ["design-consultation"]], ["browser", ["design-consultation", "design-html", "design-review"]],
            ["version-bump", ["ship-release-steps"]], ["next-version", ["ship-release-steps"]],
        ] as const) {
            const path = `bin/parax-${command}.ts`;
            for (const suite of suites) {
                expect(selectTests([path]).selected, path).toContain(`test/skill-e2e-${suite}.test.ts`);
            }
        }
    });

    test("requires patterns for every suite and files for all literal dependencies", () => {
        for (const [name, patterns] of Object.entries(E2E_TOUCHFILES)) {
            for (const path of patterns.filter((pattern) => !pattern.includes("*"))) {
                expect(existsSync(join(ROOT, path)), `${name}: ${path}`).toBe(true);
            }
            expect(patterns.length, `${name} has no dependency patterns`).toBeGreaterThan(0);
        }
        for (const pattern of GLOBAL_TOUCHFILES) {
            if (pattern.includes("*")) {
                continue;
            }
            expect(existsSync(join(ROOT, pattern)), `Global dependency does not exist: ${pattern}`).toBe(true);
        }
    });
});

describe("paid test naming contract", () => {
    test("requires every skill-e2e file to declare a paid evaluation switch", () => {
        const withoutSwitch = readdirSync(join(ROOT, "test"))
            .filter((file) => file.startsWith("skill-e2e-") && file.endsWith(".test.ts"))
            .filter((file) => !readFileSync(join(ROOT, "test", file), "utf8")
                .includes("evalsEnabled("));
        expect(
            withoutSwitch,
            "A skill-e2e file has no paid evaluation switch",
        ).toEqual([]);
    });
});

describe("base reference and change list", () => {
    /**
     * 在临时仓库中准备改动
     * @param cwd 临时仓库目录
     * @param args Git 参数
     */
    function git(cwd: string, ...args: string[]): void {
        execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args], {cwd});
    }

    test("keeps the source suite selected for staged and committed cross-directory renames", () => {
        const cwd = mkdtempSync(join(tmpdir(), "parax-select-rename-"));
        const source = "scripts/resolvers/gen-plan-direction.ts";
        const target = "docs/direction.ts";
        try {
            git(cwd, "init", "-q");
            git(cwd, "config", "diff.renames", "true");
            mkdirSync(join(cwd, "scripts/resolvers"), {recursive: true});
            mkdirSync(join(cwd, "docs"));
            writeFileSync(join(cwd, source), "direction");
            git(cwd, "add", source);
            git(cwd, "commit", "-qm", "base");
            git(cwd, "mv", source, target);
            expect(getChangedFiles("HEAD", cwd)?.sort()).toEqual([target, source]);

            git(cwd, "commit", "-qm", "move");
            const changed = getChangedFiles("HEAD~1", cwd);
            expect(changed?.sort()).toEqual([target, source]);
            expect(selectTests(changed!).selected).toEqual(["test/skill-e2e-carve-ab.test.ts", "test/skill-e2e-plan-review-interruption-recovery.test.ts"]);
        } finally {
            rmSync(cwd, {recursive: true, force: true});
        }
    });

    test("combines committed, staged, unstaged and untracked paths without duplicates", () => {
        const cwd = mkdtempSync(join(tmpdir(), "parax-select-git-"));
        try {
            git(cwd, "init", "-q");
            writeFileSync(join(cwd, "tracked.txt"), "base");
            git(cwd, "add", "tracked.txt");
            git(cwd, "commit", "-qm", "base");
            expect(getChangedFiles("HEAD", cwd)).toEqual([]);
            expect(getChangedFiles("definitely-not-a-ref-xyz", cwd)).toBeNull();

            writeFileSync(join(cwd, "committed.txt"), "committed");
            writeFileSync(join(cwd, "shared.txt"), "committed");
            git(cwd, "add", "committed.txt", "shared.txt");
            git(cwd, "commit", "-qm", "change");
            writeFileSync(join(cwd, "staged.txt"), "staged");
            git(cwd, "add", "staged.txt");
            writeFileSync(join(cwd, "tracked.txt"), "unstaged");
            writeFileSync(join(cwd, "shared.txt"), "also unstaged");
            writeFileSync(join(cwd, "新 file.txt"), "untracked");
            expect(getChangedFiles("HEAD~1", cwd)?.sort()).toEqual([
                "committed.txt", "shared.txt", "staged.txt", "tracked.txt", "新 file.txt",
            ]);
        } finally {
            rmSync(cwd, {recursive: true, force: true});
        }
    });
});
