/**
 * @fileoverview 验证视觉比较的来源、评分、封存和证据回读
 */
import {findProject, withParaxDbReadOnly, withProjectWrite} from "../lib/db";
import {createQaRun} from "../lib/services/qa";
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

import {
    createVisualComparison,
    finalizeVisualComparison,
    normalizeVisualComparisonAnalysis,
    parseVisualComparison,
    readOptionalVisualComparison,
    readVisualComparison,
    recordVisualComparisons,
} from "../lib/services/qa-visual-comparison.ts";

const PNG_A = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
const PNG_B = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

/**
 * 创建视觉对比产物的隔离目录和批准图片
 * @returns 运行目录与批准图片路径
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "parax-visual-comparison-"));
    roots.push(root);
    const target = join(root, process.platform === "win32" ? "approved image #target.png" : "approved image\\part|target.png");
    writeFileSync(target, PNG_A);
    const {runDir, run} = createQaRun({
        stateRoot: root, slug: "owner-repo", owner: "qa",
        plan: null, caseEvidence: {status: "NOT_PROVIDED", path: null}, designEvidence: {paths: []},
        source: {commit: "c".repeat(40), dirty: false, targetRevision: null},
        requestedTarget: "dashboard", scopeLabels: ["visual"], baselineRunId: null,
    });
    return {root, runDir: join(runDir, "evidence", "visual"), id: run.runId, target};
}

/**
 * 创建视觉对比产物
 * @param fx 视觉对比夹具
 * @param requirements 视觉目标要求
 * @returns 创建后的视觉对比产物
 */
function create(fx: ReturnType<typeof fixture>, requirements = [{
    scenarioId: "S1",
    sourcePath: fx.target,
}]): ReturnType<typeof createVisualComparison> {
    return createVisualComparison({
        runDir: fx.runDir,
        owner: {type: "qa", id: fx.id},
        context: {
            plan: "parax-plan://owner-repo/tester--main-plan-20260825-100000.md",
            casePath: "parax-case://owner-repo/tester--main-plan-20260825-100000.md",
            commit: "c".repeat(40),
            dirty: false,
        },
        requirements,
    });
}

/**
 * 写入视觉对比截图
 * @param fx 视觉对比夹具
 * @param name 截图文件名
 * @param bytes 图片字节
 * @returns 截图路径
 */
function screenshot(fx: ReturnType<typeof fixture>, name: string, bytes: Buffer): string {
    const dir = join(fx.runDir, "screenshots");
    mkdirSync(dir, {recursive: true});
    const path = join(dir, name);
    writeFileSync(path, bytes);
    return path;
}

/**
 * 改写视觉对比 JSON 以验证读取边界
 * @param fx 视觉对比夹具
 * @param mutate 对原始对象执行的变异
 */
function mutateArtifact(
    fx: ReturnType<typeof fixture>,
    mutate: (value: Record<string, unknown>) => void,
): void {
    const value = readVisualComparison(fx.runDir);
    mutate(value as unknown as Record<string, unknown>);
    withProjectWrite(fx.root, "owner-repo", (db, project) => {
        db.run("UPDATE parax_qa_runs SET visual_comparison_json = ? WHERE project_id = ? AND id = ?", [JSON.stringify(value), project, value.owner.id]);
    });
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("QA visual comparison artifact", () => {
    test.each(["targets", "screenshots"])("rejects a stored %s image linked into its sibling directory", (directory) => {
        const fx = fixture();
        const artifact = create(fx);
        const screenshotPath = screenshot(fx, "S1.png", PNG_A);
        recordVisualComparisons(fx.runDir, [{scenarioId: "S1", sourcePath: fx.target, screenshotPath}]);
        const target = artifact.requirements[0]!.targetPath;
        const [link, other] = directory === "targets" ? [target, screenshotPath] : [screenshotPath, target];
        rmSync(link);
        symlinkSync(other, link);
        expect(() => readVisualComparison(fx.runDir)).toThrow(/invalid visual comparison/i);
    });

    test("freezes the exact target and deterministically passes identical bytes", () => {
        const fx = fixture();
        create(fx);
        const artifact = readVisualComparison(fx.runDir);
        expect(artifact).toMatchObject({
            version: 1,
            owner: {type: "qa", id: fx.id},
            status: "open",
            overall: null,
            requirements: [{scenarioId: "S1", sourcePath: fx.target, width: 1, height: 1}],
            results: [],
        });
        expect(existsSync(artifact.requirements[0]!.targetPath)).toBe(true);

        const inputs = [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S1.png", PNG_A),
            comparedAt: artifact.createdAt,
        }];
        const results = recordVisualComparisons(fx.runDir, inputs);
        expect(results).toMatchObject([{status: "PASS", matchScore: 100, differences: []}]);
        expect(readVisualComparison(fx.runDir).results).toEqual(results);
        expect(recordVisualComparisons(fx.runDir, inputs)).toEqual(results);
        const finalized = finalizeVisualComparison(fx.runDir);
        expect(finalized).toMatchObject({status: "finalized", overall: "PASS"});
        expect(create(fx)).toEqual(finalized);
        expect(recordVisualComparisons(fx.runDir, inputs)).toEqual(results);
        expect(finalizeVisualComparison(fx.runDir)).toEqual(finalized);
    });

    test("reuses an identical artifact and rejects a changed target", () => {
        const fx = fixture();
        /**
         * 读取数据库中的原始视觉证据和更新时间
         */
        function stored() {
            return withParaxDbReadOnly(fx.root, db => db.query(
                "SELECT visual_comparison_json, updated_at FROM parax_qa_runs WHERE id = ?",
            ).get(fx.id));
        }
        const first = create(fx);
        const before = stored();
        expect(create(fx)).toEqual(first);
        expect(stored()).toEqual(before);

        writeFileSync(fx.target, PNG_B);
        expect(() => create(fx)).toThrow(/identity conflict/i);
        expect(readVisualComparison(fx.runDir)).toEqual(first);
    });

    test("rejects unknown fields at every stored object boundary", () => {
        const mutations: Array<{
            label: string;
            mutate: (value: Record<string, unknown>) => void;
        }> = [
            {
                label: "artifact",
                mutate: (value) => {
                    value.unexpected = true;
                },
            },
            {
                label: "owner",
                mutate: (value) => {
                    (value.owner as Record<string, unknown>).unexpected = true;
                },
            },
            {
                label: "context",
                mutate: (value) => {
                    (value.context as Record<string, unknown>).unexpected = true;
                },
            },
            {
                label: "requirement",
                mutate: (value) => {
                    const [requirement] = value.requirements as Array<Record<string, unknown>>;
                    requirement!.unexpected = true;
                },
            },
            {
                label: "result",
                mutate: (value) => {
                    const [result] = value.results as Array<Record<string, unknown>>;
                    result!.unexpected = true;
                },
            },
            {
                label: "difference",
                mutate: (value) => {
                    const [result] = value.results as Array<Record<string, unknown>>;
                    const [difference] = result!.differences as Array<Record<string, unknown>>;
                    difference!.unexpected = true;
                },
            },
        ];
        const fx = fixture();
        create(fx);
        recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S1.png", PNG_B),
            analysis: {
                matchScore: 50,
                differences: [{
                    area: "header",
                    description: "Header geometry differs",
                    severity: "medium",
                }],
                summary: "Visible drift",
            },
        }]);
        const original = JSON.stringify(readVisualComparison(fx.runDir));
        for (const mutation of mutations) {
            const value = JSON.parse(original);
            mutation.mutate(value);
            expect(() => parseVisualComparison(fx.runDir, JSON.stringify(value)), mutation.label).toThrow("invalid visual comparison evidence");
        }
    });

    test("requires canonical Plan names and absolute approved image paths", () => {
        const invalidPlan = fixture();
        expect(() => createVisualComparison({
            runDir: invalidPlan.runDir,
            owner: {type: "qa", id: invalidPlan.id},
            context: {
                plan: join(invalidPlan.root, "plan.md"),
                casePath: join(invalidPlan.root, "case.md"),
                commit: "c".repeat(40),
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: invalidPlan.target,
            }],
        })).toThrow("invalid visual comparison context");

        expect(() => createVisualComparison({
            runDir: invalidPlan.runDir,
            owner: {type: "qa", id: invalidPlan.id},
            context: {
                plan: "parax-plan://../tester--main-plan-20260825-100000.md",
                casePath: "parax-case://../tester--main-plan-20260825-100000.md",
                commit: "c".repeat(40), dirty: false,
            },
            requirements: [{scenarioId: "S1", sourcePath: invalidPlan.target}],
        })).toThrow(/invalid visual comparison context/);

        expect(() => createVisualComparison({
            runDir: invalidPlan.runDir,
            owner: {type: "qa", id: invalidPlan.id},
            context: {
                plan: "parax-plan://owner-repo/tester-main-plan-20260825-100000.md",
                casePath: "parax-case://owner-repo/tester-main-plan-20260825-100000.md",
                commit: "c".repeat(40), dirty: false,
            },
            requirements: [{scenarioId: "S1", sourcePath: invalidPlan.target}],
        })).toThrow(/invalid visual comparison context/);

        expect(() => createVisualComparison({
            runDir: invalidPlan.runDir,
            owner: {type: "qa", id: invalidPlan.id},
            context: {
                plan: "parax-plan://owner-repo/tester--main-plan-20260825-100000.md",
                casePath: "parax-case://owner-repo/another--main-plan-20260825-100000.md",
                commit: "c".repeat(40), dirty: false,
            },
            requirements: [{scenarioId: "S1", sourcePath: invalidPlan.target}],
        })).toThrow("invalid visual comparison context");

        const invalidPath = fixture();
        expect(() => create(invalidPath, [{
            scenarioId: "S1",
            sourcePath: "relative.png",
        }])).toThrow("invalid visual comparison requirement");
    });

    test("binds target and screenshot paths to their scenario and run identity", () => {
        const targetDrift = fixture();
        create(targetDrift);
        const renamedTarget = join(targetDrift.runDir, "targets", "renamed.png");
        writeFileSync(renamedTarget, PNG_A);
        mutateArtifact(targetDrift, (value) => {
            const [requirement] = value.requirements as Array<Record<string, unknown>>;
            requirement!.targetPath = renamedTarget;
        });
        expect(() => readVisualComparison(targetDrift.runDir))
            .toThrow("invalid visual comparison evidence");

        const screenshotDrift = fixture();
        create(screenshotDrift);
        recordVisualComparisons(screenshotDrift.runDir, [{
            scenarioId: "S1",
            sourcePath: screenshotDrift.target,
            screenshotPath: screenshot(
                screenshotDrift,
                "S1.png",
                PNG_A,
            ),
        }]);
        const renamedScreenshot = screenshot(screenshotDrift, "renamed.png", PNG_A);
        mutateArtifact(screenshotDrift, (value) => {
            const [result] = value.results as Array<Record<string, unknown>>;
            result!.screenshotPath = renamedScreenshot;
        });
        expect(() => readVisualComparison(screenshotDrift.runDir))
            .toThrow("invalid visual comparison evidence");
    });

    test("rejects contradictory result fields and backward timestamps", () => {
        const contradictions: Array<{
            label: string;
            mutate: (result: Record<string, unknown>) => void;
        }> = [
            {
                label: "pass-without-score",
                mutate: (result) => {
                    result.matchScore = null;
                },
            },
            {
                label: "bytes-fail",
                mutate: (result) => {
                    result.status = "FAIL";
                },
            },
        ];
        const fx = fixture();
        create(fx);
        recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S1.png", PNG_A),
        }]);
        const original = JSON.stringify(readVisualComparison(fx.runDir));
        for (const contradiction of contradictions) {
            const value = JSON.parse(original);
            contradiction.mutate(value.results[0]);
            expect(() => parseVisualComparison(fx.runDir, JSON.stringify(value)), contradiction.label).toThrow("invalid visual comparison evidence");
        }

        const backwardResult = fixture();
        const initial = create(backwardResult);
        expect(() => recordVisualComparisons(backwardResult.runDir, [{
            scenarioId: "S1",
            sourcePath: backwardResult.target,
            screenshotPath: screenshot(
                backwardResult,
                "S1.png",
                PNG_A,
            ),
            comparedAt: new Date(Date.parse(initial.createdAt) - 1).toISOString(),
        }])).toThrow("visual comparison timestamp cannot move backward");

        const backwardFinalization = fixture();
        create(backwardFinalization);
        recordVisualComparisons(backwardFinalization.runDir, [{
            scenarioId: "S1",
            sourcePath: backwardFinalization.target,
            screenshotPath: screenshot(
                backwardFinalization,
                "S1.png",
                PNG_A,
            ),
            comparedAt: new Date(Date.now() + 60_000).toISOString(),
        }]);
        expect(() => finalizeVisualComparison(backwardFinalization.runDir)).toThrow("invalid visual comparison finalization timestamp");
    });

    test("stores completed results in requirement order", () => {
        const fx = fixture();
        create(fx, [
            {
                scenarioId: "S1",
                sourcePath: fx.target,
            },
            {
                scenarioId: "S2",
                sourcePath: fx.target,
            },
        ]);
        recordVisualComparisons(fx.runDir, [{
            scenarioId: "S2",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S2.png", PNG_A),
        }]);
        recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S1.png", PNG_A),
        }]);
        expect(readVisualComparison(fx.runDir).results.map((item) => item.scenarioId))
            .toEqual(["S1", "S2"]);
    });

    test("rejects approved targets that cannot fit the Browser screenshot boundary", () => {
        const fx = fixture();
        const oversized = Buffer.from(PNG_A);
        oversized.writeUInt32BE(1000, 16);
        oversized.writeUInt32BE(3000, 20);
        writeFileSync(fx.target, oversized);
        expect(() => create(fx, [{
            scenarioId: "S1",
            sourcePath: fx.target,
        }])).toThrow("visual target exceeds the 2000px Browser screenshot boundary");
    });

    test("trims model differences before storing them and rejects whitespace in stored evidence", () => {
        const fx = fixture();
        create(fx);
        const difference = {severity: "medium" as const, area: " header ", description: "  Missing navigation\n"};
        const analysis = {matchScore: 80, differences: [difference], summary: " Check navigation "};
        for (const field of ["area", "description"]) {
            expect(() => normalizeVisualComparisonAnalysis({...analysis, differences: [{...difference, [field]: "  "}]})).toThrow("invalid visual comparison analysis");
        }
        const inputs = [{scenarioId: "S1", sourcePath: fx.target, screenshotPath: screenshot(fx, "S1.png", PNG_B), analysis}];
        const results = recordVisualComparisons(fx.runDir, inputs);
        expect(readVisualComparison(fx.runDir).results[0]?.differences).toEqual([
            {area: "header", description: "Missing navigation", severity: "medium"},
        ]);
        finalizeVisualComparison(fx.runDir);
        expect(recordVisualComparisons(fx.runDir, inputs)).toEqual(results);
        mutateArtifact(fx, (value) => {
            (value.results as Array<Record<string, unknown>>)[0]!.differences = [difference];
        });
        expect(() => readVisualComparison(fx.runDir)).toThrow("invalid visual comparison evidence");
    });

    test("the executable policy fails low scores and high-severity differences", () => {
        const fx = fixture();
        create(fx);
        const actual = screenshot(fx, "S1.png", PNG_B);
        const low = recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            analysis: {matchScore: 69, differences: [], summary: "Visible drift"},
        }]);
        expect(low[0]!.status).toBe("FAIL");

        const high = recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            analysis: {
                matchScore: 95,
                differences: [{area: "header", description: "Primary navigation is missing", severity: "high"}],
                summary: "A blocking element is absent",
            },
        }]);
        expect(high[0]).toMatchObject({status: "FAIL", matchScore: 95, differences: [{severity: "high"}]});
        expect(readVisualComparison(fx.runDir).results).toEqual(high);
        expect(finalizeVisualComparison(fx.runDir)).toMatchObject({overall: "FAIL", results: high});
    });

    test("records comparator outages and viewport mismatches as UNVERIFIED, never PASS", () => {
        const unavailableFx = fixture();
        create(unavailableFx);
        const unavailable = recordVisualComparisons(unavailableFx.runDir, [{
            scenarioId: "S1",
            sourcePath: unavailableFx.target,
            screenshotPath: screenshot(
                unavailableFx,
                "S1.png",
                PNG_B,
            ),
            unverifiedReason: "comparator_unavailable",
        }]);
        expect(unavailable).toMatchObject([{
            status: "UNVERIFIED",
            matchScore: null,
            comparator: "codex-cli",
        }]);
        expect(finalizeVisualComparison(unavailableFx.runDir).overall)
            .toBe("UNVERIFIED");

        const mismatchFx = fixture();
        create(mismatchFx);
        const wrongViewport = Buffer.from(PNG_B);
        wrongViewport.writeUInt32BE(2, 16);
        const mismatch = recordVisualComparisons(mismatchFx.runDir, [{
            scenarioId: "S1",
            sourcePath: mismatchFx.target,
            screenshotPath: screenshot(
                mismatchFx,
                "S1.png",
                wrongViewport,
            ),
        }]);
        expect(mismatch).toMatchObject([{
            status: "UNVERIFIED",
            matchScore: null,
            comparator: "bytes",
            unverifiedReason: "viewport_mismatch",
        }]);
        expect(finalizeVisualComparison(mismatchFx.runDir).overall)
            .toBe("UNVERIFIED");
    });

    test("cannot finalize incomplete evidence or change a finalized artifact", () => {
        const fx = fixture();
        create(fx);
        expect(() => finalizeVisualComparison(fx.runDir)).toThrow("missing visual comparisons: S1");
        const actual = screenshot(fx, "S1.png", PNG_A);
        recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
        }]);
        finalizeVisualComparison(fx.runDir);
        expect(() => recordVisualComparisons(fx.runDir, [{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            comparedAt: new Date(Date.now() + 60_000).toISOString(),
        }])).toThrow("finalized visual comparison artifact cannot be changed");
    });

    test("keeps another project's visual evidence private even with the same run ID", () => {
        const fx = fixture();
        const original = create(fx);
        const other = {...fx, runDir: join(fx.root, "projects", "other", "qa-runs", original.owner.id, "evidence", "visual")};
        expect(readOptionalVisualComparison(other.runDir)).toBeNull();
        expect(() => create(other)).toThrow("missing QA run");
        expect(withParaxDbReadOnly(fx.root, db => findProject(db, "other"))).toBeNull();
        withProjectWrite(fx.root, "other", () => {});
        expect(readOptionalVisualComparison(other.runDir)).toBeNull();
        expect(() => create(other)).toThrow("missing QA run");
        expect(existsSync(other.runDir)).toBe(false);
        expect(readVisualComparison(fx.runDir)).toEqual(original);
    });

    test("requires an existing QA row before copying approved images", () => {
        const fx = fixture();
        withProjectWrite(fx.root, "owner-repo", (db, project) => {
            db.run("DELETE FROM parax_qa_runs WHERE project_id = ?", [project]);
        });
        expect(() => create(fx)).toThrow("missing QA run");
        expect(existsSync(join(fx.runDir, "targets"))).toBe(false);
    });

    test("recovers target copies left before first metadata publication", () => {
        const fx = fixture();
        const targets = join(fx.runDir, "targets");
        mkdirSync(targets, {recursive: true});
        const orphan = join(targets, "orphan.png");
        writeFileSync(orphan, PNG_B);
        expect(readOptionalVisualComparison(fx.runDir)).toBeNull();
        const artifact = create(fx);
        expect(existsSync(orphan)).toBe(false);
        expect(artifact.requirements).toHaveLength(1);
        expect(existsSync(artifact.requirements[0]!.targetPath)).toBe(true);
    });

    test("reads missing visual comparisons without creating the database", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-visual-comparison-"));
        roots.push(root);
        const runDir = join(root, "projects/owner-repo/qa-runs/10000000-0000-4000-8000-000000000001/evidence/visual");
        expect(() => readVisualComparison(runDir)).toThrow("visual comparison record content is missing");
        expect(readOptionalVisualComparison(runDir)).toBeNull();
        expect(existsSync(join(root, "parax.db"))).toBe(false);
        expect(existsSync(join(root, "projects"))).toBe(false);
    });

    test("rejects invalid directories and unknown record fields before publication", () => {
        const creation = fixture();
        expect(() => createVisualComparison({
            runDir: join(creation.root, "wrong-location"),
            owner: {type: "qa", id: creation.id},
            context: {
                plan: "parax-plan://owner-repo/tester--main-plan-20260825-100000.md",
                casePath: "parax-case://owner-repo/tester--main-plan-20260825-100000.md",
                commit: "c".repeat(40),
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: creation.target,
            }],
        })).toThrow("QA visual comparison directory is invalid");

        const record = fixture();
        create(record);
        const path = screenshot(record, "S1.png", PNG_B);
        expect(() => recordVisualComparisons(record.runDir, [{
            scenarioId: "S1",
            sourcePath: record.target,
            screenshotPath: path,
            analysis: {
                matchScore: 80,
                differences: [],
                summary: "Close match",
                unexpected: true,
            },
        } as never])).toThrow("invalid visual comparison analysis");
        expect(() => recordVisualComparisons(record.runDir, [{
            scenarioId: "S1",
            sourcePath: record.target,
            screenshotPath: path,
            unverifiedReason: "unavailable",
            unexpected: true,
        } as never])).toThrow("visual comparison record fields do not match the fixed schema");
        expect(readVisualComparison(record.runDir).results).toEqual([]);
    });

    test("serializes concurrent result records without losing a scenario", async () => {
        const fx = fixture();
        create(fx, [
            {
                scenarioId: "S1",
                sourcePath: fx.target,
            },
            {
                scenarioId: "S2",
                sourcePath: fx.target,
            },
        ]);
        for (const name of ["S1.png", "S2.png"]) {
            screenshot(fx, name, PNG_A);
        }
        const gate = join(fx.root, "go");
        const worker = join(fx.root, "record-worker.ts");
        const moduleUrl = pathToFileURL(
            join(import.meta.dir, "../lib/services/qa-visual-comparison.ts"),
        ).href;
        writeFileSync(worker, [
            `import {existsSync, writeFileSync} from "node:fs";`,
            `import {recordVisualComparisons} from ${JSON.stringify(moduleUrl)};`,
            `const [runDir, scenarioId, sourcePath, screenshotPath, ready, gate] = process.argv.slice(2);`,
            `writeFileSync(ready!, "ready\\n");`,
            `while (!existsSync(gate!)) {`,
            `    Bun.sleepSync(5);`,
            `}`,
            `recordVisualComparisons(runDir!, [{scenarioId: scenarioId!, sourcePath: sourcePath!, screenshotPath: screenshotPath!}]);`,
        ].join("\n"));
        const inputs = ["S1", "S2"] as const;
        const children = inputs.map((scenarioId) => Bun.spawn([
            process.execPath,
            worker,
            fx.runDir,
            scenarioId,
            fx.target,
            join(fx.runDir, "screenshots", `${scenarioId}.png`),
            join(fx.root, `ready-${scenarioId}`),
            gate,
        ], {cwd: fx.root, stdout: "pipe", stderr: "pipe"}));
        try {
            while (inputs.some((scenarioId) => !existsSync(join(fx.root, `ready-${scenarioId}`)))) {
                expect(children.some((child) => child.exitCode !== null)).toBe(false);
                await Bun.sleep(5);
            }
            writeFileSync(gate, "go\n");
            const results = await Promise.all(children.map(async (child) => ({
                exitCode: await child.exited,
                stderr: await new Response(child.stderr).text(),
            })));
            expect(results.map((result) => result.exitCode), JSON.stringify(results))
                .toEqual([0, 0]);
            expect(readVisualComparison(fx.runDir).results.map((item) => item.scenarioId))
                .toEqual(["S1", "S2"]);
        } finally {
            for (const child of children) {
                if (child.exitCode === null) {
                    child.kill();
                }
                await child.exited;
            }
        }
    }, 20_000);
});
