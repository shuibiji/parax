/**
 * @fileoverview 验证设计偏好证据的记录、衰减和并发更新
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, relative} from "node:path";

import {
    createDesignRun,
    importGeneratedImage,
    transitionDesignRun,
    writeDesignApproval,
} from "../lib/design-artifact.ts";
import {
    DESIGN_TASTE_DIMENSIONS,
    designTasteProfilePath,
    readDesignTasteProfile,
    recordApprovedDesignTaste,
    type DesignTasteEvidence,
} from "../lib/design-taste.ts";

// 最小有效 PNG 和临时目录登记
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
const roots: string[] = [];

/**
 * 创建设计偏好测试目录
 * @returns 状态根和项目标识
 */
function fixture(): {root: string; stateRoot: string; slug: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-taste-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state"), slug: "owner-repo"};
}

/**
 * 构造一组完整的设计偏好证据
 * @param value 默认批准字体
 * @returns 四个维度的偏好证据
 */
function evidence(value = "Geist"): DesignTasteEvidence {
    return {
        fonts: {approved: [value], rejected: []},
        colors: {approved: [], rejected: []},
        layouts: {approved: [], rejected: []},
        aesthetics: {approved: [], rejected: []},
    };
}

/**
 * 创建并批准一条设计运行
 * @param options 运行身份和时间
 * @returns 运行目录
 */
function approvedRun(options: {
    stateRoot: string;
    slug: string;
    runId: string;
    kind?: "consultation" | "shotgun" | "plan-review" | "html";
    approvedAt?: string;
}): string {
    const kind = options.kind ?? "consultation";
    const plan = kind === "plan-review" ? "tester-main-plan-20260824-000000.md" : null;
    const created = createDesignRun({
        stateRoot: options.stateRoot,
        slug: options.slug,
        screen: `Taste ${options.runId}`,
        branch: "main",
        kind,
        plan,
        input: plan
            ? {type: "plan", value: plan}
            : {type: "description", value: `Direction ${options.runId}`},
        runId: options.runId,
        now: new Date("2026-08-24T09:00:00.000Z"),
    });
    const source = join(options.stateRoot, `${options.runId}.png`);
    writeFileSync(source, TINY_PNG);
    const variant = importGeneratedImage({
        runDir: created.runDir,
        label: "A",
        savedPath: source,
        inspection: {status: "pass", issues: ""},
    });
    transitionDesignRun(created.runDir, "board_ready", {revision: 1});
    writeDesignApproval(created.runDir, {
        runId: created.session.runId,
        revision: 1,
        screen: created.session.screen,
        imagePath: variant.path,
        direction: "Use A",
        branch: "main",
        plan,
        approvedAt: options.approvedAt ?? "2026-08-24T10:00:00.000Z",
    });
    return created.runDir;
}

/**
 * 记录一条已批准运行的偏好证据
 * @param options 运行身份、证据和记录时间
 * @returns 偏好记录结果
 */
function record(options: {
    stateRoot: string;
    slug: string;
    runId: string;
    kind?: "consultation" | "shotgun";
    taste?: DesignTasteEvidence;
    now?: string;
}) {
    const runDir = approvedRun({...options, kind: options.kind});
    return recordApprovedDesignTaste({
        stateRoot: options.stateRoot,
        slug: options.slug,
        runDir,
        evidence: options.taste ?? evidence(),
        now: new Date(options.now ?? "2026-08-24T11:00:00.000Z"),
    });
}

/**
 * 改写设计偏好档案以验证读取边界
 * @param options 状态根和项目标识
 * @param mutate 对原始对象执行的变异
 */
function mutateProfile(
    options: {stateRoot: string; slug: string},
    mutate: (value: Record<string, unknown>) => void,
): void {
    const path = designTasteProfilePath(options.stateRoot, options.slug);
    const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    mutate(value);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design taste profile", () => {
    test("reads a missing profile without writing it", () => {
        const fx = fixture();
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        expect(readDesignTasteProfile(fx.stateRoot, fx.slug)).toEqual({
            version: 1,
            updatedAt: null,
            dimensions: Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((name) => [
                name,
                {approved: [], rejected: []},
            ])) as unknown as ReturnType<typeof readDesignTasteProfile>["dimensions"],
            history: [],
        });
        expect(existsSync(target)).toBe(false);
    });

    test("records approved consultation and shotgun evidence with exact provenance", () => {
        const fx = fixture();
        const first = record({
            ...fx,
            runId: "consultation-a",
            taste: {
                fonts: {approved: [" Geist ", "geist", "DM Sans"], rejected: ["Comic Sans"]},
                colors: {approved: [" Emerald "], rejected: []},
                layouts: {approved: ["Dense grid"], rejected: []},
                aesthetics: {approved: ["Industrial"], rejected: []},
            },
        });
        expect(first.changed).toBe(true);
        expect(first.profile.history[0]).toEqual({
            sourceRunId: "consultation-a",
            sourceKind: "consultation",
            sourceApprovedAt: "2026-08-24T10:00:00.000Z",
            recordedAt: "2026-08-24T11:00:00.000Z",
            evidence: {
                fonts: {approved: ["Geist", "DM Sans"], rejected: ["Comic Sans"]},
                colors: {approved: ["Emerald"], rejected: []},
                layouts: {approved: ["Dense grid"], rejected: []},
                aesthetics: {approved: ["Industrial"], rejected: []},
            },
        });
        expect(first.profile.dimensions.fonts.approved).toEqual([
            {value: "Geist", evidenceCount: 1, lastSeenAt: "2026-08-24T11:00:00.000Z", lastSourceRunId: "consultation-a"},
            {value: "DM Sans", evidenceCount: 1, lastSeenAt: "2026-08-24T11:00:00.000Z", lastSourceRunId: "consultation-a"},
        ]);

        const second = record({...fx, runId: "shotgun-a", kind: "shotgun", taste: evidence("GEIST")});
        expect(second.profile.dimensions.fonts.approved).toContainEqual({
            value: "Geist",
            evidenceCount: 2,
            lastSeenAt: "2026-08-24T11:00:00.000Z",
            lastSourceRunId: "shotgun-a",
        });
        expect(second.profile.history[1]!.sourceKind).toBe("shotgun");
        expect(JSON.parse(readFileSync(designTasteProfilePath(fx.stateRoot, fx.slug), "utf8"))).toEqual(second.profile);
    });

    test("rejects unapproved and ineligible runs without creating a profile", () => {
        const fx = fixture();
        const pending = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            screen: "Pending",
            branch: "main",
            kind: "consultation",
            input: {type: "description", value: "Pending direction"},
            runId: "pending",
        });
        expect(() => recordApprovedDesignTaste({...fx, runDir: pending.runDir, evidence: evidence()})).toThrow(/approved/i);

        for (const kind of ["plan-review", "html"] as const) {
            const runDir = approvedRun({stateRoot: fx.stateRoot, slug: fx.slug, runId: kind, kind});
            expect(() => recordApprovedDesignTaste({...fx, runDir, evidence: evidence()})).toThrow(/consultation|shotgun/i);
        }
        expect(existsSync(designTasteProfilePath(fx.stateRoot, fx.slug))).toBe(false);
    });

    test("validates complete evidence before writing", () => {
        const fx = fixture();
        const runDir = approvedRun({...fx, runId: "invalid-evidence"});
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        expect(() => recordApprovedDesignTaste({
            ...fx,
            runDir,
            evidence: {fonts: {approved: [], rejected: ["Geist"]}} as unknown as DesignTasteEvidence,
        })).toThrow(/evidence|dimension/i);
        expect(() => recordApprovedDesignTaste({
            ...fx,
            runDir,
            evidence: {
                fonts: {approved: [], rejected: ["Geist"]},
                colors: {approved: [], rejected: []},
                layouts: {approved: [], rejected: []},
                aesthetics: {approved: [], rejected: []},
            },
        })).toThrow(/approved evidence/i);
        expect(existsSync(target)).toBe(false);
    });

    test("makes retries idempotent and rejects changed evidence for the same run", () => {
        const fx = fixture();
        const runDir = approvedRun({...fx, runId: "retry"});
        const options = {...fx, runDir, evidence: evidence("Geist"), now: new Date("2026-08-24T11:00:00.000Z")};
        expect(recordApprovedDesignTaste(options).changed).toBe(true);
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        const before = readFileSync(target, "utf8");
        expect(recordApprovedDesignTaste({...options, evidence: evidence(" geist ")})).toMatchObject({changed: false});
        expect(readFileSync(target, "utf8")).toBe(before);
        expect(() => recordApprovedDesignTaste({...options, evidence: evidence("Satoshi")})).toThrow(/same source run|different evidence/i);
        expect(readFileSync(target, "utf8")).toBe(before);
    });

    test("caps history at fifty records without dropping aggregate evidence", () => {
        const fx = fixture();
        for (let index = 0; index < 51; index++) {
            record({...fx, runId: `history-${index}`, taste: evidence(`Font ${index}`)});
        }
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug);
        expect(profile.history).toHaveLength(50);
        expect(profile.history[0]!.sourceRunId).toBe("history-1");
        expect(profile.history[49]!.sourceRunId).toBe("history-50");
        expect(profile.dimensions.fonts.approved).toHaveLength(51);
    });

    test("derives confidence decay without rewriting stored bytes", () => {
        const fx = fixture();
        record({...fx, runId: "decay", now: "2026-08-24T11:00:00.000Z"});
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        const before = readFileSync(target, "utf8");
        const view = readDesignTasteProfile(fx.stateRoot, fx.slug, new Date("2026-09-21T11:00:00.000Z"));
        const aggregate = view.dimensions.fonts.approved[0]!;
        expect(aggregate.baseConfidence).toBe(0.5);
        expect(aggregate.effectiveConfidence).toBeCloseTo(0.5 * 0.95 ** 4, 12);
        const future = readDesignTasteProfile(fx.stateRoot, fx.slug, new Date("2026-08-17T11:00:00.000Z"));
        expect(future.dimensions.fonts.approved[0]!.effectiveConfidence).toBe(0.5);
        expect(readFileSync(target, "utf8")).toBe(before);
    });

    test("reports strong opposite evidence while retaining both signals", () => {
        const fx = fixture();
        for (let index = 0; index < 3; index++) {
            record({...fx, runId: `approved-${index}`, taste: evidence("Geist")});
        }
        const rejected = evidence("Satoshi");
        rejected.fonts.rejected = ["GEIST"];
        const result = record({...fx, runId: "rejected", taste: rejected});
        expect(result.conflicts).toEqual([expect.objectContaining({
            dimension: "fonts",
            value: "GEIST",
            signal: "rejected",
            oppositeSignal: "approved",
            oppositeEvidenceCount: 3,
        })]);
        expect(result.profile.dimensions.fonts.approved[0]!.evidenceCount).toBe(3);
        expect(result.profile.dimensions.fonts.rejected[0]!.evidenceCount).toBe(1);

        const weak = fixture();
        record({...weak, runId: "one", taste: evidence("Geist")});
        const weakRejected = evidence("Satoshi");
        weakRejected.fonts.rejected = ["Geist"];
        expect(record({...weak, runId: "two", taste: weakRejected}).conflicts).toEqual([]);
    });

    test("rejects cross-field timestamp, provenance, and value drift", () => {
        const mutations: Array<{
            label: string;
            mutate: (value: Record<string, unknown>) => void;
        }> = [
            {
                label: "profile-time",
                mutate: (value) => {
                    value.updatedAt = "2026-08-24T12:00:00.000Z";
                },
            },
            {
                label: "approval-after-record",
                mutate: (value) => {
                    const [history] = value.history as Array<Record<string, unknown>>;
                    history!.sourceApprovedAt = "2026-08-24T12:00:00.000Z";
                },
            },
            {
                label: "aggregate-time",
                mutate: (value) => {
                    const dimensions = value.dimensions as Record<string, Record<string, unknown>>;
                    const approved = dimensions.fonts!.approved as Array<Record<string, unknown>>;
                    approved[0]!.lastSeenAt = "2026-08-24T12:00:00.000Z";
                },
            },
            {
                label: "aggregate-source",
                mutate: (value) => {
                    const dimensions = value.dimensions as Record<string, Record<string, unknown>>;
                    const approved = dimensions.fonts!.approved as Array<Record<string, unknown>>;
                    approved[0]!.lastSourceRunId = "different-run";
                },
            },
            {
                label: "oversized-value",
                mutate: (value) => {
                    const dimensions = value.dimensions as Record<string, Record<string, unknown>>;
                    const approved = dimensions.fonts!.approved as Array<Record<string, unknown>>;
                    approved[0]!.value = "x".repeat(1_025);
                },
            },
        ];
        const accepted: string[] = [];
        for (const mutation of mutations) {
            const fx = fixture();
            record({...fx, runId: "provenance"});
            mutateProfile(fx, mutation.mutate);
            try {
                readDesignTasteProfile(fx.stateRoot, fx.slug);
                accepted.push(mutation.label);
            } catch {
                // 不一致的档案被拒绝即符合预期
            }
        }
        expect(accepted).toEqual([]);
    });

    test("rejects a stored empty profile because absence is the only empty state", () => {
        const fx = fixture();
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        mkdirSync(dirname(target), {recursive: true});
        writeFileSync(target, `${JSON.stringify({
            version: 1,
            updatedAt: "2026-08-24T11:00:00.000Z",
            dimensions: Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
                dimension,
                {approved: [], rejected: []},
            ])),
            history: [],
        })}\n`);
        expect(() => readDesignTasteProfile(fx.stateRoot, fx.slug))
            .toThrow(/history|empty|profile/i);
    });

    test("rejects evidence recorded before approval or the current profile", () => {
        const beforeApproval = fixture();
        const beforeApprovalRun = approvedRun({...beforeApproval, runId: "before-approval"});
        expect(() => recordApprovedDesignTaste({
            ...beforeApproval,
            runDir: beforeApprovalRun,
            evidence: evidence(),
            now: new Date("2026-08-24T09:30:00.000Z"),
        })).toThrow(/approval|timestamp|time/i);
        expect(existsSync(designTasteProfilePath(
            beforeApproval.stateRoot,
            beforeApproval.slug,
        ))).toBe(false);

        const backward = fixture();
        record({...backward, runId: "first", now: "2026-08-24T11:00:00.000Z"});
        const target = designTasteProfilePath(backward.stateRoot, backward.slug);
        const before = readFileSync(target, "utf8");
        const secondRun = approvedRun({...backward, runId: "second"});
        expect(() => recordApprovedDesignTaste({
            ...backward,
            runDir: secondRun,
            evidence: evidence("Satoshi"),
            now: new Date("2026-08-24T10:30:00.000Z"),
        })).toThrow(/timestamp|time|backward/i);
        expect(readFileSync(target, "utf8")).toBe(before);
    });

    test("fails closed on malformed, invalid, and future profiles", () => {
        for (const content of [
            "{broken\n",
            `${JSON.stringify({version: 1, updatedAt: "bad", dimensions: {}, history: []})}\n`,
            `${JSON.stringify({version: 2, updatedAt: "2026-08-24T11:00:00.000Z", dimensions: {}, history: []})}\n`,
        ]) {
            const fx = fixture();
            const target = designTasteProfilePath(fx.stateRoot, fx.slug);
            mkdirSync(dirname(target), {recursive: true});
            writeFileSync(target, content, {flag: "w"});
            const runDir = approvedRun({...fx, runId: "closed"});
            expect(() => readDesignTasteProfile(fx.stateRoot, fx.slug)).toThrow(/invalid|version|parse|profile/i);
            expect(() => recordApprovedDesignTaste({...fx, runDir, evidence: evidence()})).toThrow();
            expect(readFileSync(target, "utf8")).toBe(content);
        }
    });

    test("serializes concurrent approved updates without temporary artifacts", async () => {
        const fx = fixture();
        const first = approvedRun({...fx, runId: "concurrent-a"});
        const second = approvedRun({...fx, runId: "concurrent-b", kind: "shotgun"});
        const script = join(fx.root, "record.ts");
        writeFileSync(script, [
            `import {recordApprovedDesignTaste} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "design-taste.ts"))};`,
            `recordApprovedDesignTaste({stateRoot: process.argv[2], slug: "owner-repo", runDir: process.argv[3], evidence: ${JSON.stringify(evidence())}});`,
        ].join("\n"));
        const processes = [first, second].map((runDir) => Bun.spawn(["bun", script, fx.stateRoot, runDir], {
            stdout: "ignore",
            stderr: "ignore",
        }));
        const exits = await Promise.all(processes.map((process) => process.exited));
        expect(exits).toEqual([0, 0]);
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug);
        expect(profile.history.map((item) => item.sourceRunId).sort()).toEqual(["concurrent-a", "concurrent-b"]);
        const parent = join(fx.stateRoot, "projects", fx.slug);
        expect(readdirSync(parent).filter((name) => name.includes(".lock") || name.includes(".tmp"))).toEqual([]);
    });

    test("contains normalized slugs inside the project state root", () => {
        const fx = fixture();
        const target = designTasteProfilePath(fx.stateRoot, "../../Outside Project");
        const projects = join(fx.stateRoot, "projects");
        expect(relative(projects, target).startsWith("..")).toBe(false);
        expect(target).toBe(join(projects, "outside-project", "taste-profile.json"));
    });
});
