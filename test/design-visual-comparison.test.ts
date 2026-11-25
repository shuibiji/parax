/**
 * @fileoverview 验证视觉比较的来源、评分、封存和证据回读
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

import {
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    readOptionalVisualComparisonArtifact,
    readVisualComparisonArtifact,
    recordVisualComparison,
} from "../lib/design-visual-comparison.ts";
import {replaceApprovedMockups} from "../lib/plan-artifact.ts";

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
function fixture(): {root: string; runDir: string; target: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-visual-comparison-"));
    roots.push(root);
    const runDir = join(
        root,
        "projects/owner-repo/qa-runs/dashboard-run/evidence/visual",
    );
    mkdirSync(runDir, {recursive: true});
    const target = join(root, "approved image\\part|target.png");
    writeFileSync(target, PNG_A);
    return {root, runDir, target};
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
    width: 1,
    height: 1,
}]): ReturnType<typeof createVisualComparisonArtifact> {
    return createVisualComparisonArtifact({
        runDir: fx.runDir,
        owner: {type: "qa", id: "dashboard-run"},
        context: {
            plan: join(fx.root, "tester--main-plan-20260825-100000.md"),
            casePath: join(fx.root, "tester--main-case-20260825-100000.md"),
            commit: "c".repeat(40),
            dirty: false,
        },
        requirements,
        now: new Date("2026-08-25T10:00:00.000Z"),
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
    const path = join(fx.runDir, "visual-comparisons.json");
    const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    mutate(value);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("visual comparison artifact", () => {
    test("freezes the exact target and deterministically passes identical bytes", () => {
        const fx = fixture();
        create(fx);
        const artifact = readVisualComparisonArtifact(fx.runDir);
        expect(artifact).toMatchObject({
            version: 1,
            owner: {type: "qa", id: "dashboard-run"},
            status: "open",
            overall: null,
            requirements: [{scenarioId: "S1", sourcePath: fx.target, width: 1, height: 1}],
            results: [],
        });
        expect(existsSync(artifact.requirements[0]!.targetPath)).toBe(true);

        const artifactPath = join(fx.runDir, "visual-comparisons.json");
        const initialInode = statSync(artifactPath).ino;
        const actual = screenshot(fx,"S1.png",PNG_A);
        const result = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:01:00.000Z",
        });
        expect(result).toMatchObject({status: "PASS", matchScore: 100, differences: []});
        expect(statSync(artifactPath).ino).not.toBe(initialInode);
        expect(recordVisualComparison(fx.runDir,{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:01:00.000Z",
        })).toEqual(result);
        const finalized = finalizeVisualComparisonArtifact(fx.runDir,"2026-08-25T10:02:00.000Z");
        expect(finalized).toMatchObject({status: "finalized", overall: "PASS"});
        expect(create(fx)).toEqual(finalized);
        expect(recordVisualComparison(fx.runDir,{
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:01:00.000Z",
        })).toEqual(result);
        expect(finalizeVisualComparisonArtifact(fx.runDir)).toEqual(finalized);
    });

    test("reuses an identical artifact and rejects a changed target",() => {
        const fx = fixture();
        const first = create(fx);
        const repeated = create(fx);
        expect(repeated).toEqual(first);

        writeFileSync(fx.target,PNG_B);
        expect(() => create(fx)).toThrow(/identity conflict/i);
        expect(readVisualComparisonArtifact(fx.runDir)).toEqual(first);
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
        const accepted: string[] = [];
        for (const mutation of mutations) {
            const fx = fixture();
            create(fx);
            recordVisualComparison(fx.runDir, {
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
                comparedAt: "2026-08-25T10:01:00.000Z",
            });
            mutateArtifact(fx, mutation.mutate);
            try {
                readVisualComparisonArtifact(fx.runDir);
                accepted.push(mutation.label);
            } catch {
                // 无效边界被拒绝即符合预期
            }
        }
        expect(accepted).toEqual([]);
    });

    test("rejects open writer inputs before publishing an invalid artifact", () => {
        const fx = fixture();
        expect(() => createVisualComparisonArtifact({
            runDir: fx.runDir,
            owner: {type: "qa", id: "dashboard-run"},
            context: {
                plan: join(fx.root, "tester--main-plan-20260825-100000.md"),
                casePath: join(fx.root, "tester--main-case-20260825-100000.md"),
                commit: "c".repeat(40),
                dirty: false,
                unexpected: true,
            } as never,
            requirements: [{
                scenarioId: "S1",
                sourcePath: fx.target,
                width: 1,
                height: 1,
            }],
        })).toThrow(/context|field|invalid/i);
        expect(existsSync(join(fx.runDir, "visual-comparisons.json"))).toBe(false);
    });

    test("requires canonical Plan names and absolute approved image paths", () => {
        const invalidPlan = fixture();
        expect(() => createVisualComparisonArtifact({
            runDir: invalidPlan.runDir,
            owner: {type: "qa", id: "dashboard-run"},
            context: {
                plan: join(invalidPlan.root, "plan.md"),
                casePath: join(invalidPlan.root, "case.md"),
                commit: "c".repeat(40),
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: invalidPlan.target,
                width: 1,
                height: 1,
            }],
        })).toThrow(/Plan|canonical|context/i);

        const invalidPath = fixture();
        expect(() => create(invalidPath, [{
            scenarioId: "S1",
            sourcePath: "relative.png",
            width: 1,
            height: 1,
        }])).toThrow(/path|requirement/i);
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
        expect(() => readVisualComparisonArtifact(targetDrift.runDir))
            .toThrow(/target|path|identity|evidence/i);

        const screenshotDrift = fixture();
        create(screenshotDrift);
        recordVisualComparison(screenshotDrift.runDir, {
            scenarioId: "S1",
            sourcePath: screenshotDrift.target,
            screenshotPath: screenshot(
                screenshotDrift,
                "S1.png",
                PNG_A,
            ),
            comparedAt: "2026-08-25T10:01:00.000Z",
        });
        const renamedScreenshot = screenshot(screenshotDrift, "renamed.png", PNG_A);
        mutateArtifact(screenshotDrift, (value) => {
            const [result] = value.results as Array<Record<string, unknown>>;
            result!.screenshotPath = renamedScreenshot;
        });
        expect(() => readVisualComparisonArtifact(screenshotDrift.runDir))
            .toThrow(/screenshot|path|identity|evidence/i);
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
            {
                label: "wrong-comparator",
                mutate: (result) => {
                    result.comparator = "codex-cli";
                },
            },
        ];
        const accepted: string[] = [];
        for (const contradiction of contradictions) {
            const fx = fixture();
            create(fx);
            recordVisualComparison(fx.runDir, {
                scenarioId: "S1",
                sourcePath: fx.target,
                screenshotPath: screenshot(fx, "S1.png", PNG_A),
                comparedAt: "2026-08-25T10:01:00.000Z",
            });
            mutateArtifact(fx, (value) => {
                const [result] = value.results as Array<Record<string, unknown>>;
                contradiction.mutate(result!);
            });
            try {
                readVisualComparisonArtifact(fx.runDir);
                accepted.push(contradiction.label);
            } catch {
                // 自相矛盾的结果被拒绝即符合预期
            }
        }
        expect(accepted).toEqual([]);

        const backwardResult = fixture();
        create(backwardResult);
        expect(() => recordVisualComparison(backwardResult.runDir, {
            scenarioId: "S1",
            sourcePath: backwardResult.target,
            screenshotPath: screenshot(
                backwardResult,
                "S1.png",
                PNG_A,
            ),
            comparedAt: "2026-08-25T09:59:00.000Z",
        })).toThrow(/timestamp|time/i);

        const backwardFinalization = fixture();
        create(backwardFinalization);
        recordVisualComparison(backwardFinalization.runDir, {
            scenarioId: "S1",
            sourcePath: backwardFinalization.target,
            screenshotPath: screenshot(
                backwardFinalization,
                "S1.png",
                PNG_A,
            ),
            comparedAt: "2026-08-25T10:01:00.000Z",
        });
        expect(() => finalizeVisualComparisonArtifact(
            backwardFinalization.runDir,
            "2026-08-25T10:00:30.000Z",
        )).toThrow(/timestamp|time/i);
    });

    test("stores completed results in requirement order", () => {
        const fx = fixture();
        create(fx, [
            {
                scenarioId: "S1",
                sourcePath: fx.target,
                width: 1,
                height: 1,
            },
            {
                scenarioId: "S2",
                sourcePath: fx.target,
                width: 1,
                height: 1,
            },
        ]);
        recordVisualComparison(fx.runDir, {
            scenarioId: "S2",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S2.png", PNG_A),
            comparedAt: "2026-08-25T10:01:00.000Z",
        });
        recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: screenshot(fx, "S1.png", PNG_A),
            comparedAt: "2026-08-25T10:02:00.000Z",
        });
        expect(readVisualComparisonArtifact(fx.runDir).results.map((item) => item.scenarioId))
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
            width: 1000,
            height: 3000,
        }])).toThrow(/2000|dimension|screenshot boundary/i);
    });

    test("the executable policy fails low scores and high-severity differences", () => {
        const fx = fixture();
        create(fx);
        const actual = screenshot(fx, "S1.png", PNG_B);
        const low = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            analysis: {matchScore: 69, differences: [], summary: "Visible drift"},
        });
        expect(low.status).toBe("FAIL");

        const high = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            analysis: {
                matchScore: 95,
                differences: [{area: "header", description: "Primary navigation is missing", severity: "high"}],
                summary: "A blocking element is absent",
            },
        });
        expect(high.status).toBe("FAIL");
        expect(finalizeVisualComparisonArtifact(fx.runDir).overall).toBe("FAIL");
    });

    test("records comparator outages and viewport mismatches as UNVERIFIED, never PASS", () => {
        const unavailableFx = fixture();
        create(unavailableFx);
        const unavailable = recordVisualComparison(unavailableFx.runDir, {
            scenarioId: "S1",
            sourcePath: unavailableFx.target,
            screenshotPath: screenshot(
                unavailableFx,
                "S1.png",
                PNG_B,
            ),
            unverifiedReason: "comparator_unavailable",
        });
        expect(unavailable).toMatchObject({
            status: "UNVERIFIED",
            matchScore: null,
            comparator: "codex-cli",
        });
        expect(finalizeVisualComparisonArtifact(unavailableFx.runDir).overall)
            .toBe("UNVERIFIED");

        const mismatchFx = fixture();
        create(mismatchFx);
        const wrongViewport = Buffer.from(PNG_B);
        wrongViewport.writeUInt32BE(2, 16);
        const mismatch = recordVisualComparison(mismatchFx.runDir, {
            scenarioId: "S1",
            sourcePath: mismatchFx.target,
            screenshotPath: screenshot(
                mismatchFx,
                "S1.png",
                wrongViewport,
            ),
        });
        expect(mismatch).toMatchObject({
            status: "UNVERIFIED",
            matchScore: null,
            comparator: "bytes",
            unverifiedReason: "viewport_mismatch",
        });
        expect(finalizeVisualComparisonArtifact(mismatchFx.runDir).overall)
            .toBe("UNVERIFIED");
    });

    test("cannot finalize incomplete evidence or change a finalized artifact", () => {
        const fx = fixture();
        create(fx);
        expect(() => finalizeVisualComparisonArtifact(fx.runDir)).toThrow(/missing|comparison|S1/i);
        const actual = screenshot(fx, "S1.png", PNG_A);
        recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
        });
        finalizeVisualComparisonArtifact(fx.runDir);
        expect(() => recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:03:00.000Z",
        })).toThrow(/finalized/i);
    });

    test("rejects target tampering instead of reading stale PASS evidence", () => {
        const fx = fixture();
        create(fx);
        recordVisualComparison(fx.runDir, {
            scenarioId: "S1", sourcePath: fx.target, screenshotPath: screenshot(fx, "S1.png", PNG_A),
        });
        const artifact = finalizeVisualComparisonArtifact(fx.runDir);
        expect(artifact.overall).toBe("PASS");
        writeFileSync(artifact.requirements[0]!.targetPath, PNG_B);
        expect(() => readVisualComparisonArtifact(fx.runDir)).toThrow(/target|identity|evidence/i);
    });

    test("rejects screenshot tampering instead of reading stale result evidence", () => {
        const fx = fixture();
        create(fx);
        const path = screenshot(fx, "S1.png", PNG_A);
        recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            sourcePath: fx.target,
            screenshotPath: path,
            comparedAt: "2026-08-25T10:01:00.000Z",
        });
        writeFileSync(path, PNG_B);
        expect(() => readVisualComparisonArtifact(fx.runDir))
            .toThrow(/screenshot|identity|evidence/i);
    });

    test("enforces canonical JSON bytes and fixed nested field order", () => {
        const fx = fixture();
        create(fx);
        const path = join(fx.runDir, "visual-comparisons.json");
        const canonical = readFileSync(path, "utf8");
        const value = JSON.parse(canonical) as Record<string, unknown>;
        expect(Object.keys(value)).toEqual([
            "version", "owner", "context", "status", "overall", "requirements", "results",
            "createdAt", "updatedAt", "finalizedAt",
        ]);
        expect(Object.keys(value.owner as Record<string, unknown>)).toEqual(["type", "id"]);
        expect(Object.keys(value.context as Record<string, unknown>)).toEqual([
            "plan", "casePath", "commit", "dirty",
        ]);
        expect(Object.keys((value.requirements as Array<Record<string, unknown>>)[0]!)).toEqual([
            "scenarioId", "sourcePath", "targetPath", "width", "height",
        ]);
        expect(canonical.endsWith("\n")).toBe(true);
        expect(canonical.endsWith("\n\n")).toBe(false);
        expect(canonical).not.toContain("\r");

        const reordered = JSON.stringify({owner: value.owner, ...value}, null, 2) + "\n";
        const mutations = [
            canonical.slice(0, -1),
            `${canonical}\n`,
            canonical.replaceAll("\n", "\r\n"),
            reordered,
        ];
        for (const mutation of mutations) {
            expect(mutation).not.toBe(canonical);
            writeFileSync(path, mutation);
            expect(() => readVisualComparisonArtifact(fx.runDir))
                .toThrow(/canonical|visual comparison/i);
            expect(() => readOptionalVisualComparisonArtifact(fx.runDir))
                .toThrow(/canonical|visual comparison/i);
            expect(() => create(fx)).toThrow(/canonical|visual comparison/i);
            expect(() => recordVisualComparison(fx.runDir, {
                scenarioId: "S1",
                sourcePath: fx.target,
                screenshotPath: join(fx.runDir, "screenshots/S1.png"),
            })).toThrow(/canonical|visual comparison/i);
            expect(readFileSync(path, "utf8")).toBe(mutation);
            writeFileSync(path, canonical);
        }
    });

    test("recovers target copies left before first metadata publication", () => {
        const fx = fixture();
        const targets = join(fx.runDir, "targets");
        mkdirSync(targets, {recursive: true});
        const orphan = join(targets, "orphan.png");
        writeFileSync(orphan, PNG_B);
        expect(readOptionalVisualComparisonArtifact(fx.runDir)).toBeNull();
        const artifact = create(fx);
        expect(existsSync(orphan)).toBe(false);
        expect(artifact.requirements).toHaveLength(1);
        expect(existsSync(artifact.requirements[0]!.targetPath)).toBe(true);
        const missing = join(fx.root, "missing");
        expect(() => readVisualComparisonArtifact(missing))
            .toThrow(/missing|cannot read/i);
        expect(existsSync(missing)).toBe(false);
    });

    test("rejects unknown creation and record fields before publication", () => {
        const creation = fixture();
        expect(() => create(creation, [{
            scenarioId: "S1",
            sourcePath: creation.target,
            width: 1,
            height: 1,
            unexpected: true,
        }] as never)).toThrow(/field|schema|requirement/i);
        expect(existsSync(join(creation.runDir, "visual-comparisons.json"))).toBe(false);
        expect(() => createVisualComparisonArtifact({
            runDir: join(creation.root, "wrong-location"),
            owner: {type: "qa", id: "dashboard-run"},
            context: {
                plan: join(creation.root, "tester--main-plan-20260825-100000.md"),
                casePath: join(creation.root, "tester--main-case-20260825-100000.md"),
                commit: "c".repeat(40),
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: creation.target,
                width: 1,
                height: 1,
            }],
        })).toThrow(/directory|layout/i);

        const record = fixture();
        create(record);
        const path = screenshot(record, "S1.png", PNG_B);
        expect(() => recordVisualComparison(record.runDir, {
            scenarioId: "S1",
            sourcePath: record.target,
            screenshotPath: path,
            analysis: {
                matchScore: 80,
                differences: [],
                summary: "Close match",
                unexpected: true,
            },
        } as never)).toThrow(/field|schema|analysis/i);
        expect(() => recordVisualComparison(record.runDir, {
            scenarioId: "S1",
            sourcePath: record.target,
            screenshotPath: path,
            unverifiedReason: "unavailable",
            unexpected: true,
        } as never)).toThrow(/field|schema|record/i);
        expect(readVisualComparisonArtifact(record.runDir).results).toEqual([]);
    });

    test("initializes and compares the exact Plan image through the CLI", () => {
        const fx = fixture();
        const plan = join(fx.root, "tester-main-plan-20260908-100000.md");
        writeFileSync(plan, replaceApprovedMockups("# Plan\n", {
            mockups: [{screen: "Dashboard", path: fx.target, direction: "Calm", notes: "Keep the primary action visible"}],
        }));
        writeFileSync(
            join(fx.root, "projects", "owner-repo", "tester-main-case-20260908-100000.md"),
            `### S1: Dashboard ready\n<!-- parax-visual-target: ${fx.target} -->\nGiven the user opens the dashboard\nWhen the page loads\nThen the primary action is visible\n`,
        );
        const env = {
            ...process.env,
            HOME: join(fx.root, "home"),
            PARAX_STATE_ROOT: fx.root,
            SLUG: "owner-repo",
            TMPDIR: join(fx.root, "tmp"),
            VISUAL_COMPARISON_RUN_DIR: fx.runDir,
            VISUAL_COMPARISON_PLAN_FILE: plan,
            VISUAL_COMPARISON_OWNER_TYPE: "qa",
            VISUAL_COMPARISON_OWNER_ID: "dashboard-run",
            VISUAL_COMPARISON_COMMIT: "c".repeat(40),
            VISUAL_COMPARISON_DIRTY: "false",
            VISUAL_COMPARISON_SCENARIO_ID: "S1",
            VISUAL_COMPARISON_TARGET_PATH: fx.target,
            VISUAL_COMPARISON_SCREENSHOT: screenshot(fx, "S1.png", PNG_A),
        };
        mkdirSync(env.HOME, {recursive: true});
        mkdirSync(env.TMPDIR, {recursive: true});
        const cli = join(import.meta.dir, "../bin/parax-visual-compare.ts");
        const initialized = Bun.spawnSync([process.execPath, cli, "init"], {
            cwd: fx.root, env, stdout: "pipe", stderr: "pipe",
        });
        expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
        const artifact = JSON.parse(initialized.stdout.toString());
        expect(artifact.requirements[0]).toMatchObject({scenarioId: "S1", sourcePath: fx.target, width: 1, height: 1});
        expect(readFileSync(artifact.requirements[0].targetPath)).toEqual(PNG_A);
        const compared = Bun.spawnSync([process.execPath, cli, "compare"], {
            cwd: fx.root, env, stdout: "pipe", stderr: "pipe",
        });
        expect(compared.exitCode, compared.stderr.toString()).toBe(0);
        expect(JSON.parse(compared.stdout.toString())).toMatchObject({sourcePath: fx.target, status: "PASS"});
        const unknown = Bun.spawnSync([process.execPath, cli, "compare"], {
            cwd: fx.root,
            env: {...env, VISUAL_COMPARISON_TARGET_PATH: join(fx.root, "other.png")},
            stdout: "pipe", stderr: "pipe",
        });
        expect(unknown.exitCode).toBe(3);
        expect(unknown.stderr.toString()).toContain("unknown visual comparison requirement");
    });

    test("serializes concurrent result records without losing a scenario", async () => {
        const fx = fixture();
        create(fx, [
            {
                scenarioId: "S1",
                sourcePath: fx.target,
                width: 1,
                height: 1,
            },
            {
                scenarioId: "S2",
                sourcePath: fx.target,
                width: 1,
                height: 1,
            },
        ]);
        for (const name of ["S1.png", "S2.png"]) {
            screenshot(fx, name, PNG_A);
        }
        const gate = join(fx.root, "go");
        const worker = join(fx.root, "record-worker.ts");
        const moduleUrl = pathToFileURL(
            join(import.meta.dir, "../lib/design-visual-comparison.ts"),
        ).href;
        writeFileSync(worker, [
            `import {existsSync, writeFileSync} from "node:fs";`,
            `import {recordVisualComparison} from ${JSON.stringify(moduleUrl)};`,
            `const [runDir, scenarioId, sourcePath, screenshotPath, ready, gate] = process.argv.slice(2);`,
            `writeFileSync(ready!, "ready\\n");`,
            `while (!existsSync(gate!)) { Bun.sleepSync(5); }`,
            `recordVisualComparison(runDir!, {scenarioId: scenarioId!, sourcePath: sourcePath!, screenshotPath: screenshotPath!, comparedAt: "2026-08-25T10:01:00.000Z"});`,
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
        while (inputs.some((scenarioId) => !existsSync(join(fx.root, `ready-${scenarioId}`)))) {
            await Bun.sleep(5);
        }
        writeFileSync(gate, "go\n");
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));
        expect(results.map((result) => result.exitCode), JSON.stringify(results))
            .toEqual([0, 0]);
        expect(readVisualComparisonArtifact(fx.runDir).results.map((item) => item.scenarioId))
            .toEqual(["S1", "S2"]);
        expect(statSync(join(fx.runDir, "visual-comparisons.json")).isFile()).toBe(true);
    }, 20_000);
});
