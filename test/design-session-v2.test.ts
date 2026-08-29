/**
 * @fileoverview 验证第二版设计会话和审批记录的固定结构
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createDesignRun,
    importGeneratedImage,
    listDesignApprovals,
    listDesignRuns,
    readDesignApproval,
    readDesignSession,
    transitionDesignRun,
    writeDesignApproval,
} from "../lib/design-artifact.ts";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];
/**
 * 创建第二版设计会话临时夹具
 * @returns 临时根目录和状态根目录
 */
function fixture(): {root: string; stateRoot: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-session-v2-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state")};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design session v2", () => {
    test("records an exact standalone input and carries it into approval", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "feature/design",
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            runId: "shotgun-dashboard",
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        expect(created.session).toMatchObject({
            version: 2,
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            plan: null,
        });

        const image = join(fx.root, "approved.png");
        writeFileSync(image, TINY_PNG);
        const variant = importGeneratedImage({
            runDir: created.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(created.runDir, "board_ready", {revision: 1});
        writeDesignApproval(created.runDir, {
            runId: created.session.runId,
            revision: 1,
            screen: created.session.screen,
            imagePath: variant.path,
            direction: "Use the compact direction",
            branch: created.session.branch,
            plan: null,
            approvedAt: "2026-08-24T10:05:00.000Z",
        });
        expect(readDesignApproval(created.runDir)).toMatchObject({
            version: 3,
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            runId: "shotgun-dashboard",
        });
    });

    test("rejects legacy, open, and session-drifted approval records", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "feature/design",
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            runId: "strict-approval",
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const image = join(fx.root, "approved.png");
        writeFileSync(image, TINY_PNG);
        const variant = importGeneratedImage({
            runDir: created.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(created.runDir, "board_ready", {revision: 1});
        const approval = {
            runId: created.session.runId,
            revision: 1,
            screen: created.session.screen,
            imagePath: variant.path,
            direction: "Use the compact direction",
            branch: created.session.branch,
            plan: null,
            approvedAt: "2026-08-24T10:05:00.000Z",
        };
        expect(() => writeDesignApproval(created.runDir, {
            ...approval,
            screen: "Other screen",
        })).toThrow(/session|screen/i);
        writeDesignApproval(created.runDir, approval);

        const path = join(created.runDir, "approved.json");
        const current = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
        const withoutVersion = {...current};
        delete withoutVersion.version;
        const invalid = [
            {...current, version: 2},
            withoutVersion,
            {...current, unexpected: true},
            {...current, input: {...current.input as object, unexpected: true}},
            {...current, viewport: {...current.viewport as object, unexpected: true}},
            {...current, screen: "Other screen"},
            {...current, branch: "other-branch"},
            {...current, revision: 2},
        ];
        for (const record of invalid) {
            writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
            expect(() => readDesignApproval(created.runDir), JSON.stringify(record)).toThrow(/invalid design approval/i);
        }
    });

    test("resumes only the exact empty run directory and rejects identity drift", () => {
        const fx = fixture();
        const runDir = join(
            fx.stateRoot,
            "projects",
            "owner-repo",
            "designs",
            "dashboard-20260822-123456-run-resume",
        );
        mkdirSync(runDir, {recursive: true});
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "run-resume",
            now: new Date("2026-08-22T12:34:56.000Z"),
        });
        expect(created.runDir).toBe(runDir);
        expect(readDesignSession(runDir)).toEqual(created.session);

        const staleDir = join(
            fx.stateRoot,
            "projects",
            "owner-repo",
            "designs",
            "dashboard-20260822-130000-run-stale",
        );
        mkdirSync(staleDir, {recursive: true});
        expect(() => createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "run-stale",
            now: new Date("2026-08-22T14:00:00.000Z"),
        })).toThrow(/identity conflict/i);
    });

    test("rejects legacy, open, and drifted session records", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            plan: "tester-main-plan-20260824-100000.md",
            runId: "strict-session",
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const path = join(created.runDir, "session.json");
        const current = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
        const invalid = [
            {...current, version: 1},
            {...current, unexpected: true},
            {...current, input: {...current.input as object, unexpected: true}},
            {...current, runId: "other-run"},
            {...current, slug: "other-repo"},
            {...current, screen: ""},
            {...current, branch: ""},
            {...current, plan: "tester-main-plan.md", input: {type: "plan", value: "tester-main-plan.md"}},
            {...current, updatedAt: "2026-08-24T09:59:59.000Z"},
        ];
        for (const record of invalid) {
            writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
            expect(() => readDesignSession(created.runDir), JSON.stringify(record)).toThrow(/invalid design session/i);
        }
    });

    test("rejects open, duplicate, and path-drifted variant records", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            runId: "strict-variant",
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const image = join(fx.root, "variant.png");
        writeFileSync(image, TINY_PNG);
        importGeneratedImage({
            runDir: created.runDir,
            label: "A",
            savedPath: image,
            inspection: {status: "pass", issues: ""},
        });
        const path = join(created.runDir, "session.json");
        const current = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
        const variant = (current.variants as Array<Record<string, unknown>>)[0]!;
        const invalid = [
            {...current, variants: [{...variant, unexpected: true}]},
            {...current, variants: [{...variant, inspection: {...variant.inspection as object, unexpected: true}}]},
            {...current, variants: [variant, variant]},
            {...current, variants: [{...variant, path: join(fx.root, "outside.png")}]},
            {...current, variants: [{...variant, mimeType: "image/jpeg"}]},
        ];
        for (const record of invalid) {
            writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
            expect(() => readDesignSession(created.runDir), JSON.stringify(record)).toThrow(/invalid design session/i);
        }
    });

    test("lists only validated runs and approvals by recorded creation time", () => {
        const fx = fixture();
        const later = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Later",
            branch: "main",
            kind: "consultation",
            input: {type: "image", value: "references/later.png"},
            runId: "later",
            now: new Date("2026-08-24T12:00:00.000Z"),
        });
        const earlier = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Earlier",
            branch: "main",
            kind: "html",
            input: {type: "approved-run", value: "approved-source"},
            runId: "earlier",
            now: new Date("2026-08-24T09:00:00.000Z"),
        });
        const approvedImage = join(fx.root, "earlier-approved.png");
        writeFileSync(approvedImage, TINY_PNG);
        const approvedVariant = importGeneratedImage({
            runDir: earlier.runDir,
            label: "A",
            savedPath: approvedImage,
            inspection: {status: "pass", issues: ""},
        });
        transitionDesignRun(earlier.runDir, "board_ready", {revision: 1});
        writeDesignApproval(earlier.runDir, {
            runId: earlier.session.runId,
            revision: 1,
            screen: earlier.session.screen,
            imagePath: approvedVariant.path,
            direction: "Approved early direction",
            branch: "main",
            plan: null,
            approvedAt: "2026-08-24T09:10:00.000Z",
        });
        const invalid = join(fx.stateRoot, "projects", "owner-repo", "designs", "invalid");
        mkdirSync(invalid, {recursive: true});
        writeFileSync(join(invalid, "session.json"), "{}\n");

        expect(listDesignRuns(fx.stateRoot, "owner-repo").map((item) => item.session.runId))
            .toEqual(["earlier", "later"]);
        expect(listDesignApprovals(fx.stateRoot, "owner-repo").map((item) => item.approval.runId))
            .toEqual(["earlier"]);
        expect(later.session.runId).toBe("later");
    });

    test("rejects missing, mismatched, and unsafe input descriptors", () => {
        const fx = fixture();
        const base = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            kind: "shotgun" as const,
            runId: "invalid-input",
        };
        expect(() => createDesignRun({...base, input: {type: "description", value: ""}})).toThrow(/input/i);
        expect(() => createDesignRun({...base, input: {type: "plan", value: "../plan.md"}})).toThrow(/plan|input/i);
        expect(() => createDesignRun({...base, kind: "plan-review", input: {type: "description", value: "wrong"}})).toThrow(/plan|input/i);
    });
});
