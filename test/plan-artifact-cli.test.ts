/**
 * @fileoverview 验证计划产物 CLI 的替换、读取和完整性检查
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {
    type DesignSystemInput,
    renderDesignSystemInput,
} from "../lib/design-system-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const RESTORE_CLI = join(ROOT, "bin", "parax-plan-restore.ts");
const dirs: string[] = [];

/**
 * 隔离的规范计划仓库
 */
interface PlanFixture {
    root: string;
    repo: string;
    home: string;
    dir: string;
    plan: string;
    body: string;
}

const fixtures: PlanFixture[] = [];

/**
 * 创建计划产物夹具
 * @returns 计划和分段文件路径
 */
function fixture(): PlanFixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-artifact-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["config", "user.name", "plan fixture"],
        ["config", "user.email", "plan@fixture.test"],
    ]) {
        const result = Bun.spawnSync(["git", ...args], {cwd: repo, stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(Bun.spawnSync(["git", "add", "README.md"], {cwd: repo}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "commit", "-qm", "fixture"], {cwd: repo}).exitCode).toBe(0);
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")};
    const slugResult = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(slugResult.exitCode, slugResult.stderr.toString()).toBe(0);
    const dir = join(home, ".parax", "projects", slugResult.stdout.toString().trim());
    mkdirSync(dir, {recursive: true});
    const plan = join(dir, "tester-main-plan-20260820-000000.md");
    const body = join(root, "case-body.md");
    writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
    writeFileSync(body, "### S1: Build it\nGiven valid input\nWhen it runs\nThen it returns HTTP 200\n");
    const created = {root, repo, home, dir, plan, body};
    fixtures.push(created);
    return created;
}

/**
 * 运行计划产物 CLI
 * @param args CLI 参数
 * @returns 子进程结果
 */
function run(...args: string[]): {status: number; stdout: string; stderr: string} {
    const fx = fixtures.find((candidate) =>
        args.some((argument) => argument.startsWith(`${candidate.root}/`))
    );
    const result = Bun.spawnSync(["bun", CLI, ...args], {
        cwd: fx?.repo ?? ROOT,
        env: fx
            ? {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")}
            : process.env,
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode ?? -1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 通过生产命令捕获规范恢复点
 * @param plan 规范计划路径
 * @returns 恢复点路径
 */
function captureRestore(plan: string): string {
    const fx = fixtures.find((candidate) => candidate.plan === plan)!;
    const result = Bun.spawnSync([process.execPath, RESTORE_CLI, "capture", plan], {
        cwd: fx.repo,
        env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim().slice("RESTORE_FILE=".length);
}

/**
 * 创建完整计划修订的生产暂存文件
 * @param plan 当前计划路径
 * @param content 修订正文
 * @returns 修订正文路径
 */
function stageRevision(plan: string, content: string): {body: string} {
    const prepared = run("revision-prepare", plan);
    expect(prepared.status, prepared.stderr).toBe(0);
    const values = Object.fromEntries(prepared.stdout.trim().split("\n").map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
    }));
    const body = values["PLAN_TEMP"]!;
    writeFileSync(body, content);
    return {body};
}

/**
 * 构建设计系统结构化语义输入
 * @param project 项目名称
 * @param productContext 产品背景正文
 * @param decision 决策名称
 * @returns 闭合语义输入
 */
function designInput(
    project: string,
    productContext = "Fixture context.",
    decision = "Initial system",
): DesignSystemInput {
    return {
        project,
        product_context: productContext,
        aesthetic_direction: "Industrial.",
        typography: "Use a readable sans serif.",
        color: "Use a restrained primary palette.",
        spacing: "Use a 4px base unit.",
        layout: "Use a disciplined grid.",
        motion: "Use minimal functional motion.",
        decision: {
            date: "2026-08-30",
            decision,
            rationale: "Approved design direction.",
        },
    };
}

/**
 * 写入设计系统结构化语义输入
 * @param path 临时 JSON 路径
 * @param project 项目名称
 * @param productContext 产品背景正文
 * @param decision 决策名称
 */
function writeDesignInput(
    path: string,
    project: string,
    productContext = "Fixture context.",
    decision = "Initial system",
): void {
    writeFileSync(
        path,
        `${JSON.stringify(designInput(project, productContext, decision), null, 2)}\n`,
    );
}

/**
 * 通过生产定位器查找计划
 * @param plan 计划路径
 * @returns 定位器输出
 */
function locate(plan: string): string {
    const result = Bun.spawnSync([
        "bun",
        join(ROOT, "bin", "parax-plan-locate.ts"),
        "--dir",
        dirname(plan),
        "--branch",
        "main",
    ], {stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan artifact CLI", () => {
    test("replaces and reads one embedded CASE", () => {
        const {plan, body} = fixture();
        expect(run("case-replace", plan, body)).toEqual({
            status: 0,
            stdout: "CASE_REPLACED\n",
            stderr: "",
        });
        expect(run("case-read", plan).stdout).toBe(readFileSync(body, "utf8"));
        expect(run("check", plan).stdout).toBe("VALID_PLAN_ARTIFACT\n");
    });

    test("returns strictly parsed Plan bodies and review-owned node data", () => {
        const {plan} = fixture();
        const content = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build it.",
            "",
            "## Failure Modes",
            "| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |",
            "|-----------|-------------------|----------|---------------|-----------|-------|",
            "| create | Storage fails | yes | Show error | Clear error | failure test |",
            "",
            "## Implementation Tasks",
            "- [ ] **T1 (P1)** — storage — Handle failed writes",
            "  - Surfaced by: plan-eng-review — Storage can fail",
            "  - Files: src/storage.ts",
            "  - Verify: bun test test/storage.test.ts",
            "",
            "## Decision Audit Trail",
            "| # | Phase | Decision | Classification | Principle | Rationale |",
            "|---|-------|----------|----------------|-----------|-----------|",
            "| 1 | plan-review | Keep errors explicit | Mechanical | P5 | Users need clarity |",
            "",
        ].join("\n");
        writeFileSync(plan, content);

        expect(run("read", plan)).toEqual({status: 0, stdout: content, stderr: ""});
        expect(JSON.parse(run("failure-modes-read", plan).stdout)).toEqual([{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
        }]);
        expect(JSON.parse(run("implementation-tasks-read", plan).stdout).tasks[0]).toEqual({
            id: "T1",
            checked: false,
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            surfacedBy: "plan-eng-review — Storage can fail",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        });
        expect(JSON.parse(run("decision-audit-read", plan).stdout)[0]).toEqual({
            index: 1,
            phase: "plan-review",
            decision: "Keep errors explicit",
            classification: "Mechanical",
            principle: "P5",
            rationale: "Users need clarity",
        });

        const snapshotResult = run("snapshot-durable", plan);
        expect(snapshotResult.status, snapshotResult.stderr).toBe(0);
        const snapshot = JSON.parse(snapshotResult.stdout);
        expect(Object.keys(snapshot)).toEqual([
            "planPath",
            "body",
            "planBase",
            "failureModes",
            "implementationTasks",
            "decisionAuditTrail",
            "caseReport",
            "designEvidence",
            "proposedDesign",
            "approvedDesignDirection",
        ]);
        expect(snapshot.planPath).toBe(plan);
        expect(snapshot.body).toBe(content);
        expect(snapshot.planBase).toEqual({
            supersedes: null,
            restorePoint: null,
            sections: {
                problemStatement: "Build it.",
                motivation: null,
                constraints: null,
                narrowestWedge: null,
                nonGoals: null,
                premises: null,
                approachesConsidered: null,
                recommendedApproach: null,
                risksAndDrawbacks: null,
                dependencies: null,
                openQuestions: null,
                successCriteria: null,
                distributionPlan: null,
                nextSteps: null,
            },
            independentReviewEvidence: null,
        });
        expect(snapshot.failureModes[0].codePath).toBe("create");
        expect(snapshot.implementationTasks.tasks[0].id).toBe("T1");
        expect(snapshot.decisionAuditTrail[0].index).toBe(1);
        expect(snapshot.caseReport).toBeNull();
        expect(snapshot.designEvidence).toEqual({
            designReviewRunId: null,
            approvedMockups: [],
        });
        expect(snapshot.proposedDesign).toBeNull();
        expect(snapshot.approvedDesignDirection).toBeNull();
        expect(snapshotResult.stdout.endsWith("\n")).toBe(true);
    });

    test("rejects malformed embedded CASE data from a durable snapshot", () => {
        const {plan} = fixture();
        writeFileSync(plan, [
            "# Plan",
            "",
            "## Problem Statement",
            "Build it.",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Partial",
            "Given input",
            "When it runs",
            "",
        ].join("\n"));

        const result = run("snapshot-durable", plan);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("INVALID_CASE");
        expect(result.stdout).toBe("");
    });

    test("distinguishes absent optional Plan nodes from malformed persisted content", () => {
        const {plan} = fixture();
        expect(run("failure-modes-read", plan)).toEqual({
            status: 3,
            stdout: "NO_FAILURE_MODES\n",
            stderr: "",
        });
        expect(run("implementation-tasks-read", plan)).toEqual({
            status: 3,
            stdout: "NO_IMPLEMENTATION_TASKS\n",
            stderr: "",
        });
        expect(run("decision-audit-read", plan)).toEqual({
            status: 3,
            stdout: "NO_DECISION_AUDIT_TRAIL\n",
            stderr: "",
        });

        writeFileSync(plan, "# Plan\n\n## Implementation Tasks\nLater.\n");
        const malformed = run("implementation-tasks-read", plan);
        expect(malformed.status).toBe(2);
        expect(malformed.stderr).toContain(
            "Implementation Tasks must contain task records or one italic placeholder",
        );
    });

    test("rejects an invalid CASE before changing the plan", () => {
        const {plan, body} = fixture();
        const before = readFileSync(plan, "utf8");
        writeFileSync(body, "### S1: Partial\nGiven input\nWhen it runs\n");
        const result = run("case-replace", plan, body);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("INVALID_CASE");
        expect(readFileSync(plan, "utf8")).toBe(before);
    });

    test("atomically replaces a complete validated plan", () => {
        const {dir, plan} = fixture();
        const before = statSync(plan).ino;
        const text = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the corrected requirement.",
            "",
            "## PARAX REVIEW REPORT",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Build it",
            "Given valid input",
            "When it runs",
            "Then it returns HTTP 200",
            "",
        ].join("\n");
        const staged = stageRevision(plan, text);

        expect(run("plan-replace", plan, staged.body)).toEqual({
            status: 0,
            stdout: "PLAN_REPLACED\n",
            stderr: "",
        });
        expect(readFileSync(plan, "utf8")).toBe(text);
        expect(existsSync(staged.body)).toBe(false);
        expect(statSync(plan).ino).not.toBe(before);
        expect(readdirSync(dir).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
            .toBe(false);
    });

    test("preserves the durable mode and creates private revision staging files", () => {
        const {plan} = fixture();
        chmodSync(plan, 0o640);
        const revised = "# Plan\n\n## Problem Statement\nPreserve the file mode.\n";
        const staged = stageRevision(plan, revised);

        expect(statSync(staged.body).mode & 0o777).toBe(0o600);
        expect(run("plan-replace", plan, staged.body).status).toBe(0);
        expect(statSync(plan).mode & 0o777).toBe(0o640);
        expect(readFileSync(plan, "utf8")).toBe(revised);
    });

    test("cleans only abandoned managed atomic temporary files", () => {
        const {home, plan} = fixture();
        const atomicId = "123e4567-e89b-42d3-a456-426614174000";
        const durableTemp = `${plan}.99999999.${atomicId}.tmp`;
        const unrelatedDurableTemp = `${plan}.manual.tmp`;
        writeFileSync(durableTemp, "abandoned\n");
        writeFileSync(unrelatedDurableTemp, "preserve\n");

        expect(run("snapshot-durable", plan).status).toBe(0);
        expect(existsSync(durableTemp)).toBe(false);
        expect(readFileSync(unrelatedDurableTemp, "utf8")).toBe("preserve\n");

        const tempDir = join(home, ".parax", "tmp");
        mkdirSync(tempDir, {recursive: true});
        const stagedPrefix = `plan-revision-1-${atomicId}.md`;
        const abandonedBody = join(tempDir, `${stagedPrefix}.99999999.${atomicId}.tmp`);
        const activeWriter = join(tempDir, `${stagedPrefix}.${process.pid}.${atomicId}.tmp`);
        const unrelatedStagedTemp = join(tempDir, `${stagedPrefix}.manual.tmp`);
        for (const path of [abandonedBody, activeWriter, unrelatedStagedTemp]) {
            writeFileSync(path, "temporary\n");
        }

        expect(run("revision-prepare", plan).status).toBe(0);
        expect(existsSync(abandonedBody)).toBe(false);
        expect(readFileSync(activeWriter, "utf8")).toBe("temporary\n");
        expect(readFileSync(unrelatedStagedTemp, "utf8")).toBe("temporary\n");
    });

    test("serializes staged writers with final publication without losing successful edits", async () => {
        const fx = fixture();
        writeFileSync(
            fx.plan,
            `# Plan\n\n## Problem Statement\n${"x".repeat(2 * 1024 * 1024)}\n`,
        );
        const report = join(fx.dir, "review.md");
        writeFileSync(report, "NO UNRESOLVED DECISIONS\n");
        const staged = stageRevision(fx.plan, readFileSync(fx.plan, "utf8"));
        const options = {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe" as const,
            stderr: "pipe" as const,
        };

        const writer = Bun.spawn([
            process.execPath,
            CLI,
            "report-replace-staged",
            staged.body,
            report,
        ], options);
        const publisher = Bun.spawn([
            process.execPath,
            CLI,
            "plan-replace",
            fx.plan,
            staged.body,
        ], options);
        const [writerResult, publisherResult] = await Promise.all([
            Promise.all([
                writer.exited,
                new Response(writer.stdout).text(),
                new Response(writer.stderr).text(),
            ]),
            Promise.all([
                publisher.exited,
                new Response(publisher.stdout).text(),
                new Response(publisher.stderr).text(),
            ]),
        ]);

        expect(publisherResult[0], publisherResult[2]).toBe(0);
        expect(publisherResult[1]).toBe("PLAN_REPLACED\n");
        const persisted = readFileSync(fx.plan, "utf8");
        if (writerResult[0] === 0) {
            expect(writerResult[1]).toBe("REVIEW_REPORT_REPLACED\n");
            expect(persisted).toContain("## PARAX REVIEW REPORT");
        } else {
            expect(writerResult[2]).toMatch(/INVALID_STAGED_PLAN_PATH|UNREADABLE_PLAN/);
            expect(persisted).not.toContain("## PARAX REVIEW REPORT");
        }
        expect(run("check-durable", fx.plan).status).toBe(0);
        expect(existsSync(`${staged.body}.lock`)).toBe(false);
    });

    test("preserves distinct section writes from concurrent processes", async () => {
        const fx = fixture();
        const {dir, plan} = fx;
        const review = join(dir, "review.md");
        const proposal = join(dir, "proposal.json");
        const direction = join(dir, "direction.md");
        writeFileSync(
            plan,
            `# Plan\n\n## Problem Statement\n${"x".repeat(8 * 1024 * 1024)}\n`,
        );
        writeFileSync(review, "NO UNRESOLVED DECISIONS\n");
        writeDesignInput(proposal, "Concurrent Fixture", "Concurrent context.");
        writeFileSync(
            direction,
            "- **Run ID:** consultation-concurrent\n- **Direction:** Preserve every section\n",
        );

        const children = [
            ["report-replace", plan, review],
            ["design-proposal-replace", plan, proposal],
            ["design-direction-replace", plan, direction],
        ].map((args) => Bun.spawn([process.execPath, CLI, ...args], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));
        expect(results).toEqual(Array.from({length: 3}, () => ({exitCode: 0, stderr: ""})));

        const persisted = readFileSync(plan, "utf8");
        expect(persisted).toContain("NO UNRESOLVED DECISIONS");
        expect(persisted).toContain("# Design System — Concurrent Fixture");
        expect(persisted).toContain("consultation-concurrent");
        expect(run("check", plan).stdout).toBe("VALID_PLAN_ARTIFACT\n");
        expect(readdirSync(dir).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
            .toBe(false);
    });

    test("keeps the current plan visible after a failed staged revision and accepts a corrected rerun", () => {
        const {plan} = fixture();
        const before = readFileSync(plan, "utf8");
        const invalid = [
            "# Plan",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Build it",
            "Given input",
            "When it runs",
            "Then it works",
            "",
            "## Notes",
            "Misplaced after CASE.",
            "",
        ].join("\n");
        const staged = stageRevision(plan, invalid);

        expect(locate(plan)).toBe(`PLAN: ${plan}`);
        const rejected = run("plan-replace", plan, staged.body);
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain("INVALID_PLAN_ARTIFACT");
        expect(readFileSync(plan, "utf8")).toBe(before);
        expect(readFileSync(staged.body, "utf8")).toBe(invalid);
        expect(locate(plan)).toBe(`PLAN: ${plan}`);

        const corrected = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the corrected requirement.",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Build it",
            "Given input",
            "When it runs",
            "Then it returns HTTP 200",
            "",
        ].join("\n");
        writeFileSync(staged.body, corrected);
        expect(run("plan-replace", plan, staged.body)).toEqual({
            status: 0,
            stdout: "PLAN_REPLACED\n",
            stderr: "",
        });
        expect(readFileSync(plan, "utf8")).toBe(corrected);
        expect(existsSync(staged.body)).toBe(false);
        expect(locate(plan)).toBe(`PLAN: ${plan}`);
    });

    test("rejects durable writes outside the canonical Plan directory", () => {
        const {root, plan, body} = fixture();
        const outside = join(root, "outside-plan.md");
        const content = readFileSync(plan, "utf8");
        writeFileSync(outside, content);

        const result = run("case-replace", outside, body);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PLAN: INVALID_PLAN_PATH");
        expect(readFileSync(outside, "utf8")).toBe(content);
        expect(readFileSync(plan, "utf8")).toBe(content);
    });

    test("keeps durable and staged writer targets separate", () => {
        const {dir, plan} = fixture();
        const proposal = join(dir, "proposal.json");
        const current = readFileSync(plan, "utf8");
        writeDesignInput(proposal, "Staged Fixture", "Staged context.");
        const staged = stageRevision(plan, current);

        const stagedAgainstDurable = run("design-proposal-replace-staged", plan, proposal);
        expect(stagedAgainstDurable.status).toBe(2);
        expect(stagedAgainstDurable.stderr).toContain("PLAN: INVALID_STAGED_PLAN_PATH");
        const durableAgainstStaged = run("design-proposal-replace", staged.body, proposal);
        expect(durableAgainstStaged.status).toBe(2);
        expect(durableAgainstStaged.stderr).toContain("PLAN: INVALID_PLAN_PATH");
        expect(readFileSync(plan, "utf8")).toBe(current);
        expect(readFileSync(staged.body, "utf8")).toBe(current);

        expect(run("design-proposal-replace-staged", staged.body, proposal)).toEqual({
            status: 0,
            stdout: "DESIGN_PROPOSAL_REPLACED\n",
            stderr: "",
        });
        expect(readFileSync(plan, "utf8")).toBe(current);
        expect(readFileSync(staged.body, "utf8")).toContain("# Design System — Staged Fixture");
        expect(run("plan-replace", plan, staged.body).status).toBe(0);
        expect(readFileSync(plan, "utf8")).toContain("# Design System — Staged Fixture");
    });

    test("renders the fixed Plan base and restore metadata from closed semantic input", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan, readFileSync(plan, "utf8"));
        const input = join(root, "plan-base.json");
        const restore = captureRestore(plan);
        writeFileSync(input, `${JSON.stringify({
            supersedes: null,
            restorePoint: restore,
            sections: {
                problemStatement: "Build the reliable behavior.",
                motivation: "Users need deterministic results.",
                constraints: null,
                narrowestWedge: "Publish one complete revision.",
                nonGoals: null,
                premises: "The repository is writable.",
                approachesConsidered: "Compare the typed and ad hoc writers.",
                recommendedApproach: "Use the typed Plan writer.",
                risksAndDrawbacks: "Malformed drafts are rejected.",
                dependencies: "None.",
                openQuestions: null,
                successCriteria: "The semantic input round-trips exactly.",
                distributionPlan: "Ship the generated Skills.",
                nextSteps: "Run the planning review chain.",
            },
            independentReviewEvidence: "The outside voice challenged the failure path.",
        })}\n`);

        expect(run("restore-point-replace-staged", staged.body, restore)).toEqual({
            status: 0,
            stdout: "PLAN_RESTORE_POINT_REPLACED\n",
            stderr: "",
        });
        expect(run("plan-base-replace-staged", staged.body, input)).toEqual({
            status: 0,
            stdout: "PLAN_BASE_REPLACED\n",
            stderr: "",
        });
        expect(JSON.parse(run("plan-base-read", staged.body).stdout)).toEqual({
            supersedes: null,
            restorePoint: restore,
            sections: {
                problemStatement: "Build the reliable behavior.",
                motivation: "Users need deterministic results.",
                constraints: null,
                narrowestWedge: "Publish one complete revision.",
                nonGoals: null,
                premises: "The repository is writable.",
                approachesConsidered: "Compare the typed and ad hoc writers.",
                recommendedApproach: "Use the typed Plan writer.",
                risksAndDrawbacks: "Malformed drafts are rejected.",
                dependencies: "None.",
                openQuestions: null,
                successCriteria: "The semantic input round-trips exactly.",
                distributionPlan: "Ship the generated Skills.",
                nextSteps: "Run the planning review chain.",
            },
            independentReviewEvidence: "The outside voice challenged the failure path.",
        });

        expect(readFileSync(plan, "utf8")).toBe("# Plan\n\n## Problem Statement\nBuild it.\n");
        const rendered = readFileSync(staged.body, "utf8");
        expect(rendered).toContain(
            `# Plan\n\n<!-- /autoplan restore point: ${restore} -->\n\n## Problem Statement`,
        );
        expect(rendered).toContain(
            "## Problem Statement\n\nBuild the reliable behavior.",
        );
        expect(rendered).toContain(
            "## Independent Review Evidence\n\nThe outside voice challenged the failure path.",
        );
        expect(run("check", staged.body).status).toBe(0);
        expect(run("plan-replace", plan, staged.body).status).toBe(0);
        expect(readFileSync(plan, "utf8")).toBe(rendered);
    });

    test("rejects invalid restore metadata paths without changing either Plan copy", () => {
        const {root, dir, plan} = fixture();
        const staged = stageRevision(plan, readFileSync(plan, "utf8"));
        const outside = join(root, "tester-main-autoplan-restore-20260820-000001.md");
        const wrongName = join(dir, "restore.md");
        const missing = join(dir, "tester-main-autoplan-restore-20260820-000002.md");
        writeFileSync(outside, "restore\n");
        writeFileSync(wrongName, "restore\n");
        const durableBefore = readFileSync(plan, "utf8");
        const stagedBefore = readFileSync(staged.body, "utf8");

        for (const restore of [outside, wrongName, missing]) {
            const result = run("restore-point-replace-staged", staged.body, restore);
            expect(result.status, restore).toBe(2);
            expect(result.stderr, restore).toContain("PLAN: INVALID_RESTORE_POINT_PATH");
            expect(readFileSync(plan, "utf8"), restore).toBe(durableBefore);
            expect(readFileSync(staged.body, "utf8"), restore).toBe(stagedBefore);
        }
    });

    test("rejects malformed or stale restore metadata without changing the staged Plan", () => {
        const malformedFixture = fixture();
        const malformedStage = stageRevision(
            malformedFixture.plan,
            readFileSync(malformedFixture.plan, "utf8"),
        );
        const malformedRestore = captureRestore(malformedFixture.plan);
        writeFileSync(
            malformedRestore,
            readFileSync(malformedRestore, "utf8").replace("## Re-run Instructions", "## Notes"),
        );
        const malformedBefore = readFileSync(malformedStage.body, "utf8");
        const malformed = run(
            "restore-point-replace-staged",
            malformedStage.body,
            malformedRestore,
        );
        expect(malformed.status).toBe(2);
        expect(malformed.stderr).toContain("fixed nodes are missing or duplicated");
        expect(readFileSync(malformedStage.body, "utf8")).toBe(malformedBefore);

        const staleFixture = fixture();
        const staleStage = stageRevision(staleFixture.plan, readFileSync(staleFixture.plan, "utf8"));
        writeFileSync(staleFixture.plan, "# Plan\n\n## Problem Statement\nChanged concurrently.\n");
        const staleRestore = captureRestore(staleFixture.plan);
        const staleBefore = readFileSync(staleStage.body, "utf8");
        const stale = run("restore-point-replace-staged", staleStage.body, staleRestore);
        expect(stale.status).toBe(2);
        expect(stale.stderr).toContain("PLAN: RESTORE_POINT_MISMATCH");
        expect(readFileSync(staleStage.body, "utf8")).toBe(staleBefore);
    });

    test("renders fixed engineering nodes from closed semantic JSON inputs", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan, readFileSync(plan, "utf8"));
        const failureInput = join(root, "failure-modes.json");
        const taskInput = join(root, "implementation-tasks.json");
        const decisionInput = join(root, "decision-audit.json");
        writeFileSync(failureInput, `${JSON.stringify([{
            codePath: "create",
            failure: "Storage fails",
            rescued: "yes",
            rescueAction: "Show error",
            userSees: "Clear error",
            test: "failure test",
        }])}\n`);
        writeFileSync(taskInput, `${JSON.stringify({
            tasks: [{
                checked: false,
                priority: "P1",
                component: "storage",
                title: "Handle failed writes",
                surfacedBy: "plan-eng-review",
                files: ["src/storage.ts", "test/storage.test.ts"],
                verify: "bun test test/storage.test.ts",
            }],
            placeholder: null,
        })}\n`);
        writeFileSync(decisionInput, `${JSON.stringify({
            phase: "plan-review",
            decision: "Keep errors explicit",
            classification: "Mechanical",
            principle: "P5",
            rationale: "Users need clear failures",
        })}\n`);

        expect(run("failure-modes-replace-staged", staged.body, failureInput)).toEqual({
            status: 0,
            stdout: "FAILURE_MODES_REPLACED\n",
            stderr: "",
        });
        expect(run("implementation-tasks-replace-staged", staged.body, taskInput)).toEqual({
            status: 0,
            stdout: "IMPLEMENTATION_TASKS_REPLACED\n",
            stderr: "",
        });
        expect(run("decision-audit-append-staged", staged.body, decisionInput)).toEqual({
            status: 0,
            stdout: "DECISION_AUDIT_APPENDED\n",
            stderr: "",
        });
        expect(run("decision-audit-append-staged", staged.body, decisionInput)).toEqual({
            status: 0,
            stdout: "DECISION_AUDIT_APPENDED\n",
            stderr: "",
        });

        expect(readFileSync(plan, "utf8")).toBe("# Plan\n\n## Problem Statement\nBuild it.\n");
        const rendered = readFileSync(staged.body, "utf8");
        expect(rendered.match(/^## Failure Modes$/gm)).toHaveLength(1);
        expect(rendered.match(/^## Implementation Tasks$/gm)).toHaveLength(1);
        expect(rendered.match(/^## Decision Audit Trail$/gm)).toHaveLength(1);
        expect(rendered).toContain(
            "- [ ] **T1 (P1)** — storage — Handle failed writes\n" +
            "  - Surfaced by: plan-eng-review\n" +
            "  - Files: src/storage.ts, test/storage.test.ts\n" +
            "  - Verify: bun test test/storage.test.ts",
        );
        expect(JSON.parse(run("decision-audit-read", staged.body).stdout)).toHaveLength(1);
        expect(run("check", staged.body).status).toBe(0);

        expect(run("plan-replace", plan, staged.body).status).toBe(0);
        expect(readFileSync(plan, "utf8")).toBe(rendered);
    });

    test("rejects malformed semantic JSON without changing staged or durable Plan bytes", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan, readFileSync(plan, "utf8"));
        const input = join(root, "invalid-semantic-input.json");
        const cases = [
            {
                command: "plan-base-replace-staged",
                value: {},
                error: "expected only supersedes, restorePoint, sections, independentReviewEvidence",
            },
            {
                command: "plan-base-replace-staged",
                value: {
                    supersedes: null,
                    restorePoint: null,
                    sections: {
                        problemStatement: "Body.\n\n## Injected\nInvalid.",
                        motivation: null,
                        constraints: null,
                        narrowestWedge: null,
                        nonGoals: null,
                        premises: null,
                        approachesConsidered: null,
                        recommendedApproach: null,
                        risksAndDrawbacks: null,
                        dependencies: null,
                        openQuestions: null,
                        successCriteria: null,
                        distributionPlan: null,
                        nextSteps: null,
                    },
                    independentReviewEvidence: null,
                },
                error: "cannot contain a first- or second-level heading",
            },
            {
                command: "failure-modes-replace-staged",
                value: {},
                error: "expected non-empty array",
            },
            {
                command: "failure-modes-replace-staged",
                value: [{
                    codePath: "create",
                    failure: "Fails",
                    rescued: "maybe",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                }],
                error: "invalid rescued value",
            },
            {
                command: "failure-modes-replace-staged",
                value: [{
                    codePath: "create",
                    failure: "Fails",
                    rescued: "yes",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                    extra: "unknown",
                }],
                error: "expected only codePath, failure, rescued, rescueAction, userSees, test",
            },
            {
                command: "failure-modes-replace-staged",
                value: [{
                    codePath: "create|update",
                    failure: "Fails",
                    rescued: "yes",
                    rescueAction: "Show error",
                    userSees: "Error",
                    test: "failure test",
                }],
                error: "must be one non-empty Markdown table cell",
            },
            {
                command: "implementation-tasks-replace-staged",
                value: [],
                error: "expected object",
            },
            {
                command: "implementation-tasks-replace-staged",
                value: {tasks: [], placeholder: null, extra: true},
                error: "expected only tasks, placeholder",
            },
            {
                command: "implementation-tasks-replace-staged",
                value: {tasks: [{
                    checked: false,
                    priority: "P0",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 has invalid fields",
            },
            {
                command: "implementation-tasks-replace-staged",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    files: [],
                    verify: "bun test",
                }], placeholder: null},
                error: "row 1 requires files",
            },
            {
                command: "implementation-tasks-replace-staged",
                value: {tasks: [], placeholder: null},
                error: "requires tasks or one placeholder",
            },
            {
                command: "implementation-tasks-replace-staged",
                value: {tasks: [{
                    checked: false,
                    priority: "P1",
                    component: "storage",
                    title: "Task",
                    surfacedBy: "review",
                    files: ["src/storage.ts"],
                    verify: "bun test",
                }], placeholder: "No tasks."},
                error: "requires tasks or one placeholder",
            },
            {
                command: "decision-audit-append-staged",
                value: {
                    phase: "plan-review",
                    decision: "Decision",
                    classification: "Mechanical",
                    principle: "P5",
                },
                error: "expected only phase, decision, classification, principle, rationale",
            },
            {
                command: "decision-audit-append-staged",
                value: {
                    phase: "plan-review",
                    decision: "Decision\ncontinued",
                    classification: "Mechanical",
                    principle: "P5",
                    rationale: "Reason",
                },
                error: "must be one non-empty Markdown table cell",
            },
        ];
        const durableBefore = readFileSync(plan, "utf8");
        for (const entry of cases) {
            writeFileSync(input, `${JSON.stringify(entry.value)}\n`);
            const stagedBefore = readFileSync(staged.body, "utf8");
            const result = run(entry.command, staged.body, input);
            expect(result.status, entry.command).toBe(2);
            expect(result.stderr, entry.command).toContain(entry.error);
            expect(readFileSync(staged.body, "utf8"), entry.command).toBe(stagedBefore);
            expect(readFileSync(plan, "utf8"), entry.command).toBe(durableBefore);
        }

        writeFileSync(input, "{\n");
        const invalidJson = run("decision-audit-append-staged", staged.body, input);
        expect(invalidJson.status).toBe(2);
        expect(invalidJson.stderr).toContain("INVALID_DECISION_AUDIT_INPUT: expected JSON");
        expect(readFileSync(staged.body, "utf8")).toBe(durableBefore);
    });

    test("preserves concurrent decision audit appends and deduplicates an exact retry", async () => {
        const fx = fixture();
        const staged = stageRevision(fx.plan, readFileSync(fx.plan, "utf8"));
        const firstInput = join(fx.root, "decision-first.json");
        const secondInput = join(fx.root, "decision-second.json");
        const first = {
            phase: "plan-review",
            decision: "Keep errors explicit",
            classification: "Mechanical",
            principle: "P5",
            rationale: "Users need clear failures",
        };
        const second = {
            phase: "plan-eng-review",
            decision: "Keep atomic publication",
            classification: "Judgment",
            principle: "P2",
            rationale: "Concurrent writes must survive",
        };
        writeFileSync(firstInput, `${JSON.stringify(first)}\n`);
        writeFileSync(secondInput, `${JSON.stringify(second)}\n`);
        const options = {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe" as const,
            stderr: "pipe" as const,
        };
        const children = [firstInput, secondInput, firstInput].map((input) => Bun.spawn([
            process.execPath,
            CLI,
            "decision-audit-append-staged",
            staged.body,
            input,
        ], options));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));

        expect(results).toEqual(Array.from({length: 3}, () => ({
            exitCode: 0,
            stdout: "DECISION_AUDIT_APPENDED\n",
            stderr: "",
        })));
        const rows = JSON.parse(run("decision-audit-read", staged.body).stdout) as Array<{
            index: number;
            decision: string;
        }>;
        expect(rows).toHaveLength(2);
        expect(rows.map((row) => row.index)).toEqual([1, 2]);
        expect(rows.map((row) => row.decision).sort()).toEqual([
            "Keep atomic publication",
            "Keep errors explicit",
        ]);
        expect(run("check", staged.body).status).toBe(0);
        expect(readFileSync(fx.plan, "utf8")).toBe("# Plan\n\n## Problem Statement\nBuild it.\n");
    });

    test("preserves concurrent base and tail staged writes", async () => {
        const fx = fixture();
        const staged = stageRevision(fx.plan, readFileSync(fx.plan, "utf8"));
        const baseInput = join(fx.root, "plan-base.json");
        const failureInput = join(fx.root, "failure-modes.json");
        writeFileSync(baseInput, `${JSON.stringify({
            supersedes: null,
            restorePoint: null,
            sections: {
                problemStatement: "Build the concurrent behavior.",
                motivation: null,
                constraints: null,
                narrowestWedge: null,
                nonGoals: null,
                premises: null,
                approachesConsidered: null,
                recommendedApproach: "Serialize every staged writer.",
                risksAndDrawbacks: null,
                dependencies: null,
                openQuestions: null,
                successCriteria: null,
                distributionPlan: null,
                nextSteps: null,
            },
            independentReviewEvidence: null,
        })}\n`);
        writeFileSync(failureInput, `${JSON.stringify([{
            codePath: "create",
            failure: "Concurrent write fails",
            rescued: "yes",
            rescueAction: "Keep both staged changes",
            userSees: "The complete revision",
            test: "concurrent writer test",
        }])}\n`);
        const options = {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe" as const,
            stderr: "pipe" as const,
        };
        const children = [
            ["plan-base-replace-staged", baseInput],
            ["failure-modes-replace-staged", failureInput],
        ].map(([command, input]) => Bun.spawn([
            process.execPath,
            CLI,
            command!,
            staged.body,
            input!,
        ], options));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));

        expect(results).toEqual([
            {exitCode: 0, stdout: "PLAN_BASE_REPLACED\n", stderr: ""},
            {exitCode: 0, stdout: "FAILURE_MODES_REPLACED\n", stderr: ""},
        ]);
        expect(JSON.parse(run("plan-base-read", staged.body).stdout).sections).toMatchObject({
            problemStatement: "Build the concurrent behavior.",
            recommendedApproach: "Serialize every staged writer.",
        });
        expect(JSON.parse(run("failure-modes-read", staged.body).stdout)).toHaveLength(1);
        expect(run("check", staged.body).status).toBe(0);
        expect(readFileSync(fx.plan, "utf8")).toBe("# Plan\n\n## Problem Statement\nBuild it.\n");
    });

    test("aggregates retained Autoplan task inputs in fixed phase order", () => {
        const {root, plan} = fixture();
        const staged = stageRevision(plan, readFileSync(plan, "utf8"));
        const planReview = join(root, "plan-review-tasks.json");
        const designReview = join(root, "design-review-tasks.json");
        const engineeringReview = join(root, "plan-eng-review-tasks.json");
        const task = (
            surfacedBy: string,
            priority: "P1" | "P2",
            component: string,
            title: string,
            files: string[],
        ) => ({
            tasks: [{
                checked: false,
                priority,
                component,
                title,
                surfacedBy,
                files,
                verify: "bun test",
            }],
            placeholder: null,
        });
        writeFileSync(
            planReview,
            `${JSON.stringify(task(
                "plan-review — Shared finding",
                "P2",
                "shared",
                "Implement shared behavior",
                ["src/shared.ts"],
            ))}\n`,
        );
        writeFileSync(
            designReview,
            `${JSON.stringify(task(
                "design-review — Design finding",
                "P1",
                "shared",
                "Implement shared behavior",
                ["src/shared.ts"],
            ))}\n`,
        );
        writeFileSync(
            engineeringReview,
            `${JSON.stringify(task(
                "plan-eng-review — Engineering finding",
                "P2",
                "storage",
                "Handle failed writes",
                ["src/storage.ts"],
            ))}\n`,
        );

        expect(run(
            "implementation-tasks-aggregate-autoplan-staged",
            staged.body,
            planReview,
            designReview,
            engineeringReview,
        )).toEqual({
            status: 0,
            stdout: "AUTOPLAN_IMPLEMENTATION_TASKS_AGGREGATED\n",
            stderr: "",
        });
        const parsed = JSON.parse(run("implementation-tasks-read", staged.body).stdout);
        expect(parsed.tasks).toHaveLength(2);
        expect(parsed.tasks[0]).toMatchObject({
            id: "T1",
            priority: "P1",
            surfacedBy: "design-review — Design finding",
        });
        expect(parsed.tasks[1]).toMatchObject({
            id: "T2",
            component: "storage",
            surfacedBy: "plan-eng-review — Engineering finding",
        });

        const before = readFileSync(staged.body, "utf8");
        writeFileSync(
            engineeringReview,
            `${JSON.stringify(task(
                "plan-review — Wrong phase",
                "P2",
                "storage",
                "Wrong lineage",
                ["src/storage.ts"],
            ))}\n`,
        );
        const rejected = run(
            "implementation-tasks-aggregate-autoplan-staged",
            staged.body,
            planReview,
            "none",
            engineeringReview,
        );
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain(
            "PLAN: AUTOPLAN_TASK_PHASE_MISMATCH: plan-eng-review",
        );
        expect(readFileSync(staged.body, "utf8")).toBe(before);
    });

    test("stages CASE and review report updates before one durable publication", () => {
        const {dir, plan, body} = fixture();
        const current = readFileSync(plan, "utf8");
        const report = join(dir, "review.md");
        writeFileSync(report, "NO UNRESOLVED DECISIONS\n");
        const staged = stageRevision(plan, current);

        expect(run("case-replace-staged", staged.body, body)).toEqual({
            status: 0,
            stdout: "CASE_REPLACED\n",
            stderr: "",
        });
        expect(run("report-replace-staged", staged.body, report)).toEqual({
            status: 0,
            stdout: "REVIEW_REPORT_REPLACED\n",
            stderr: "",
        });
        expect(readFileSync(plan, "utf8")).toBe(current);
        expect(readFileSync(staged.body, "utf8")).toContain("## PARAX REVIEW REPORT");
        expect(readFileSync(staged.body, "utf8")).toContain("## PARAX CASE REPORT");

        expect(run("plan-replace", plan, staged.body).status).toBe(0);
        expect(readFileSync(plan, "utf8")).toContain("## PARAX REVIEW REPORT");
        expect(readFileSync(plan, "utf8")).toContain("## PARAX CASE REPORT");
    });

    test("replaces and reads approved Design proposal sections without hand-editing the Plan", () => {
        const {dir, plan} = fixture();
        const proposal = join(dir, "design-system-input.json");
        const direction = join(dir, "direction.md");
        const input = designInput("Fixture");
        writeFileSync(proposal, `${JSON.stringify(input, null, 2)}\n`);
        writeFileSync(direction, "- **Run ID:** consultation-fixture\n- **Direction:** Use the approved system\n");

        expect(run("design-proposal-replace", plan, proposal)).toEqual({
            status: 0,
            stdout: "DESIGN_PROPOSAL_REPLACED\n",
            stderr: "",
        });
        expect(run("design-direction-replace", plan, direction)).toEqual({
            status: 0,
            stdout: "DESIGN_DIRECTION_REPLACED\n",
            stderr: "",
        });
        expect(run("design-proposal-read", plan).stdout).toBe(
            renderDesignSystemInput(input).content,
        );

        const updatedInput: DesignSystemInput = {
            ...input,
            color: "Use the approved blue primary palette.",
            decision: {
                date: "2026-08-31",
                decision: "Primary color",
                rationale: "Approved blue for primary actions.",
            },
        };
        writeFileSync(proposal, `${JSON.stringify(updatedInput, null, 2)}\n`);
        expect(run("design-proposal-replace", plan, proposal).status).toBe(0);
        const updated = renderDesignSystemInput(
            updatedInput,
            renderDesignSystemInput(input),
        ).content;
        expect(run("design-proposal-read", plan).stdout).toBe(updated);
        expect(run("design-proposal-replace", plan, proposal).status).toBe(0);
        expect(run("design-proposal-read", plan).stdout).toBe(updated);
        expect(updated.match(/^\| 2026-/gm)).toHaveLength(2);

        writeFileSync(proposal, `${JSON.stringify({
            ...updatedInput,
            project: "Renamed Fixture",
        }, null, 2)}\n`);
        const renamed = run("design-proposal-replace", plan, proposal);
        expect(renamed.status).toBe(2);
        expect(renamed.stderr).toContain("project name cannot change");
        expect(run("design-proposal-read", plan).stdout).toBe(updated);
        expect(run("design-direction-read", plan).stdout).toBe(readFileSync(direction, "utf8"));
        expect(run("check", plan).stdout).toBe("VALID_PLAN_ARTIFACT\n");
    });

    test("rejects an empty staged Plan revision without changing the selected Plan", () => {
        const {plan} = fixture();
        const before = readFileSync(plan, "utf8");
        const staged = stageRevision(plan, "  \n\t\n");

        const result = run("plan-replace", plan, staged.body);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("Plan artifact cannot be empty");
        expect(readFileSync(plan, "utf8")).toBe(before);
        expect(readFileSync(staged.body, "utf8")).toBe("  \n\t\n");
    });

    test("rejects an empty review report without changing the selected Plan", () => {
        const {dir, plan} = fixture();
        const staged = join(dir, "empty-report.md");
        const before = readFileSync(plan, "utf8");
        writeFileSync(staged, "  \n");

        const result = run("report-replace", plan, staged);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PARAX REVIEW REPORT cannot be empty");
        expect(readFileSync(plan, "utf8")).toBe(before);
    });

    test("reports an absent CASE without fabricating content", () => {
        const {plan} = fixture();
        const result = run("case-read", plan);
        expect(result.status).toBe(3);
        expect(result.stdout).toBe("NO_CASE\n");
    });
});
