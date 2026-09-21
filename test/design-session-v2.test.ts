/**
 * @fileoverview 验证第二版设计会话的固定结构
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createDesignRun,
    type DesignSession,
    type DesignVariant,
    listDesignRuns,
    readDesignSession,
} from "../lib/design-artifact.ts";
import {listFinalizedDesigns, readFinalizedDesign, writeFinalizedDesign} from "../lib/design-finalized.ts";

// 校验媒体格式所用的 PNG 字节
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

/**
 * 准备保留 HTML 会话的固定字段与准确目录
 * @param fx 隔离的文件目录
 */
function retainedHtml(fx: ReturnType<typeof fixture>) {
    const options = {
        stateRoot: fx.stateRoot,
        slug: "owner-repo",
        screen: "Dashboard",
        branch: "main",
        kind: "html" as const,
        input: {type: "description" as const, value: "An HTML queue prototype"},
        runId: "retained-html",
        now: new Date("2026-08-24T10:00:00.000Z"),
    };
    const runDir = join(fx.stateRoot, "projects", options.slug, "designs", "dashboard-20260824-100000-retained-html");
    const session: DesignSession = {
        version: 2,
        runId: "retained-html",
        slug: "owner-repo",
        screen: "Dashboard",
        branch: "main",
        plan: null,
        kind: "html",
        input: {type: "description", value: "An HTML queue prototype"},
        status: "created",
        revision: 0,
        variants: [],
        createdAt: "2026-08-24T10:00:00.000Z",
        updatedAt: "2026-08-24T10:00:00.000Z",
    };
    return {options, runDir, session};
}

describe("design session v2", () => {
    test("records and reads the exact HTML input", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "feature/design",
            kind: "html",
            input: {type: "description", value: "Explore a compact dashboard"},
            runId: "html-dashboard",
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        expect(created.session).toMatchObject({
            version: 2,
            kind: "html",
            input: {type: "description", value: "Explore a compact dashboard"},
            plan: null,
        });

        expect(readDesignSession(created.runDir)).toEqual(created.session);
    });

    test("writes the complete canonical HTML session schema", () => {
        const retained = retainedHtml(fixture());
        const created = createDesignRun(retained.options);
        expect(created).toEqual({runDir: retained.runDir, session: retained.session});
        expect(readFileSync(join(created.runDir, "session.json"), "utf8"))
            .toBe(`${JSON.stringify(retained.session, null, 2)}\n`);
    });

    test.each(["read", "list", "create", "finalized"])("accepts a retained HTML session through %s", (entry) => {
        const fx = fixture();
        const retained = retainedHtml(fx);
        mkdirSync(retained.runDir, {recursive: true});
        const path = join(retained.runDir, "session.json");
        const bytes = `${JSON.stringify(retained.session, null, 2)}\n`;
        writeFileSync(path, bytes);
        if (entry === "read") {
            expect(readDesignSession(retained.runDir)).toEqual(retained.session);
        } else if (entry === "list") {
            expect(listDesignRuns(fx.stateRoot, retained.options.slug))
                .toEqual([{runDir: retained.runDir, session: retained.session}]);
        } else if (entry === "create") {
            const next = createDesignRun({...retained.options, runId: "next-html"});
            expect(next.session.runId).toBe("next-html");
            expect(readDesignSession(next.runDir)).toEqual(next.session);
        } else {
            expect(listFinalizedDesigns(fx.stateRoot, retained.options.slug)).toEqual([]);
            const staged = join(fx.root, "prototype.html");
            writeFileSync(staged, "<!doctype html><title>Queue</title>\n");
            const written = writeFinalizedDesign({
                runDir: retained.runDir,
                source: retained.options.input,
                stagedPath: staged,
                outputType: "html",
                pretextVersion: "0.0.8",
            });
            expect(readFinalizedDesign(retained.runDir)).toEqual(written);
            expect(listFinalizedDesigns(fx.stateRoot, retained.options.slug))
                .toEqual([{runDir: retained.runDir, session: retained.session, metadata: written}]);
            expect(readFileSync(written.outputPath)).toEqual(readFileSync(staged));
        }
        expect(readFileSync(path, "utf8")).toBe(bytes);
    });

    test("reuses an exact HTML identity without rewriting and rejects changed input", () => {
        const retained = retainedHtml(fixture());
        const created = createDesignRun(retained.options);
        const path = join(created.runDir, "session.json");
        const bytes = readFileSync(path);
        expect(createDesignRun({...retained.options, now: new Date("2026-08-25T10:00:00.000Z")})).toEqual(created);
        expect(() => createDesignRun({...retained.options, input: {type: "description", value: "Other page"}}))
            .toThrow(/identity conflict/i);
        expect(readFileSync(path)).toEqual(bytes);
    });

    test.each([false, true])("resumes an exact interrupted HTML directory with temporary file %s", (withTemp) => {
        const retained = retainedHtml(fixture());
        mkdirSync(retained.runDir, {recursive: true});
        const temp = join(retained.runDir, "session.json.123.00000000-0000-4000-8000-000000000000.tmp");
        if (withTemp) {
            writeFileSync(temp, "partial");
        }
        expect(() => createDesignRun({...retained.options, now: new Date("2026-08-25T10:00:00.000Z")}))
            .toThrow(/identity conflict/i);
        expect(createDesignRun(retained.options)).toEqual({runDir: retained.runDir, session: retained.session});
        expect(readDesignSession(retained.runDir)).toEqual(retained.session);
        expect(existsSync(temp)).toBe(false);
    });

    test("reads retained variants and rejects malformed fields without rewriting", () => {
        const retained = retainedHtml(fixture());
        mkdirSync(retained.runDir, {recursive: true});
        const imagePath = join(retained.runDir, "variant-A.png");
        writeFileSync(imagePath, TINY_PNG);
        const variant: DesignVariant = {label: "A", path: imagePath, mimeType: "image/png", inspection: {status: "pass", issues: ""}};
        const session: DesignSession = {...retained.session, status: "generating", revision: 1, variants: [variant], updatedAt: "2026-08-24T10:05:00.000Z"};
        const path = join(retained.runDir, "session.json");
        const bytes = `${JSON.stringify(session, null, 2)}\n`;
        writeFileSync(path, bytes);
        expect(readDesignSession(retained.runDir)).toEqual(session);
        expect(readFileSync(path, "utf8")).toBe(bytes);
        const invalid = [
            {...session, status: "unknown"},
            {...session, revision: -1},
            {...session, revision: 0.5},
            {...session, variants: null},
            {...session, variants: [variant, variant]},
            {...session, variants: [{...variant, unexpected: true}]},
            {...session, variants: [{...variant, label: "../A"}]},
            {...session, variants: [{...variant, path: join(retained.runDir, "outside.png")}]},
            {...session, variants: [{...variant, mimeType: "image/jpeg"}]},
            {...session, variants: [{...variant, inspection: {status: "other", issues: ""}}]},
            {...session, variants: [{...variant, inspection: {...variant.inspection, unexpected: true}}]},
            {...session, updatedAt: "2026-08-24T09:59:59.000Z"},
            {...session, updatedAt: "invalid"},
        ];
        for (const record of invalid) {
            const changed = `${JSON.stringify(record, null, 2)}\n`;
            expect(changed).not.toBe(bytes);
            writeFileSync(path, changed);
            expect(() => readDesignSession(retained.runDir)).toThrow(/invalid design session/i);
            expect(readFileSync(path, "utf8")).toBe(changed);
        }
        writeFileSync(path, bytes);
        writeFileSync(imagePath, "not an image");
        expect(() => readDesignSession(retained.runDir)).toThrow(/invalid design session/i);
        rmSync(imagePath);
        expect(() => readDesignSession(retained.runDir)).toThrow(/invalid design session/i);
    });

    test("rejects legacy, open, and drifted session records", () => {
        const fx = fixture();
        const created = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            plan: "tester-main-plan-20260824-100000.md",
            kind: "html",
            input: {type: "plan", value: "tester-main-plan-20260824-100000.md"},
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
        ];
        for (const record of invalid) {
            writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
            expect(() => readDesignSession(created.runDir), JSON.stringify(record)).toThrow(/invalid design session/i);
        }
    });

    test("lists validated runs by recorded creation time", () => {
        const fx = fixture();
        const later = createDesignRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Later",
            branch: "main",
            kind: "html",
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
        const invalid = join(fx.stateRoot, "projects", "owner-repo", "designs", "invalid");
        mkdirSync(invalid, {recursive: true});
        writeFileSync(join(invalid, "session.json"), "{}\n");

        expect(listDesignRuns(fx.stateRoot, "owner-repo")).toEqual([earlier, later]);
    });

    test("rejects empty and unsafe input descriptors", () => {
        const fx = fixture();
        const base = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "main",
            kind: "html" as const,
            runId: "invalid-input",
        };
        expect(() => createDesignRun({...base, input: {type: "description", value: ""}})).toThrow(/input/i);
        expect(() => createDesignRun({...base, input: {type: "plan", value: "../plan.md"}})).toThrow(/plan|input/i);
    });
});
