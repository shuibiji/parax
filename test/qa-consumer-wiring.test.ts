/**
 * @fileoverview 验证 QA 终态证据在 Review、Ship 和台账中的消费方式
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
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
            expect(body).toContain("Use the QA CLI to read the project database");
        }
    });

    test("Review checks exact finalized QA currentness without replacing code gates", () => {
        const review = read("skills/review/SKILL.md");
        const qa = review.match(/^### QA evidence\n([\s\S]*?)(?=^###? )/m)?.[1] ?? "";
        expect(qa).toContain("Use `report.body` from the same run when citing report evidence.");
        expect(qa).not.toMatch(/\brun\.json\b/i);
        expect(qa).toContain('parax-qa-run.ts" list');
        expect(qa).toContain("no candidate means not attached");
        expect(qa).toContain('QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" read');
        expect(qa).toContain("Only finalized runs provide a sealed result");
        expect(qa).toContain("Compare the exact Plan or direct source, independent CASE, design, checkout and target");
        expect(qa).toContain('QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" check-current');
        expect(qa).toContain("exit 0/current=true or 3/current=false and actual returned fields");
        expect(qa).toContain("A current applicable PASS supports the review; investigate a real FAIL, disclose stale, mismatched or UNVERIFIED coverage");
        expect(qa).toContain("With no selection use `not_attached / NOT_APPLICABLE / false`");
        expect(qa).toContain("a selected open/unreadable run without real fields omits the entire QA group");
        expect(qa).toContain("Preserve real errors; block only when required evidence is missing");
        const verdict = review.slice(review.indexOf("### 2.7 TODOs"), review.indexOf("Present the verdict"));
        expect(verdict).toMatch(/selected QA.*checkout changed.*TODO.*check-current.*qa_current/i);
        expect(review).toContain("`qa_run_id`, `qa_result`, `qa_current` is all or none");
    });

    test("Ship runs bounded QA after Plan Verify and carries exact evidence fields", () => {
        const template = read("skills/ship/sections/plan-completion.md.tmpl");
        expect(template.indexOf("{{SHIP_PLAN_VERIFICATION}}")).toBeGreaterThanOrEqual(0);
        expect(template.indexOf("{{QA_METHODOLOGY:ship}}")).toBeGreaterThan(
            template.indexOf("{{SHIP_PLAN_VERIFICATION}}"),
        );
        const ship = [read("skills/ship/SKILL.md"), read("skills/ship/sections/plan-completion.md")].join("\n");
        expect(ship).toContain("owner=ship");
        expect(ship).toContain("Standalone Ship skips CASE QA and hands off `none / NOT_APPLICABLE / 0` without creating a run");
        expect(ship).toContain("Only `null` means both the CASE record and the report link are absent.");
        expect(ship).toContain("For `null`, the Plan-bound check is NOT_APPLICABLE. Use the no-run handoff in that case.");
        expect(ship).toContain("each new Ship invocation creates a fresh owner=ship report-only run after Plan Verify");
        expect(ship).toContain('parax-qa-run.ts" init < "$SHIP_QA_INIT_INPUT"');
        expect(ship).toContain("On exit 0 with a usable reply, take the directory from `init.runDir` and the ID from `init.run.runId`");
        expect(ship).toContain("Use the QA CLI to read the project database");
        expect(ship).toContain('parax-qa-run.ts" record < "$SHIP_QA_RECORD_INPUT"');
        expect(ship).toContain('parax-qa-run.ts" finalize');
        const flat = ship.replace(/\s+/g, " ");
        expect(flat).toContain("With A, keep the sealed result and pause the release before its ledger or PR handoff");
        expect(flat).toContain("With B, continue and disclose the known failures");
        expect(flat).toContain("UNVERIFIED asks no question: continue with the actual count and reasons");
        expect(flat).toContain("The result stays UNVERIFIED and never becomes PASS");
        expect(flat).toContain("Do not expand into exploratory QA or modify source, tests, TODOs, Git state");
        expect(flat).toContain("Set `qa_run_id` from the returned `runId` and `qa_result` from `overall`");
        expect(flat).toContain("For `qa_unverified`, count required terminal executions with status UNVERIFIED, even when the overall result is FAIL");
        const merge = ship.match(/## Step 3: Merge the base branch[\s\S]*?(?=\n## )/)?.[0];
        expect(merge).toContain("**If `FETCH_FAILED`:** **STOP.** The base could not be fetched");
    });

    test("review ledger accepts valid QA rows and rejects malformed identities", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-qa-ledger-"));
        roots.push(root);
        const env = {...process.env, HOME: root, TMPDIR: join(root, "tmp"),
            PARAX_STATE_ROOT: join(root, "state"), PARAX_PROJECT_SLUG: "qa-ledger"};
        mkdirSync(env.TMPDIR);
        writeFileSync(join(root, "tracked.txt"), "initial\n");
        for (const args of [
            ["init", "-q"],
            ["add", "tracked.txt"],
            ["-c", "user.name=QA Test", "-c", "user.email=qa@example.test", "commit", "-qm", "initial"],
        ]) {
            const result = Bun.spawnSync(["git", ...args], {cwd: root, env});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
        }
        const cli = [process.execPath, join(ROOT, "bin", "parax-review-log.ts")];
        /**
         * 读取当前分支的台账记录
         */
        function readLedger() {
            const result = Bun.spawnSync([...cli, "read", "--branch"], {cwd: root, env});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            return JSON.parse(result.stdout.toString().split("\n---HEAD---")[0]!) as Record<string, unknown>[];
        }
        /**
         * 写入一条 QA 台账记录
         * @param record QA 记录
         */
        const command = (record: unknown) => Bun.spawnSync([...cli, "write"], {
            cwd: root, env, stdin: Buffer.from(`${JSON.stringify(record)}\n`),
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
        const planned = {...base, plan: "qa-main-plan-20260825-100000.md", run_id: "123e4567-e89b-42d3-a456-426614174001"};
        expect(command(base).exitCode).toBe(0);
        expect(command(planned).exitCode).toBe(0);
        const saved = readLedger();
        expect(saved).toHaveLength(2);
        expect(saved[0]).toMatchObject(base);
        expect(saved[0]).not.toHaveProperty("plan");
        expect(saved[1]).toMatchObject(planned);
        for (const [fields, diagnostic] of [
            [{status: "issues"}, "QA record status"],
            [{plan: "/tmp/plan.md"}, "canonical plan basename"],
            [{run_id: "not-a-uuid"}, "lowercase UUID v4 run_id"],
            [{qa_result: "clean"}, "qa_result must be one of"],
        ] as const) {
            const result = command({...base, run_id: "123e4567-e89b-42d3-a456-426614174002", ...fields});
            expect(result.exitCode).toBe(1);
            expect(result.stderr.toString()).toContain(diagnostic);
        }
        const invalid = command({...base, plan: "/tmp/plan.md", run_id: "not-a-uuid", qa_result: "clean"});
        expect(invalid.exitCode).not.toBe(0);
        expect(invalid.stderr.toString()).toMatch(/QA|plan|run|result/i);
        expect(readLedger()).toEqual(saved);
    });
});
