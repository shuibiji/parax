/**
 * @fileoverview 验证 Autoplan 阶段、台账、恢复和固定夹具合同
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {AUTOPLAN_CHAIN_PLAN} from "./fixtures/autoplan-chain.ts";
import {
    autoplanLedgerComplete,
    readAutoplanLedgerRecords,
} from "./helpers/autoplan-chain.ts";
import {checkPlanArtifactShape, seedPlan} from "./helpers/artifact-handoff.ts";
import {parsePlanRef} from "../lib/db";
import {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {checkPlanCaseBody, readPlanCase} from "../lib/artifacts/case-artifact.ts";
import {publishExistingCase, publishCaseReviewPlan} from "./helpers/case-review-fixture.ts";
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

    test("Engineering reads the same reference and body returned by Case", () => {
        const repo = mkdtempSync(join(tmpdir(), "case-handoff-"));
        const env = {...process.env, HOME: repo, TMPDIR: repo, PARAX_STATE_ROOT: join(repo, ".parax")};
        try {
            const init = spawnSync("git", ["init", "-qb", "main"], {cwd: repo});
            expect(init.status).toBe(0);
            const plan = publishCaseReviewPlan(repo, env);
            const saved = publishExistingCase(repo, env, plan);
            expect(saved.path).toBe(plan.replace("parax-plan:", "parax-case:"));
            const {slug, planKey} = parsePlanRef(plan);
            const snapshot = readStoredPlan(env.PARAX_STATE_ROOT, plan);
            const actual = readPlanCase(planKey, snapshot.body, slug, env.PARAX_STATE_ROOT);
            expect(actual).toEqual({path: saved.path, body: saved.body});
            checkPlanCaseBody(actual!.body, snapshot.approvedMockups.map((mockup) => mockup.path));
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

    test("the ledger reader reports CLI failures with stderr", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-ledger-error-"));
        try {
            expect(() => readAutoplanLedgerRecords(home, home)).toThrow(/Module not found.*parax-review-log\.ts/);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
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
            const ref = seedPlan(projectDir, plan, "# Plan: Read a requirement\n\n## Problem Statement\n\nFixture.\n");

            const skill = readFileSync(join(claudeProductRoot(), "skills/autoplan/SKILL.md"), "utf8");
            const input = join(home, "batch.json");
            writeFileSync(input, skill.slice(skill.indexOf("### 4.4 Record real phase results")).match(/```json\n([\s\S]*?)\n```/)![1]!);
            const voices = JSON.parse(readFileSync(input, "utf8"));
            expect(voices.planReviewVoice).toMatchObject({host: "claude", agent: "<agent>"});
            expect(voices.engineeringReviewVoice).toMatchObject({host: "claude", agent: "<agent>"});
            for (const voice of [voices.planReviewVoice, voices.engineeringReviewVoice]) {
                voice.agent = "codex";
            }
            writeFileSync(input, JSON.stringify(voices));
            const cli = join(REPO, "bin/parax-review-log.ts");
            const options = {cwd: home, encoding: "utf8" as const, env};
            const batch = spawnSync("bun", [cli, "write-autoplan", ref, input], options);
            expect(batch.status, batch.stderr).toBe(0);
            const before = readAutoplanLedgerRecords(home, REPO);
            expect(before[1]).toMatchObject({host: "claude", agent: "codex"});
            expect(before[3]).toMatchObject({host: "claude", agent: "codex"});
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
        expect(AUTOPLAN_CHAIN_PLAN).not.toMatch(
            /\b(?:LRU|TTL|coalesc|rollout|invalidation|cache)\b/i,
        );
    });
});
