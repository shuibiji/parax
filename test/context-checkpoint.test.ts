/**
 * @fileoverview 验证检查点的固定字段、文件名、正文结构和原文保留
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {listContextCheckpoints, readContextCheckpoint, renderContextCheckpoint, writeContextCheckpoint, type ContextCheckpoint} from "../lib/services/context-checkpoint";

import {withProjectWrite} from "../lib/db";

const NAME = "20260812-120000-authentication-refactor.md";
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "checkpoint-")); });
afterEach(() => rmSync(root, {recursive: true, force: true}));

/**
 * 一次写入同一项目的存档样本，返回项目状态目录
 * @param rows 存档键和正文
 */
function seed(rows: {name: string; content: string}[]) {
    withProjectWrite(root, "project", (db, project, user) => {
        db.run(`INSERT OR REPLACE INTO parax_context_checkpoints (id, created_by, created_at, updated_by, updated_at,
            user_id, project_id, checkpoint_key, branch, title, status, content)
            SELECT value->>'$.name', ?1, ?2, ?1, ?2, ?1, ?3, value->>'$.name', 'feature/auth',
                'Authentication refactor', 'in-progress', value->>'$.content' FROM json_each(?4)`,
        [user, "2026-08-12T12:00:00.000Z", project, JSON.stringify(rows)]);
    });
    return join(root, "projects/project");
}

/**
 * 按精确引用读取一份存档样本
 * @param content 存档正文
 * @param name 存档键
 */
function read(content: string, name = NAME) {
    const directory = seed([{name, content}]);
    return readContextCheckpoint(join(directory, name), directory);
}

/**
 * 给每份异常正文分配合法的独立存档键，核对全部拒收结果
 * @param contents 异常正文
 */
function rejectedBodies(contents: string[]) {
    const rows = contents.map((content, index) => ({content, name: NAME.replace(".md", `-${String(index).padStart(4, "0")}.md`)}));
    const {checkpoints, unreadable} = listContextCheckpoints(seed(rows));
    expect(checkpoints).toEqual([]);
    expect(unreadable.map((item) => item.filename)).toEqual(rows.map((row) => row.name).reverse());
    return unreadable;
}

/**
 * 通过保存入口校验并发布输入
 * @param value 保存字段
 */
function save(value: unknown) {
    return writeContextCheckpoint("project", value, {PARAX_STATE_ROOT: root});
}

/**
 * 生成固定结构的检查点
 */
function validCheckpoint(): string {
    return `---
status: in-progress
branch: "feature/auth"
timestamp: "2026-08-12T12:00:00.000Z"
files_modified: []
---

## Working on: Authentication refactor

### Summary

The implementation is ready for review.

### Decisions Made

- Keep the existing session boundary.

### Remaining Work

1. Run the focused review.

### Notes

- None.
`;
}

/**
 * 返回保存入口所需的字段
 */
function input(): Omit<ContextCheckpoint, "timestamp" | "status"> {
    return {
        title: "Authentication refactor",
        branch: "feature/auth",
        files_modified: [],
        summary: "The implementation is ready for review.",
        decisions_made: "- Keep the existing session boundary.",
        remaining_work: "1. Run the focused review.",
        notes: "- None.",
    };
}

describe("context checkpoint artifact", () => {
    test("rejects an explicit empty state root without writing to the home directory", () => {
        expect(() => writeContextCheckpoint("project", input(), {HOME: root, PARAX_STATE_ROOT: ""}))
            .toThrow("ParaX state root must be absolute");
        expect(readdirSync(root)).toEqual([]);
    });

    test("accepts the fixed fields and base or collision filename", () => {
        const parsed = read(validCheckpoint());
        expect(parsed).toEqual({...input(), status: "in-progress", timestamp: "2026-08-12T12:00:00.000Z"});
        expect(renderContextCheckpoint(parsed)).toBe(validCheckpoint());
        expect(read(validCheckpoint(), NAME.replace(".md", "-a1z9.md"))).toEqual(parsed);
        expect(read(validCheckpoint().replace("status: in-progress", "status: completed").replace('"feature/auth"', "feature/auth")).status).toBe("completed");
    });

    test("recognizes parent segments only at native path separators", () => {
        const files_modified = ["..\\a.ts", "src/..\\b.ts"];
        const value = {...input(), files_modified};
        if (process.platform === "win32") {
            for (const path of files_modified) {
                expect(() => save({...value, files_modified: [path]})).toThrow("repository-relative paths");
            }
        } else {
            expect(save(value).checkpoint.files_modified).toEqual(files_modified);
        }
    });

    test("preserves optional duration and escaped paths", () => {
        const parsed = read(validCheckpoint());
        const checkpoint = {...parsed, session_duration_s: 0, files_modified: ['a "quote".ts', "line\nname.ts", "return\rname.ts"]};
        const content = renderContextCheckpoint(checkpoint);
        expect(content).toContain("session_duration_s: 0\nfiles_modified:\n");
        expect(content).not.toContain("return\rname");
        expect(read(content)).toEqual(checkpoint);
        expect(parsed).not.toHaveProperty("session_duration_s");
    });

    test("rejects filenames that disagree with their saved time or title", () => {
        const names = [
            "20261312-120000-authentication-refactor.md",
            "20260230-120000-authentication-refactor.md",
            "20260812-250000-authentication-refactor.md",
            "20260812-120001-authentication-refactor.md",
            "20260812-120000-other-title.md",
            "20260812-120000-authentication-refactor-ABC1.md",
            "20260812-120000-authentication-refactor-abc.md",
            "20260812-120000-0001-authentication-refactor.md",
            "checkpoint.md",
            `nested/${NAME}`, `nested/../${NAME}`, `../${NAME}`, `/${NAME}`, "..",
        ];
        const directory = seed([...names, NAME].map((name) => ({name, content: validCheckpoint()})));
        const {checkpoints, unreadable} = listContextCheckpoints(directory);
        expect(checkpoints.map((item) => item.path)).toEqual([join(directory, NAME)]);
        expect(unreadable.map((item) => item.filename)).toEqual(names.sort().reverse());
        expect(unreadable.every((item) => item.reason.includes("filename does not match"))).toBe(true);
    });

    test("rejects missing extra invalid and structurally ambiguous fields", () => {
        const source = validCheckpoint();
        const mutations = [
            source.replace("status: in-progress", "status: unknown"),
            source.replace("status: in-progress", "status: in-progress\nhead: obsolete"),
            source.replace('branch: "feature/auth"', 'branch: ""'),
            source.replace("files_modified: []", "files_modified: null"),
            source.replace("files_modified: []", "session_duration_s: -1\nfiles_modified: []"),
            source.replace("files_modified: []", "session_duration_s: 1.5\nfiles_modified: []"),
            source.replace("### Decisions Made", "### Decision Log"),
            source.replace("\n\n### Summary", "\nStray text.\n\n### Summary"),
            source.replace("\n\n### Summary", "\n### Summary"),
            source.replace("### Remaining Work", "### Summary\n\nDuplicate.\n\n### Remaining Work"),
            source.replace("### Notes", "## Extra\n\nExtra.\n\n### Notes"),
            ...[" ", "  ", "   "].map((indent) => source.replace(
                "The implementation is ready for review.",
                `The implementation is ready for review.\n\n${indent}### Notes\n\nExtra.`,
            )),
            source.replace("### Notes\n\n- None.\n", "### Notes\n\n"),
            source.slice(0, -1),
            `${source}\n`,
            source.replaceAll("\n", "\r\n"),
            source.replace("- None.\n", "```text\nunclosed\n"),
            source.replace("Authentication refactor", "Authentication\0refactor"),
        ];
        rejectedBodies(mutations);
        expect(() => read(source.replace("2026-08-12", "2026-02-30"))).toThrow("valid UTC ISO timestamp");
    });

    const fields = ["summary", "decisions_made", "remaining_work", "notes"] as const;
    test("rejects fixed-level ATX headings in inputs and saved files", () => {
        const bodies = ["#", "##", "###", "### \t", "  ###", "<div>\n### Notes\n</div>", "\t```\n### Extra\n\t```"];
        const contents = bodies.flatMap((body) => fields.map((field) => {
            const value = {...input(), [field]: body};
            expect(() => save(value)).toThrow("extra fixed-level heading");
            return renderContextCheckpoint({...value, status: "in-progress", timestamp: "2026-08-12T12:00:00.000Z"});
        }));
        const unreadable = rejectedBodies(contents);
        for (const item of unreadable) {
            expect(item.reason).toContain("five fixed headings");
        }
    });

    test.each([
        "A paragraph.\n\n---\n\nAnother paragraph.",
        "### body", "```text\n``` \n### Inside\n```",
        "```npm test``` passed.", "> ### Quoted", "- ### Item", "Item\n---",
        "- First item.\n\n---\n\nAnother paragraph.",
        "- First item\n  ordinary continuation.\n- Second item",
        "```markdown\nAdditional context\n---\n```",
        "#### Detail\n\nA paragraph.",
        "<div>\nOrdinary text.\n</div>",
    ].flatMap((body) => fields.map((field) => [field, body] as const)))("preserves %s body %#", (field, body) => {
        const saved = save({...input(), [field]: body});
        expect(saved.checkpoint[field]).toBe(body);
        expect(readContextCheckpoint(saved.path, join(root, "projects/project"))).toEqual(saved.checkpoint);
    });

    test("preserves user text and permits subordinate headings and closed fences", () => {
        const saved = save({...input(), title: "  认证流程  ", summary: "A summary.\n\n#### Detail\n\n```markdown\n### Notes\n```"});
        const parsed = readContextCheckpoint(saved.path, join(root, "projects/project"));
        expect(parsed.title).toBe("  认证流程  ");
        expect(parsed.summary).toBe("A summary.\n\n#### Detail\n\n```markdown\n### Notes\n```");
    });

    test("preserves Unicode separators inside a title on the same LF-delimited line", () => {
        const title = "A\u2028B\u2029C";
        const saved = save({...input(), title});
        expect(readContextCheckpoint(saved.path, join(root, "projects/project")).title).toBe(title);
    });

    test("counts Unicode code points separately from the file byte limit", () => {
        const title = "x".repeat(239) + "📋";
        const notes = "x".repeat(65535) + "📋";
        const saved = save({...input(), title, notes});
        expect(readContextCheckpoint(saved.path, join(root, "projects/project"))).toMatchObject({title, notes});
        expect(() => save({...input(), notes: "📋".repeat(65536)})).toThrow("256 KiB");
    });

    test("rejects a title or body that UTF-8 publication would silently change", () => {
        for (const field of ["title", "summary", "decisions_made", "remaining_work", "notes"]) {
            expect(() => save({...input(), [field]: "A\ud800"})).toThrow("representable in UTF-8");
        }
    });

    test("removes trailing line feeds from all four bodies", () => {
        const value = input();
        const saved = save({...value, summary: value.summary + "\n", decisions_made: value.decisions_made + "\n\n",
            remaining_work: value.remaining_work + "\n", notes: value.notes + "\n\n"});
        expect(saved.checkpoint).toMatchObject(value);
        expect(readContextCheckpoint(saved.path, join(root, "projects/project"))).toEqual(saved.checkpoint);
    });

    test("validates the seven inputs and optional duration without accepting retired fields", () => {
        expect(save(input()).checkpoint).toMatchObject(input());
        expect(save({...input(), session_duration_s: 125}).checkpoint).toHaveProperty("session_duration_s", 125);
        for (const [patch, error] of [
            [{source_skill: "implement"}, "input contains unknown field: source_skill"],
            [{head: "obsolete"}, "input contains unknown field: head"],
            [{branch: "bad\nbranch"}, "branch must be non-empty single-line text"],
            [{title: "x".repeat(241)}, "title exceeds 240 characters"],
            [{files_modified: ["bad\0path"]}, "files_modified must contain repository-relative paths without NUL"],
            [{files_modified: ["/outside"]}, "files_modified must contain repository-relative paths without NUL"],
            [{files_modified: ["../outside"]}, "files_modified must contain repository-relative paths without NUL"],
            [{summary: "x".repeat(65537)}, "summary must contain valid non-empty text"],
            [{session_duration_s: null}, "session_duration_s must be a non-negative integer"],
            [{session_duration_s: -1}, "session_duration_s must be a non-negative integer"],
        ] as const) {
            expect(() => save({...input(), ...patch})).toThrow(`Context checkpoint ${error}`);
        }
    });
});
