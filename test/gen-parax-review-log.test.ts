/**
 * @fileoverview 验证规划评审账本生成器的事务、字段和失败分支
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genParaxReviewLog} from "../scripts/resolvers/gen-parax-review-log.ts";

describe("gen-parax-review-log", () => {

    test("Plan Review writes the closed batch and rejects fabricated unavailable evidence", () => {
        const output = genParaxReviewLog("plan-review");
        expect(output).toContain('write-plan-review "$PLAN_FILE"');
        expect(output).toContain('"outsideVoice":null');
        expect(output).toContain('source:"unavailable"` is never persisted');
        expect(output).toContain("same Plan, commit, and semantic values");
    });
    test("Plan Design Review writes only its four completion values", () => {
        const output = genParaxReviewLog("plan-design-review");
        expect(output).toContain('"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}');
        expect(output).toContain("write-plan-design-review");
        expect(output).toContain("No UI writes no row");
        expect(output).not.toContain("approved_mockup_run_ids");
    });
    test("engineering output includes the writer's required semantic fields", () => {
        const output = genParaxReviewLog("plan-eng-review");
        for (const field of ["unresolved", "critical_gaps", "issues_found"]) {
            expect(output).toContain(`"${field}":`);
        }
        expect(output).not.toContain("design_review_run_id");
        expect(output).not.toContain("approved_mockup_run_ids");
        expect(output).not.toContain("designEvidence");
        expect(output).toContain("Still fails -> stop");
    });
    test("the ledger round-trips engineering counts without design run IDs", () => {
        const directory = mkdtempSync(join(tmpdir(), "engineering-ledger-"));
        const env = {...process.env, HOME: join(directory, "home"),
            TMPDIR: join(directory, "tmp"), PARAX_STATE_ROOT: join(directory, "state")};
        mkdirSync(env.HOME, {recursive: true});
        mkdirSync(env.TMPDIR, {recursive: true});
        try {
            for (const args of [
                ["init", "-q", "-b", "main"],
                ["-c", "user.name=Generator Test", "-c", "user.email=generator@example.test",
                    "commit", "--allow-empty", "-qm", "seed"],
            ]) {
                const result = Bun.spawnSync(["git", ...args], {
                    cwd: directory, env, stdout: "pipe", stderr: "pipe",
                });
                expect(result.exitCode, result.stderr.toString()).toBe(0);
            }
            const input = {type: "plan-eng-review", plan: "tester--main-plan-20261005-120000.md",
                status: "clean", unresolved: 0, critical_gaps: 0, issues_found: 0};
            const cli = join(import.meta.dir, "../bin/parax-review-log.ts");
            const written = Bun.spawnSync([process.execPath, cli, "write"], {
                cwd: directory, env, stdin: new TextEncoder().encode(JSON.stringify(input)),
                stdout: "pipe", stderr: "pipe",
            });
            expect(written.exitCode, written.stderr.toString()).toBe(0);
            const read = Bun.spawnSync([process.execPath, cli, "read"], {
                cwd: directory, env, stdout: "pipe", stderr: "pipe",
            });
            expect(read.exitCode, read.stderr.toString()).toBe(0);
            const records = JSON.parse(read.stdout.toString().split("\n---HEAD---")[0]!);
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject(input);
            expect(records[0]).not.toHaveProperty("design_review_run_id");
            expect(records[0]).not.toHaveProperty("approved_mockup_run_ids");
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });
    test("generic output retains the caller type and state-root expression", () => {
        const output = genParaxReviewLog("review");
        expect(output).toContain('"type":"review"');
        expect(output).toContain("${PARAX_STATE_ROOT:-$HOME/.parax}");
    });
});
