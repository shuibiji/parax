/**
 * @fileoverview 验证设计运行、看板反馈和五字段批准产物
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createDesignRun,
    listDesignRuns,
    readDesignApproval,
    readDesignFeedback,
    readDesignSession,
    writeDesignApproval,
    writeDesignFeedback,
} from "../lib/design-artifact.ts";

// 最小有效 PNG 和临时状态根登记
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);

const roots: string[] = [];

/**
 * 创建并登记临时设计状态根
 * @returns 临时状态根
 */
function stateRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-design-artifact-"));
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design run artifacts", () => {
    test("writes and reads pending and submitted feedback for the exact Board", () => {
        const root = stateRoot();
        const designDir = join(root, "projects/owner-repo/designs/dashboard-20260822");
        mkdirSync(designDir, {recursive: true});
        const boardId = "b-20260822-123456-abc123";
        const pending = {
            preferred: null,
            ratings: {A: 0, C: 4},
            comments: {C: "Keep the hierarchy"},
            overall: "Try a denser version",
            regenerated: true as const,
            regenerateAction: "more_like_C",
            boardId,
            publishedAt: "2026-08-22T12:50:00.000Z",
        };
        expect(readDesignFeedback(designDir, boardId)).toBeNull();
        writeDesignFeedback(designDir, pending);
        expect(readDesignFeedback(designDir, boardId)).toEqual(pending);
        const submitted = {
            preferred: "C" as const,
            ratings: {A: 0, C: 5},
            comments: {C: "Use this spacing"},
            overall: "Use C",
            regenerated: false as const,
            boardId,
            publishedAt: "2026-08-22T12:55:00.000Z",
        };
        writeDesignFeedback(designDir, submitted);
        expect(readDesignFeedback(designDir, boardId)).toEqual(submitted);
        expect(readFileSync(join(designDir, "feedback-pending.json"), "utf8"))
            .toBe(`${JSON.stringify(pending, null, 2)}\n`);
        expect(readFileSync(join(designDir, "feedback.json"), "utf8"))
            .toBe(`${JSON.stringify(submitted, null, 2)}\n`);
        expect(readDesignFeedback(designDir, "b-20260822-140000-other")).toBeNull();
        expect(readdirSync(designDir).sort()).toEqual(["feedback-pending.json", "feedback.json"]);
    });

    test("rejects invalid feedback before publication", () => {
        const root = stateRoot();
        const feedback = {
            preferred: "A" as const,
            ratings: {A: 4},
            comments: {A: "Keep the hierarchy"},
            overall: "Try a denser version",
            regenerated: true as const,
            regenerateAction: "different",
            boardId: "b-20260822-123456-abc123",
            publishedAt: "2026-08-22T12:35:00.000Z",
        };
        const invalid = [
            {unexpected: true},
            {regenerated: "true"},
            {boardId: "board-one"},
            {publishedAt: "not-a-date"},
            {ratings: {B: 5}},
            {ratings: {A: 6}},
            {comments: {B: "Not rated"}},
            {regenerateAction: "more_like_B"},
        ];
        for (const patch of invalid) {
            const value = {...feedback, ...patch};
            expect(() => writeDesignFeedback(root, value as never), JSON.stringify(value)).toThrow(/feedback/i);
            expect(existsSync(join(root, "feedback-pending.json"))).toBe(false);
        }
    });

    test("writes five-field approval and preserves other files in the design directory", () => {
        const root = stateRoot();
        const designDir = join(root, "projects/owner-repo/designs/dashboard-20260822");
        mkdirSync(designDir, {recursive: true});
        const image = join(designDir, "variant-B.png");
        writeFileSync(image, TINY_PNG);
        const input = {approved_variant: "B" as const, feedback: "Use B with compact spacing", screen: "Dashboard"};
        const approval = writeDesignApproval(designDir, input, "feature/design");
        expect(Object.keys(approval)).toEqual(["approved_variant", "feedback", "date", "screen", "branch"]);
        expect(approval).toEqual({...input, date: expect.any(String), branch: "feature/design"});
        expect(new Date(approval.date).toISOString()).toBe(approval.date);
        expect(readDesignApproval(designDir)).toEqual(approval);
        expect(readFileSync(join(designDir, "approved.json"), "utf8"))
            .toBe(`${JSON.stringify(approval, null, 2)}\n`);
        expect(readFileSync(image)).toEqual(TINY_PNG);
        expect(readdirSync(designDir).sort()).toEqual(["approved.json", "variant-B.png"]);

        const updated = writeDesignApproval(designDir, {...input, feedback: "Keep B and enlarge the CTA"}, "feature/design");
        expect(readDesignApproval(designDir)).toEqual(updated);
        expect(updated.feedback).toBe("Keep B and enlarge the CTA");
        expect(readFileSync(image)).toEqual(TINY_PNG);
    });

    test("preserves invalid approval bytes on strict read and write failure", () => {
        const root = stateRoot();
        const image = join(root, "variant-A.png");
        writeFileSync(image, TINY_PNG);
        const input = {approved_variant: "A", feedback: "Use A", screen: "Dashboard"};
        const approval = writeDesignApproval(root, input, "main");
        const canonical = `${JSON.stringify(approval, null, 2)}\n`;
        const path = join(root, "approved.json");
        const mutations = [
            canonical.slice(0, -1),
            `${canonical}\n`,
            canonical.replaceAll("\n", "\r\n"),
            `${JSON.stringify(Object.fromEntries(Object.entries(approval).reverse()), null, 2)}\n`,
            ...[
                {...approval, unexpected: true},
                {...approval, approved_variant: "I"},
                {...approval, feedback: ""},
                {...approval, screen: ""},
                {...approval, branch: ""},
                {...approval, date: "not-a-date"},
            ].map((value) => `${JSON.stringify(value, null, 2)}\n`),
        ];
        for (const mutation of mutations) {
            expect(mutation).not.toBe(canonical);
            writeFileSync(path, mutation);
            expect(() => readDesignApproval(root)).toThrow(/approval|canonical/i);
            expect(() => writeDesignApproval(root, input, "main")).toThrow(/approval|canonical/i);
            expect(readFileSync(path, "utf8")).toBe(mutation);
            expect(readFileSync(image)).toEqual(TINY_PNG);
        }
    });

    test("rejects non-canonical session bytes in direct and family reads", () => {
        const root = stateRoot();
        const created = createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            kind: "html",
            input: {type: "description", value: "Dashboard prototype"},
            runId: "canonical-session",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        const path = join(created.runDir, "session.json");
        const canonical = readFileSync(path, "utf8");
        const value = JSON.parse(canonical) as Record<string, unknown>;
        const reordered = JSON.stringify({runId: value.runId, ...value}, null, 2) + "\n";
        const mutations = [
            canonical.slice(0, -1),
            `${canonical}\n`,
            canonical.replaceAll("\n", "\r\n"),
            reordered,
        ];

        for (const mutation of mutations) {
            expect(mutation).not.toBe(canonical);
            writeFileSync(path, mutation);
            expect(() => readDesignSession(created.runDir)).toThrow(/canonical|bytes|session/i);
            expect(() => listDesignRuns(root, "owner-repo")).toThrow(/canonical|bytes|session/i);
            expect(readFileSync(path, "utf8")).toBe(mutation);
            writeFileSync(path, canonical);
        }
    });

    test("strictly parses every formal run candidate", () => {
        const root = stateRoot();
        const malformed = join(
            root,
            "projects/owner-repo/designs/broken-20260822-123656-formal-run",
        );
        mkdirSync(malformed, {recursive: true});
        writeFileSync(join(malformed, "session.json"), "{}\n");
        expect(() => listDesignRuns(root, "owner-repo")).toThrow(/session/i);
        expect(() => createDesignRun({
            stateRoot: root,
            slug: "owner-repo",
            screen: "Next",
            branch: "main",
            kind: "html",
            input: {type: "description", value: "Dashboard prototype"},
            runId: "next-run",
            now: new Date("2026-08-22T12:37:56.000Z"),
        })).toThrow(/session/i);
    });

    test("rejects malformed stored feedback instead of treating it as absent", () => {
        const root = stateRoot();
        const boardId = "b-20260822-123456-abc123";
        const feedback = {
            preferred: "A" as const,
            ratings: {A: 4},
            comments: {},
            overall: null,
            regenerated: true as const,
            regenerateAction: "different",
            boardId,
            publishedAt: "2026-08-22T12:50:00.000Z",
        };
        writeDesignFeedback(root, feedback);
        const path = join(root, "feedback-pending.json");
        const malformed = readFileSync(path, "utf8").replaceAll("\n", "\r\n");
        writeFileSync(path, malformed);
        expect(() => readDesignFeedback(root, boardId)).toThrow(/feedback|canonical|bytes/i);
        expect(() => readDesignFeedback(root, "b-20260822-150000-other")).toThrow(/feedback|canonical|bytes/i);
        expect(readFileSync(path, "utf8")).toBe(malformed);
    });

    test("rejects non-canonical project and run identities before allocation", () => {
        const root = stateRoot();
        const base = {
            stateRoot: root,
            screen: "Dashboard",
            branch: "main",
            kind: "html" as const,
            input: {type: "description" as const, value: "Dashboard prototype"},
        };
        expect(() => createDesignRun({...base, slug: "Owner Repo", runId: "valid-run"}))
            .toThrow(/slug|canonical/i);
        expect(() => createDesignRun({...base, slug: "owner-repo", runId: "Run_A"}))
            .toThrow(/run ID|canonical/i);
        expect(() => listDesignRuns(root, "Owner Repo")).toThrow(/slug|canonical/i);
        expect(existsSync(join(root, "projects", "unknown"))).toBe(false);
    });

});
