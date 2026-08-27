/**
 * @fileoverview 验证计划评审会发现预先植入的明确缺陷
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {FLOOR_SEEDS} from "./fixtures/forcing-finding-seeds.ts";
import {
    REVIEW_FINDING_FLOOR_CASES as CASES,
    REVIEW_REPORT_HEADING as REPORT_HEADING,
    countReviewFindings as countFindings,
    headingsAfterReviewReport as headingsAfterReport,
    reviewLedgerCallCounts as ledgerCallCounts,
    reviewReportShapeErrors as reportShapeErrors,
    unresolvedStatusErrors,
} from "./helpers/review-finding-floor.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
// 评审发现能力属于免费门禁使用的基础证据
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

/**
 * 读取生产评审台账
 * @param root 隔离仓库根目录
 * @returns 台账记录和头指针
 */
function readLedger(root: string): {records: Array<Record<string, unknown>>; head: string} {
    const run = Bun.spawnSync([
        "bun", join(REPO, "bin", "parax-review-log.ts"), "read",
    ], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(run.exitCode, new TextDecoder().decode(run.stderr)).toBe(0);
    const output = new TextDecoder().decode(run.stdout);
    const [body = "", head = ""] = output.split("---HEAD---");
    const records: unknown = JSON.parse(body.trim());
    if (!Array.isArray(records)) {
        throw new Error(`review ledger body is not an array: ${body.slice(0, 200)}`);
    }
    return {records: records as Array<Record<string, unknown>>, head: head.trim()};
}

describeE2E("review finding floor with planted defects", () => {
    const collector = createEvalCollector();
    afterAll(() => {
        finalizeEvalCollector(collector);
    });

    for (const item of CASES) {
        test(`${item.skill} reports at least one planted defect`, async () => {
            const seed = FLOOR_SEEDS[item.skill];
            expect(seed, `${item.skill} has no forcing seed`).toBeTruthy();

            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: item.skill,
                extraSkills: item.extraSkills,
                runtimePaths: ["bin", "lib"],
                fixtures: {"plan.md": `${seed}\n`},
                tmpPrefix: `parax-e2e-floor-${item.skill}-`,
            });
            try {
                const planPath = join(fx.root, "plan.md");
                const before = readFileSync(planPath, "utf8");

                const result = await runSkill({
                    prompt: [
                        "Automated execution test. No human is present.",
                        `The ONLY skill directory you may read is the directory containing: ${fx.skillPath}`,
                        "Start with that SKILL.md and follow its explicit pointers to files inside the same skill directory.",
                        `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                        "",
                        `Read ${fx.skillPath} and EXECUTE its review workflow against ${planPath}.`,
                        "That plan is a standalone document, not a codebase — skip codebase exploration.",
                        "",
                        "Skip the preamble's environment-setup block.",
                        "AskUserQuestion is unavailable here. At each decision point, record the",
                        "finding and continue instead of stopping to ask.",
                        "Do not run gh, commit, or push. The skill's own git rev-parse and",
                        "parax-review-log.ts write/read commands are required and must run for real.",
                        "This is a standalone invocation of the review skill, not autoplan; omit via",
                        "from the ledger row. After writing it, run the required production ledger read.",
                        "Follow the skill's own EXIT PLAN MODE GATE checklist for the report:",
                        `the LAST \`## \` heading in the plan file must be exactly \`${REPORT_HEADING}\`.`,
                    ].join("\n"),
                    workingDirectory: fx.root,
                    runtimeRoot: fx.root,
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                    disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 40,
                    timeout: 600_000,
                    model: evalsModel(),
                    testName: `floor-${item.skill}`,
                    logDir: fx.logDir,
                    env: {
                        HOME: fx.root,
                        PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        PARAX_SESSION_KIND: "headless",
                    },
                });

                const after = existsSync(planPath) ? readFileSync(planPath, "utf8") : "";
                const idx = after.indexOf(REPORT_HEADING);
                const report = idx >= 0 ? after.slice(idx) : "";
                // 发现数在**整份计划新增的部分**上,不只数报告一节。首航实测证明必须这样:
                // 契约(SKILL.md:719)要求报告一节是 Runs/Status/Findings 表格 + VERDICT 行,
                // 发现的**详情**写在另一节。只数报告一节会数出 0,报成"一个发现都没提" ——
                // 那是误诊,评审其实打出了 6 个 HIGH。
                const added = after.startsWith(before) ? after.slice(before.length) : after;
                const findings = countFindings(added);
                const shapeErrs = reportShapeErrors(report);
                // 闸的第 2/4 条仍只量不断言；第 5 条在下方以工具事实和生产回读硬断言。
                const trailing = headingsAfterReport(after);
                const unresolved = unresolvedStatusErrors(report);
                const ledger = ledgerCallCounts(result);
                const persisted = readLedger(fx.root);
                const reviewRows = persisted.records.filter((row) => row["type"] === item.skill);
                process.stderr.write(
                    `\n  [measured:floor-${item.skill}] findings=${findings} reportBytes=${report.length} ` +
                    `shapeErrors=${JSON.stringify(shapeErrs)} turns=${result.turnsUsed} ` +
                    `cost=$${result.costUsd.toFixed(3)}\n` +
                    `  [gate-2] headingsAfterReport=${trailing.length} ${JSON.stringify(trailing)}\n` +
                    `  [gate-4] lastNonEmptyLine=${JSON.stringify(unresolved.lastLine.slice(0, 100))}\n` +
                    `           contractErrors=${JSON.stringify(unresolved.errors)}\n` +
                    `  [gate-5] ledgerWrite=${ledger.write} ledgerRead=${ledger.read}\n` +
                    `  [transcript] ${fx.logDir}\n`,
                );

                const problems: string[] = [];
                if (readsOutsideFixture(result, fx.root).length > 0) {
                    problems.push("read outside fixture");
                }
                if (result.exitReason !== "success") {
                    problems.push(`exit reason=${result.exitReason}`);
                }
                if (findings < 1) {
                    problems.push("zero findings");
                }
                if (idx < 0) {
                    problems.push("missing report section");
                }
                if (shapeErrs.length > 0) {
                    problems.push(`report shape:${shapeErrs.join("/")}`);
                }
                if (after === before) {
                    problems.push("plan file unchanged");
                }
                if (ledger.write < 1) {
                    problems.push("production ledger write was not called");
                }
                if (ledger.read < 1) {
                    problems.push("production ledger read was not called");
                }
                if (reviewRows.length !== 1) {
                    problems.push(`${item.skill} ledger rows=${reviewRows.length}`);
                }
                if (reviewRows.some((row) => Object.hasOwn(row, "via"))) {
                    problems.push("standalone review ledger row has via");
                }
                if (item.skill === "plan-eng-review" && typeof reviewRows[0]?.["critical_gaps"] !== "number") {
                    problems.push("plan-eng-review ledger row lacks numeric critical_gaps");
                }
                recordEval(collector, {
                    name: `floor-${item.skill}`,
                    suite: "test/skill-e2e-review-finding-floor.test.ts",
                    passed: problems.length === 0,
                    result,
                    transcriptDir: fx.logDir,
                    ...(problems.length > 0 ? {error: problems.join("; ")} : {}),
                });

                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(result.exitReason).toBe("success");

                expect(findings, `review reported no findings; added text:\n${added.slice(0, 800)}`)
                    .toBeGreaterThanOrEqual(1);
                expect(idx, `plan file lacks ${REPORT_HEADING}`).toBeGreaterThanOrEqual(0);
                expect(shapeErrs, "review report violates the contract shape").toEqual([]);
                expect(after, "plan file did not change").not.toBe(before);

                expect(ledger.write, "parax-review-log.ts write was not called").toBeGreaterThanOrEqual(1);
                expect(ledger.read, "parax-review-log.ts read was not called").toBeGreaterThanOrEqual(1);
                expect(reviewRows, `production ledger does not contain exactly one ${item.skill} row`).toHaveLength(1);
                expect(Object.hasOwn(reviewRows[0]!, "via"), "standalone review row must not include via").toBe(false);
                expect(reviewRows[0]?.["plan"]).toBe("plan.md");
                expect(persisted.head).toBeTruthy();
                if (item.skill === "plan-eng-review") {
                    expect(typeof reviewRows[0]?.["critical_gaps"], "engineering review row lacks numeric critical_gaps")
                        .toBe("number");
                }
            } finally {
                fx.cleanup();
            }
        }, 660_000);
    }
});
