/**
 * @fileoverview 验证 Autoplan 阶段、台账、恢复和固定夹具合同
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkPlanArtifactShape} from "../lib/plan-artifact.ts";
import {spawnSync} from "node:child_process";
import {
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
import {checkPlanCaseBody} from "../lib/case-artifact.ts";
import {publishExistingCase, publishCaseReviewPlan} from "./helpers/case-review-fixture.ts";
import type {ToolCall} from "./helpers/session-runner.ts";
import {phaseMarkerObserver} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
describe("autoplan chain checks", () => {
    test("the phase observer records every fixed complete marker once", () => {
        const observer = phaseMarkerObserver();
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
            "\n**Phase 4 complete.**",
        );

        expect(observer.hits).toEqual([
            {phase: 0},
            {phase: 1},
            {phase: 2},
            {phase: 3},
            {phase: 4},
        ]);
        expect(observer.seen(4)).toBe(true);
        expect(observer.seen(5)).toBe(false);
    });

    test("the phase observer rejects incomplete markers", () => {
        const observer = phaseMarkerObserver();
        observer.see("Phase 1 complete");
        observer.see("**Phase 1 complete**");
        observer.see("we will print **Phase 2 complete.** later");
        expect(observer.hits.map((hit) => hit.phase)).toEqual([]);
        observer.see("**Phase 3 complete.**\n**Phase 2.5 complete.**");
        expect(observer.hits.map((hit) => hit.phase)).toEqual([3, 2.5]);
    });

    test("timeout is accepted only after the final phase marker", () => {
        expect(chainExitCanProceed("timeout", false)).toBe(false);
        expect(chainExitCanProceed("timeout", true)).toBe(true);
        expect(chainExitCanProceed("stopped_early", true)).toBe(true);
        expect(chainExitCanProceed("success", true)).toBe(true);
        expect(chainExitCanProceed("error_api", true)).toBe(false);
        expect(chainExitCanProceed("error_max_turns", true)).toBe(false);
    });

    test("Engineering reads the same file and body returned by Case", () => {
        const repo = mkdtempSync(join(tmpdir(), "case-handoff-"));
        const env = {...process.env, HOME: repo, TMPDIR: repo, PARAX_STATE_ROOT: join(repo, ".parax")};
        try {
            const init = spawnSync("git", ["init", "-qb", "main"], {cwd: repo});
            expect(init.status).toBe(0);
            const plan = publishCaseReviewPlan(repo, env);
            const saved = publishExistingCase(repo, env, plan);
            expect(saved.path).toBe(plan.replace(/-plan-(\d{8}-\d{6}\.md)$/, "-case-$1"));
            const actual = readFileSync(saved.path, "utf8");
            expect(actual).toBe(saved.body);
            checkPlanCaseBody(actual, []);
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });

    test("autoplan completion waits for every phase and voice record", () => {
        const records = [
            {type: "plan-review", via: "autoplan"},
            {type: "autoplan-voices", phase: "plan-review", via: "autoplan"},
            {type: "plan-eng-review", via: "autoplan"},
            {type: "autoplan-voices", phase: "plan-eng-review", via: "autoplan"},
            {type: "plan-case-review", via: "autoplan"},
        ];
        expect(autoplanLedgerComplete(records)).toBe(true);
        for (let index = 0; index < records.length; index++) {
            expect(autoplanLedgerComplete(
                records.filter((_, candidate) => candidate !== index),
            )).toBe(false);
        }
        expect(autoplanLedgerComplete([
            ...records.filter((record) => record.type !== "plan-case-review"),
            {type: "plan-case-review", via: "standalone"},
        ])).toBe(false);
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
            spawnSync("git", ["add", "a.txt"], {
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
            const plan = "parax--main-plan-20260727-000000.md";
            const projectDir = join(home, ".parax", "projects", slugResult.stdout.trim());
            mkdirSync(projectDir, {recursive: true});
            writeFileSync(join(projectDir, plan), "# Plan: Read a requirement\n\n## Problem Statement\n\nFixture.\n");

            const skill = readFileSync(join(REPO, "skills/autoplan/SKILL.md"), "utf8");
            const input = join(home, "batch.json");
            writeFileSync(input, skill.slice(skill.indexOf("### 4.4 Record real phase results")).match(/```json\n([\s\S]*?)\n```/)![1]!);
            const cli = join(REPO, "bin/parax-review-log.ts");
            const options = {cwd: home, encoding: "utf8" as const, env};
            const batch = spawnSync("bun", [cli, "write-autoplan", join(projectDir, plan), input], options);
            expect(batch.status, batch.stderr).toBe(0);
            const before = readAutoplanLedgerRecords(home, REPO);
            expect(before.map(row => [row.type, row.phase])).toEqual([
                ["plan-review", undefined], ["autoplan-voices", "plan-review"],
                ["plan-eng-review", undefined], ["autoplan-voices", "plan-eng-review"],
            ]);
            const record = {type: "plan-case-review", via: "autoplan", plan, status: "clean", issues_found: 0, unresolved: 0};
            const result = spawnSync("bun", [cli, "write"], {...options, input: JSON.stringify(record)});
            expect(result.status, result.stderr).toBe(0);
            const records = readAutoplanLedgerRecords(home, REPO);
            expect(records.slice(0, -1)).toEqual(before);
            expect(records.at(-1)).toMatchObject(record);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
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
        expect(checkPlanArtifactShape(`${AUTOPLAN_CHAIN_PLAN}\n`)).toEqual([]);
        expect(autoplanChainFixtureGaps()).toEqual([]);
        expect(AUTOPLAN_CHAIN_PLAN).not.toMatch(
            /\b(?:LRU|TTL|coalesc|rollout|invalidation|cache)\b/i,
        );
    });
});
