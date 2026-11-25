/**
 * @fileoverview 验证 QA 终态证据在 Review、Ship 和台账中的消费方式
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
/**
 * 读取仓库文件
 * @param path 仓库相对路径
 * @returns 文件内容
 */
const read = (path: string): string => {
    return readFileSync(join(ROOT, path), "utf8");
};
const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("QA consumers", () => {
    test("direct QA writes one discoverable finalized-run ledger row", () => {
        const qa = [
            read("skills/qa/SKILL.md"),
            read("skills/qa/sections/execute-and-evidence.md"),
            read("skills/qa/sections/report-and-todos.md"),
        ].join("\n");
        const only = [
            read("skills/qa-only/SKILL.md"),
            read("skills/qa-only/sections/execute-and-report.md"),
        ].join("\n");
        for (const body of [qa, only]) {
            expect(body).toContain('"type":"qa"');
            expect(body).toContain('"run_id"');
            expect(body).toContain('"qa_result"');
            expect(body).toContain('"unverified"');
            expect(body).toContain("parax-review-log.ts write");
            expect(body).toContain("The list command must exit zero before its JSON is used");
            expect(body).toContain("A validated empty runs array means no QA run exists");
            expect(body.replace(/\s+/g, " ")).toContain("report the original diagnostic and pause dependent selection and initialization; do not treat the result as empty");
            expect(body).toContain("Never read run.json directly");
        }
    });

    test("Review checks exact finalized QA currentness without replacing code gates", () => {
        const review = read("skills/review/SKILL.md");
        expect(review).toContain("## QA evidence");
        expect(review).toContain("parax-qa-run.ts list");
        expect(review).toContain("The list command must exit zero before its JSON is used");
        expect(review).toContain("A validated empty runs array means no QA run exists");
        expect(review).toContain("an existing run candidate is incomplete, malformed, or unreadable");
        expect(review).toContain("Never read run.json directly");
        expect(review).toContain("parax-qa-run.ts check-current");
        expect(review).toContain("Exit 0 with validated JSON means current");
        expect(review).toContain("Exit 3 with validated JSON means not current");
        expect(review).toContain("current PASS is supporting evidence");
        expect(review).toContain("current FAIL is a finding");
        const compactReview = review.replace(/\s+/g, " ").toLowerCase();
        expect(compactReview).toContain("open, stale, identity-mismatched, checkout-mutating, or unverified");
        expect(compactReview).toContain("absent qa does not block");
        expect(review).toContain('"qa_run_id"');
        expect(review).toContain('"qa_result"');
    });

    test("Ship runs bounded QA after Plan Verify and carries exact evidence fields", () => {
        const template = read("skills/ship/sections/plan-completion.md.tmpl");
        expect(template.indexOf("{{QA_METHODOLOGY:ship}}")).toBeGreaterThan(
            template.indexOf("{{SHIP_PLAN_VERIFICATION}}"),
        );
        const ship = [read("skills/ship/SKILL.md"), read("skills/ship/sections/plan-completion.md")].join("\n");
        expect(ship).toContain("owner=ship");
        expect(ship).toContain("Standalone Ship is NOT_APPLICABLE");
        expect(ship).toContain("Pipeline Ship without CASE is also");
        expect(ship).toContain("Each Ship invocation runs fresh bounded QA");
        expect(ship).toContain("parax-qa-run.ts init");
        expect(ship).toContain("Initialization must exit zero before its JSON is used");
        expect(ship).toContain("Never read run.json directly");
        expect(ship).toContain("parax-qa-run.ts record");
        expect(ship).toContain("parax-qa-run.ts finalize");
        expect(ship).toContain("Functional, security, or data-integrity FAIL blocks Ship");
        expect(ship).toContain("UNVERIFIED requires an explicit release-risk");
        expect(ship).toContain("Do not modify");
        expect(ship).toContain("qa_run_id");
        expect(ship).toContain("qa_result");
        expect(ship).toContain("unverified count");
        expect(ship).toContain("acceptance never converts it");
        expect(ship).toContain("FETCH_FAILED` — the base branch could not be fetched (see Step 3)");
        expect(ship).not.toContain("FETCH_FAILED` — the base branch could not be fetched (see Step 6)");
    });

    test("review ledger accepts valid QA rows and rejects malformed identities", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-qa-ledger-"));
        roots.push(root);
        Bun.spawnSync(["git", "init", "-q", root]);
        writeFileSync(join(root, "tracked.txt"), "initial\n");
        Bun.spawnSync(["git", "-C", root, "add", "tracked.txt"]);
        Bun.spawnSync([
            "git", "-C", root, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test",
            "commit", "-qm", "initial",
        ]);
        /**
         * 写入一条 QA 台账记录
         * @param record QA 记录
         * @returns 子进程结果
         */
        const command = (record: unknown) => Bun.spawnSync([
            process.execPath, join(ROOT, "bin", "parax-review-log.ts"), "write",
        ], {
            cwd: root,
            env: {...process.env, HOME: root},
            stdin: Buffer.from(`${JSON.stringify(record)}\n`),
            stdout: "pipe",
            stderr: "pipe",
        });
        const base = {
            type: "qa",
            owner: "qa-only",
            run_id: "123e4567-e89b-42d3-a456-426614174000",
            qa_result: "PASS",
            status: "clean",
            unverified: 0,
            current: true,
        };
        expect(command(base).exitCode).toBe(0);
        expect(command({
            ...base,
            plan: "qa-main-plan-20260825-100000.md",
            run_id: "123e4567-e89b-42d3-a456-426614174001",
        }).exitCode).toBe(0);
        expect(command({...base, status: "issues", run_id: "123e4567-e89b-42d3-a456-426614174002"}).exitCode)
            .not.toBe(0);
        const invalid = command({...base, plan: "/tmp/plan.md", run_id: "not-a-uuid", qa_result: "clean"});
        expect(invalid.exitCode).not.toBe(0);
        expect(invalid.stderr.toString()).toMatch(/QA|plan|run|result/i);
    });
});
