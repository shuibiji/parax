/**
 * @fileoverview 验证看板反馈和五字段批准产物
 */
import {findProject, refreshFts, withParaxDbReadOnly} from "../lib/db";
import {writePlanning} from "../lib/artifacts/plan-artifact";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";

import {
    clearPendingFeedback,
    readDesignApproval,
    readDesignFeedback,
    writeDesignApproval,
    writeDesignFeedback,
} from "../lib/design/design-artifact.ts";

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

/**
 * 替换当前夹具的设计元数据
 * @param project 项目目录
 * @param value 待验证的记录
 */
function replaceMetadata(project: string, value: object) {
    writePlanning(resolve(project, "../.."), "owner-repo", (db, id) => {
        db.run("UPDATE parax_designs SET meta_json = ? WHERE project_id = ?", [JSON.stringify(value), id]);
    });
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design run artifacts", () => {
    test("reads a cold project and its approved image in read-only directories without sidecars", () => {
        const root = stateRoot();
        const project = join(root, "projects/owner-repo");
        const dir = join(project, "designs/dashboard-20260822");
        mkdirSync(dir, {recursive: true});
        writeFileSync(join(dir, "variant-B.png"), TINY_PNG);
        expect(readDesignFeedback(dir, "b-20260822-123456-abc123")).toBeNull();
        expect(() => readDesignApproval(dir)).toThrow("invalid design approval");
        expect(readdirSync(root)).toEqual(["projects"]);
        expect(readdirSync(project)).toEqual(["designs"]);
        const approval = writeDesignApproval(dir, {approved_variant: "B", feedback: "Use B", screen: "Dashboard"}, "main");
        chmodSync(root, 0o555);
        chmodSync(project, 0o555);
        try {
            expect(readDesignApproval(dir)).toEqual(approval);
            expect(readdirSync(root).sort()).toEqual(["parax.db", "projects"]);
            expect(readdirSync(project).sort()).toEqual(["designs"]);
        } finally {
            chmodSync(root, 0o700);
            chmodSync(project, 0o700);
        }
    });

    test("clears absent pending feedback without creating the database", () => {
        const root = stateRoot();
        const project = join(root, "projects/owner-repo");
        const dir = join(project, "designs/dashboard-20260822");
        mkdirSync(dir, {recursive: true});
        expect(clearPendingFeedback(dir, "b-20260822-123456-abc123")).toBe(false);
        expect(readdirSync(root)).toEqual(["projects"]);
        expect(readdirSync(project)).toEqual(["designs"]);
    });

    test("clears absent pending feedback without registering a cold project in an existing database", () => {
        const root = stateRoot();
        const project = join(root, "projects/owner-repo");
        const dir = join(project, "designs/dashboard-20260822");
        writePlanning(root, "other", () => {});
        expect(readDesignFeedback(dir, "b-20260822-123456-abc123")).toBeNull();
        expect(clearPendingFeedback(dir, "b-20260822-123456-abc123")).toBe(false);
        expect(withParaxDbReadOnly(root, db => findProject(db, "owner-repo"))).toBeNull();
    });

    test("writes and reads pending and submitted feedback for the exact Board", () => {
        const root = stateRoot();
        const designDir = join(root, "projects/owner-repo/designs/dashboard-20260822");
        mkdirSync(designDir, {recursive: true});
        const boardId = "b-20260822-123456-abc123";
        const pending = {
            preferred: null,
            ratings: {},
            comments: {B: "Keep the hierarchy"},
            overall: "Try a denser version",
            regenerated: true as const,
            regenerateAction: "more_like_C",
            boardId,
            publishedAt: "2026-08-22T12:50:00.000Z",
        };
        expect(readDesignFeedback(designDir, boardId)).toBeNull();
        const sibling = join(root, "projects/other/designs/dashboard-20260822");
        const otherPending = {...pending, overall: "Keep the original"};
        writeDesignFeedback(designDir, pending);
        writeDesignFeedback(sibling, otherPending);
        writePlanning(root, "owner-repo", (db, project) => {
            const {id} = db.query<{id: string}, [string]>("SELECT id FROM parax_designs WHERE project_id = ?").get(project)!;
            refreshFts(db, {project_id: project, source_table: "parax_designs", source_id: id, title: boardId, content: pending.overall, tags: "feedback-pending"});
        });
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
        const project = join(root, "projects/owner-repo");
        expect(projectRows(project, "SELECT meta_json FROM parax_designs ORDER BY kind").map((row) => JSON.parse(String(row.meta_json))))
            .toEqual([submitted, pending]);
        const other = "b-20260822-140000-other";
        expect(readDesignFeedback(designDir, other)).toBeNull();
        expect(clearPendingFeedback(designDir, other)).toBe(false);
        expect(clearPendingFeedback(designDir, boardId)).toBe(true);
        expect(readDesignFeedback(designDir, boardId)).toEqual(submitted);
        expect(projectRows(project, "SELECT kind FROM parax_designs")).toEqual([{kind: "feedback"}]);
        expect(projectRows(project, "SELECT source_id FROM parax_search_fts")).toEqual([]);
        expect(readDesignFeedback(sibling, boardId)).toEqual(otherPending);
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
            {preferred: "I"},
            {ratings: {I: 5}},
            {ratings: {A: 6}},
            {comments: {I: "Not a variant"}},
            {regenerateAction: "more_like_I"},
        ];
        for (const patch of invalid) {
            const value = {...feedback, ...patch};
            expect(() => writeDesignFeedback(join(root, "projects/owner-repo/designs/dashboard-20260822"), value as never), JSON.stringify(value)).toThrow(/feedback/i);
            expect(existsSync(join(root, "parax.db"))).toBe(false);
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
        const project = join(root, "projects/owner-repo");
        const assets = () => projectRows(project, `SELECT d.kind, a.rel_path, a.mime_type, a.size_bytes FROM parax_assets a
            JOIN parax_designs d ON d.id = a.owner_id WHERE a.owner_table = 'parax_designs'`);
        expect(assets()).toEqual([{kind: "approval", rel_path: "designs/dashboard-20260822/variant-B.png", mime_type: "image/png", size_bytes: TINY_PNG.length}]);
        expect(readFileSync(image)).toEqual(TINY_PNG);
        expect(readdirSync(designDir)).toEqual(["variant-B.png"]);

        const updated = writeDesignApproval(designDir, {...input, feedback: "Keep B and enlarge the CTA"}, "feature/design");
        expect(readDesignApproval(designDir)).toEqual(updated);
        expect(assets()).toHaveLength(1);
        expect(updated.feedback).toBe("Keep B and enlarge the CTA");
        const other = join(root, "projects/other/designs/dashboard-20260822");
        mkdirSync(other, {recursive: true});
        writeFileSync(join(other, "variant-B.png"), TINY_PNG);
        const sibling = writeDesignApproval(other, input, "main");
        writeFileSync(join(designDir, "variant-A.png"), TINY_PNG);
        writeDesignApproval(designDir, {...input, approved_variant: "A"}, "main");
        expect(assets()).toEqual([{kind: "approval", rel_path: "designs/dashboard-20260822/variant-A.png", mime_type: "image/png", size_bytes: TINY_PNG.length}]);
        expect(readFileSync(image)).toEqual(TINY_PNG);
        expect(readDesignApproval(other)).toEqual(sibling);
        expect(projectRows(join(root, "projects/other"), "SELECT rel_path FROM parax_assets"))
            .toEqual([{rel_path: "designs/dashboard-20260822/variant-B.png"}]);
    });

    test.each([{unexpected: true}, {approved_variant: "I"}, {feedback: ""}, {screen: ""}, {branch: ""}, {date: "invalid"}])(
        "accepts reformatted approvals and replaces a damaged record after confirmation: %j", (patch) => {
            const project = join(stateRoot(), "projects/owner-repo");
            const root = join(project, "designs/dashboard-20260822");
            mkdirSync(root, {recursive: true});
            writeFileSync(join(root, "variant-A.png"), TINY_PNG);
            const input = {approved_variant: "A", feedback: "Use A", screen: "Dashboard"};
            const approval = writeDesignApproval(root, input, "main");
            replaceMetadata(project, Object.fromEntries(Object.entries(approval).reverse()));
            expect(readDesignApproval(root)).toEqual(approval);
            replaceMetadata(project, {...approval, ...patch});
            expect(() => readDesignApproval(root)).toThrow();
            const saved = writeDesignApproval(root, input, "main");
            expect(readDesignApproval(root)).toEqual(saved);
        },
    );

    test("rejects malformed stored feedback instead of treating it as absent", () => {
        const project = join(stateRoot(), "projects/owner-repo");
        const root = join(project, "designs/dashboard-20260822");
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
        replaceMetadata(project, feedback);
        expect(readDesignFeedback(root, boardId)).toEqual(feedback);
        replaceMetadata(project, {...feedback, ratings: {Z: 99}});
        expect(() => readDesignFeedback(root, boardId)).toThrow(/rating/i);
        expect(readDesignFeedback(root, "b-20260822-150000-other")).toBeNull();
    });
});
