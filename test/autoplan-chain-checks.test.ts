/**
 * @fileoverview 验证 Autoplan 阶段、台账、恢复和固定夹具合同
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    AUTOPLAN_CHAIN_CONTRACT,
    AUTOPLAN_CHAIN_FIXTURE_GUARDS,
    AUTOPLAN_CHAIN_PLAN,
    autoplanChainFixtureGaps,
} from "./fixtures/autoplan-chain.ts";
import {
    autoplanLedgerComplete,
    chainExitCanProceed,
    ledgerWriteInvocations,
    readAutoplanLedgerRecords,
    sameMessageToolGroups,
} from "./helpers/autoplan-chain.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {phaseMarkerObserver} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const E2E_FILE = join(import.meta.dir, "skill-e2e-autoplan-chain.test.ts");
const DUAL_VOICE_E2E_FILE = join(
    import.meta.dir,
    "skill-e2e-autoplan-dual-voice.test.ts",
);
const RECOVERY_E2E_FILE = join(
    import.meta.dir,
    "skill-e2e-autoplan-interruption-recovery.test.ts",
);

/**
 * 检查恢复场景是否遵守 Autoplan 边界
 * @param source 恢复场景源码
 * @returns 合同问题
 */
function recoveryScenarioProblems(source: string): string[] {
    const problems: string[] = [];
    if (!source.includes("stopAfterPhase: 2 | 4")) {
        problems.push("recovery does not stop on the real Phase 2 and Phase 4 markers");
    }
    if (!source.includes("return markers.seen(stopAfterPhase);")) {
        problems.push("recovery stop condition does not consume phase markers");
    }
    if (!source.includes('runAutoplan(scene, "autoplan-rerun-after-phase-2", 4)')) {
        problems.push("recovery rerun does not reach the final approval marker");
    }
    if (!source.includes("Complete only the invoked /autoplan workflow")) {
        problems.push("recovery prompt does not stop at the invoked Autoplan boundary");
    }
    if (/then plan-case in the documented order/i.test(source)) {
        problems.push("recovery prompt runs plan-case inside Autoplan");
    }
    if (!source.includes("expect(extractCaseReport(finalPlan)).toBeNull();")) {
        problems.push("recovery does not prove that Autoplan leaves CASE unpublished");
    }
    if (!/expect\(commands\)\.not\.toMatch\([\s\S]{0,160}replace-case-report/.test(source)) {
        problems.push("recovery does not reject CASE publication commands");
    }
    return problems;
}

describe("autoplan chain checks", () => {
    test("the full-chain scenario delegates outside-voice coverage to its focused test", () => {
        const source = readFileSync(E2E_FILE, "utf8");
        const from = source.indexOf('describeE2E("Autoplan');
        expect(from, "real-model scenario is missing").toBeGreaterThan(-1);
        const paid = source.slice(from);
        const dualVoice = readFileSync(DUAL_VOICE_E2E_FILE, "utf8");

        expect(paid).toContain('"codex_reviews":"disabled"');
        expect(paid).not.toContain('"codex_reviews":"enabled"');
        expect(paid).toContain("Outside voices are intentionally disabled");
        expect(paid).not.toMatch(/^\s*availableTools:.*"Agent"/m);
        expect(paid).not.toMatch(/^\s*allowedTools:.*"Agent"/m);
        expect(paid).toMatch(/^\s*disallowedTools:.*"Agent"/m);
        expect(paid).toContain("timeout: 1_080_000");
        expect(paid).toContain("}, 1_200_000);");
        expect(paid).not.toMatch(/^\s*availableTools:.*"Task(?:Create|Update)"/m);
        expect(paid).not.toMatch(/^\s*allowedTools:.*"Task(?:Create|Update)"/m);
        expect(paid).toMatch(/^\s*disallowedTools:.*"TaskCreate".*"TaskUpdate"/m);

        expect(dualVoice).toContain('"codex_reviews":"enabled"');
        expect(dualVoice).toMatch(/^\s*availableTools:.*"Agent"/m);
        expect(dualVoice).toMatch(/^\s*allowedTools:.*"Agent"/m);
    });

    test("the real-model prompt keeps no-UI design side effects and plan-case outside Autoplan", () => {
        const source = readFileSync(E2E_FILE, "utf8");
        const from = source.indexOf('describeE2E("Autoplan');
        expect(from, "real-model scenario is missing").toBeGreaterThan(-1);
        const paid = source.slice(from);

        expect(paid).toContain("Run Phase 0 through Phase 4 in the documented serial order.");
        expect(paid).toContain("The selected plan is backend-only and has no UI scope.");
        expect(paid).toContain("no-UI skip evidence without loading plan-design-review");
        expect(paid).toContain("Do not run plan-case; it is the next independent skill.");
        expect(paid).toContain("return markers.seen(4);");
        expect(paid).toContain('record.type === "plan-design-review")).toBe(false)');
        expect(paid).toContain("parax-codex\\.ts");
        expect(paid).not.toContain("including plan-case");
        expect(paid).not.toContain("autoplan owns that phase");
    });

    test("the interruption scenario stops at Autoplan without publishing CASE", () => {
        const source = readFileSync(RECOVERY_E2E_FILE, "utf8");
        expect(recoveryScenarioProblems(source)).toEqual([]);
    });

    test("the interruption guard rejects an internal plan-case handoff", () => {
        const source = readFileSync(RECOVERY_E2E_FILE, "utf8");
        const mutated = source.replace(
            "Complete only the invoked /autoplan workflow; do not execute any recommended next skill.",
            "then plan-case in the documented order.",
        );
        expect(mutated, "mutation did not reach the recovery scenario").not.toBe(source);
        expect(recoveryScenarioProblems(mutated)).toEqual(expect.arrayContaining([
            "recovery prompt does not stop at the invoked Autoplan boundary",
            "recovery prompt runs plan-case inside Autoplan",
        ]));
    });

    test("the phase observer records every fixed complete marker once", () => {
        let clock = 0;
        const observer = phaseMarkerObserver(() => ++clock);
        observer.see("**Phase 0 complete.** intake done");
        observer.see(
            "**Phase 0 complete.** intake done\n" +
            "**Phase 1 complete.** direction done\n" +
            "**Phase 2 complete.** design skipped",
        );
        observer.see(
            "**Phase 0 complete.** intake done\n" +
            "**Phase 1 complete.** direction done\n" +
            "**Phase 2 complete.** design skipped\n" +
            "**Phase 3 complete.** engineering done\n" +
            "recap: **Phase 1 complete.** **Phase 2 complete.** " +
            "**Phase 4 complete.**",
        );

        expect(observer.hits).toEqual([
            {phase: 0, ts: 1},
            {phase: 1, ts: 2},
            {phase: 2, ts: 3},
            {phase: 3, ts: 4},
            {phase: 4, ts: 5},
        ]);
        expect(observer.seen(4)).toBe(true);
        expect(observer.seen(5)).toBe(false);
    });

    test("the phase observer rejects incomplete markers", () => {
        const observer = phaseMarkerObserver();
        observer.see("Phase 1 complete");
        observer.see("**Phase 1 complete**");
        observer.see("we will print **Phase 2 complete.** later");
        expect(observer.hits.map((hit) => hit.phase)).toEqual([2]);
    });

    test("timeout is accepted only after the final phase marker", () => {
        expect(chainExitCanProceed("timeout", false)).toBe(false);
        expect(chainExitCanProceed("timeout", true)).toBe(true);
        expect(chainExitCanProceed("stopped_early", true)).toBe(true);
        expect(chainExitCanProceed("success", true)).toBe(true);
        expect(chainExitCanProceed("error_api", true)).toBe(false);
        expect(chainExitCanProceed("error_max_turns", true)).toBe(false);
    });

    test("the chain checks accept a captured real transcript", () => {
        const lines = readFileSync(
            join(import.meta.dir, "fixtures", "autoplan-chain-transcript.ndjson"),
            "utf8",
        ).split("\n").filter((line) => line.trim().length > 0);
        const parsed = parseNDJSON(lines);

        expect(sameMessageToolGroups(parsed.transcript)).toEqual([]);

        /**
         * 查找工具调用中接触指定内容的位置
         * @param needle 待查找内容
         * @returns 匹配的工具调用位置
         */
        const touched = (needle: string): number[] =>
            parsed.toolCalls.flatMap((call, index) =>
                JSON.stringify(call.input).includes(needle) ? [index] : []);
        const planReview = touched("skills/plan-review/");
        const engReview = touched("skills/plan-eng-review/");
        expect(Math.max(...planReview)).toBeGreaterThan(
            Math.min(...engReview),
        );
    });

    test("autoplan completion waits for every phase and voice record", () => {
        const records = [
            {type: "plan-review", via: "autoplan"},
            {type: "autoplan-voices", phase: "plan-review", via: "autoplan"},
            {type: "plan-eng-review", via: "autoplan"},
            {type: "autoplan-voices", phase: "plan-eng-review", via: "autoplan"},
        ];
        expect(autoplanLedgerComplete(records)).toBe(true);
        for (let index = 0; index < records.length; index++) {
            expect(autoplanLedgerComplete(
                records.filter((_, candidate) => candidate !== index),
            )).toBe(false);
        }
        expect(autoplanLedgerComplete([
            ...records,
            {type: "plan-case"},
        ])).toBe(true);
    });

    test("ledger writes count successful commands rather than Bash calls", () => {
        /**
         * 构造带指定结果状态的 Bash 工具记录
         * @param command Bash 命令
         * @param resultStatus 工具结果状态
         * @returns Bash 工具记录
         */
        const bash = (
            command: string,
            resultStatus: ToolCall["resultStatus"],
        ): ToolCall => ({
            tool: "Bash",
            input: {command},
            resultStatus,
            output: "",
        });
        const calls: ToolCall[] = [
            bash(
                `bun "$CLAUDE_PLUGIN_ROOT/bin/parax-review-log.ts" write <<<'{}'\n` +
                `bun '$CLAUDE_PLUGIN_ROOT/bin/parax-review-log.ts' write <<<'{}'`,
                "success",
            ),
            bash(
                `bun "$CLAUDE_PLUGIN_ROOT/bin/parax-review-log.ts" write <<<'{}'`,
                "error",
            ),
            {
                tool: "Read",
                input: {file_path: "parax-review-log.ts write"},
                resultStatus: "success",
                output: "",
            },
        ];
        expect(ledgerWriteInvocations(calls)).toBe(2);
    });

    test("parallel dispatch means multiple tools in one assistant message", () => {
        /**
         * 构造包含指定工具调用的助手消息
         * @param names 工具名称
         * @returns 助手消息记录
         */
        const message = (...names: string[]): Record<string, unknown> => ({
            type: "assistant",
            message: {
                content: names.map((name) => ({
                    type: "tool_use",
                    name,
                    input: {},
                })),
            },
        });

        expect(sameMessageToolGroups([
            message("Read"),
            message("Agent"),
        ])).toEqual([]);
        expect(sameMessageToolGroups([
            message("Agent", "Agent"),
        ])).toEqual([["Agent", "Agent"]]);
        expect(sameMessageToolGroups([
            {type: "user", message: {content: []}},
        ])).toEqual([]);
    });

    test("the ledger reader consumes the production CLI output", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-ledger-shape-"));
        try {
            for (const args of [
                ["init", "-q", "-b", "main"],
                ["config", "user.email", "t@parax.test"],
                ["config", "user.name", "parax t"],
            ]) {
                spawnSync("git", args, {
                    cwd: home,
                    stdio: "pipe",
                    timeout: 15_000,
                });
            }
            writeFileSync(join(home, "a.txt"), "x\n");
            spawnSync("git", ["add", "-A"], {
                cwd: home,
                stdio: "pipe",
                timeout: 15_000,
            });
            spawnSync("git", ["commit", "-qm", "init"], {
                cwd: home,
                stdio: "pipe",
                timeout: 15_000,
            });

            const env = {
                ...process.env,
                HOME: home,
                PARAX_STATE_ROOT: join(home, ".parax"),
            };
            const slugResult = spawnSync(
                "bun",
                [join(REPO, "bin", "parax-slug.ts")],
                {cwd: home, encoding: "utf8", timeout: 20_000, env},
            );
            expect(slugResult.status, slugResult.stderr).toBe(0);
            const plan = "parax-main-plan-20260727-000000.md";
            const projectDir = join(home, ".parax", "projects", slugResult.stdout.trim());
            mkdirSync(projectDir, {recursive: true});
            writeFileSync(join(projectDir, plan), "# Plan\n\n## Problem Statement\nFixture.\n");

            for (const record of [
                JSON.stringify({
                    type: "plan-review",
                    via: "autoplan",
                    plan,
                    status: "clean",
                    issues_found: 0,
                    unresolved: 0,
                }),
                JSON.stringify({
                    type: "plan-eng-review",
                    via: "autoplan",
                    plan,
                    status: "clean",
                    issues_found: 0,
                    unresolved: 0,
                    critical_gaps: 0,
                    design_review_run_id: "none",
                    approved_mockup_run_ids: [],
                }),
            ]) {
                const result = spawnSync(
                    "bun",
                    [join(REPO, "bin", "parax-review-log.ts"), "write"],
                    {
                        cwd: home,
                        input: record,
                        encoding: "utf8",
                        timeout: 20_000,
                        env,
                    },
                );
                expect(result.status, result.stderr).toBe(0);
            }

            const records = readAutoplanLedgerRecords(home, REPO);
            expect(records.length).toBe(2);
            expect(records.map((record) => record.type)).toEqual([
                "plan-review",
                "plan-eng-review",
            ]);
            expect(records[0]?.via).toBe("autoplan");
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("legacy review writes preserve events while typed Autoplan retries deduplicate", () => {
        const source = readFileSync(
            join(REPO, "bin", "parax-review-log.ts"),
            "utf8",
        );
        expect(source).toContain("serializeReviewLedger([...records, ...additions])");
        expect(source).toContain("if (!dedupeExact || !identities.has(identity))");
        expect(source).toContain("writeReviewRecords(slug, [readReviewStdin()], false)");
        expect(source).toContain("writeReviewRecords(slug, inputs, true)");
        expect(source).toContain("writeFileAtomic");
        expect(source).not.toContain("appendJsonl");
    });

    test("Autoplan voice state is part of the typed Review Ledger transaction", () => {
        const skill = readFileSync(
            join(REPO, "skills", "autoplan", "SKILL.md"),
            "utf8",
        );
        const writer = readFileSync(
            join(REPO, "bin", "parax-review-log.ts"),
            "utf8",
        );
        expect(skill).toContain("planReviewVoice");
        expect(skill).toContain("engineeringReviewVoice");
        expect(skill).toContain("parax-review-log.ts write-autoplan");
        expect(skill).not.toContain("echo '{\"type\":\"autoplan-voices\"");
        const autoplanInput = writer.slice(
            writer.indexOf("function readAutoplanReviewInput"),
            writer.indexOf("\ninterface BoundReviewPlan"),
        );
        expect(autoplanInput).toContain('phase: "plan-review"');
        expect(autoplanInput).toContain('phase: "plan-eng-review"');
        expect(autoplanInput).not.toContain('phase: "plan-case"');
    });

    test("the scenario plan describes one closed behavior", () => {
        for (const heading of [
            "## Problem Statement",
            "## Success Criteria",
            "## Constraints",
            "## Narrowest Wedge",
            "## Recommended Approach",
            "## Failure Modes",
            "## Implementation Tasks",
        ]) {
            expect(AUTOPLAN_CHAIN_PLAN).toContain(heading);
        }
        expect(autoplanChainFixtureGaps()).toEqual([]);
        expect(AUTOPLAN_CHAIN_PLAN).not.toMatch(
            /\b(?:LRU|TTL|coalesc|rollout|invalidation|cache)\b/i,
        );
    });

    test("every scenario requirement is covered by the closure checker", () => {
        for (const guard of AUTOPLAN_CHAIN_FIXTURE_GUARDS) {
            const source = guard.target === "plan"
                ? AUTOPLAN_CHAIN_PLAN
                : AUTOPLAN_CHAIN_CONTRACT;
            expect(source).toContain(guard.text);
            const mutated = source.replaceAll(guard.text, "");
            expect(mutated).not.toBe(source);
            const gaps = guard.target === "plan"
                ? autoplanChainFixtureGaps(
                    mutated,
                    AUTOPLAN_CHAIN_CONTRACT,
                )
                : autoplanChainFixtureGaps(AUTOPLAN_CHAIN_PLAN, mutated);
            expect(gaps).toContain(guard.name);
        }
    });
});
