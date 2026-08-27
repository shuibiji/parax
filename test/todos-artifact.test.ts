/**
 * @fileoverview 验证 TODOS 规范产物的添加、更新、完成和替换规则
 */
import {afterEach, describe, expect, test} from "bun:test";
import {chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    addTodo,
    annotateTodoFixed,
    completeTodo,
    inspectTodos,
    replaceTodos,
    todoId,
    todoStats,
    type TodoInput,
} from "../lib/todos-artifact.ts";

const dirs: string[] = [];

/**
 * 创建 TODOS 产物夹具
 * @returns 临时目录和目标路径
 */
function fixture(): {dir: string; target: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-todos-artifact-"));
    dirs.push(dir);
    return {dir, target: join(dir, "TODOS.md")};
}

/**
 * 创建待办输入
 * @param overrides 字段覆盖值
 * @returns 待办输入
 */
function input(overrides: Partial<TodoInput> = {}): TodoInput {
    return {
        component: "Review",
        title: "Handle stale sessions",
        what: "Reject stale session state before review resumes.",
        why: "A stale session can attach evidence to the wrong review run.",
        context: "The review runtime reads session.json before restoring a saved run.",
        effort: "S",
        priority: "P1",
        sourceKey: "review:plan-a:T1",
        ...overrides,
    };
}

/**
 * 读取文件正文
 * @param path 文件路径
 * @returns 文件正文
 */
function text(path: string): string {
    return readFileSync(path, "utf8");
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("TODOS artifact", () => {
    test("creates one canonical root backlog from an approved item", () => {
        const fx = fixture();
        expect(inspectTodos(fx.target).status).toBe("missing");

        const added = addTodo(fx.target, input());
        expect(added).toMatchObject({changed: true, state: "open"});
        expect(added.id).toBe(todoId("Review", "review:plan-a:T1"));
        expect(text(fx.target)).toBe([
            "# TODOS",
            "",
            "## Review",
            "",
            `<!-- parax-todo-id: ${added.id} -->`,
            "### Handle stale sessions",
            "",
            "**What:** Reject stale session state before review resumes.",
            "",
            "**Why:** A stale session can attach evidence to the wrong review run.",
            "",
            "**Context:** The review runtime reads session.json before restoring a saved run.",
            "",
            "**Effort:** S",
            "**Priority:** P1",
            "",
            "## Completed",
            "",
        ].join("\n"));
        expect(inspectTodos(fx.target).status).toBe("canonical");
    });

    test("keeps an identical rerun byte-for-byte unchanged", () => {
        const fx = fixture();
        const first = addTodo(fx.target, input());
        const before = text(fx.target);
        const second = addTodo(fx.target, input());
        expect(second).toEqual({...first, changed: false});
        expect(text(fx.target)).toBe(before);
        expect(text(fx.target).match(/parax-todo-id/g)).toHaveLength(1);
    });

    test("updates the same source item and reorders it without dropping user prose", () => {
        const fx = fixture();
        const first = addTodo(fx.target, input({priority: "P3"}));
        addTodo(fx.target, input({
            component: "Review",
            title: "Keep a low-priority note",
            priority: "P4",
            sourceKey: "review:plan-a:T2",
        }));
        const seeded = text(fx.target).replace(
            "**Priority:** P3",
            "A user-authored note that must survive.\n\n**Priority:** P3",
        );
        writeFileSync(fx.target, seeded);

        const updated = addTodo(fx.target, input({
            title: "Reject stale sessions",
            context: "Updated recovery evidence.",
            priority: "P0",
        }));
        expect(updated).toMatchObject({id: first.id, changed: true, state: "open"});
        const body = text(fx.target);
        expect(body).toContain("A user-authored note that must survive.");
        expect(body).toContain("### Reject stale sessions");
        expect(body).toContain("**Context:** Updated recovery evidence.");
        expect(body.indexOf("### Reject stale sessions")).toBeLessThan(body.indexOf("### Keep a low-priority note"));
        expect(body.match(new RegExp(first.id, "g"))).toHaveLength(1);
    });

    test("ignores headings and fields inside fenced examples", () => {
        const fx = fixture();
        writeFileSync(fx.target, [
            "# TODOS",
            "",
            "Intro text.",
            "",
            "```markdown",
            "## Fake",
            "### Fake item",
            "**Priority:** P0",
            "```",
            "",
            "## Completed",
            "",
        ].join("\n"));
        expect(inspectTodos(fx.target).status).toBe("canonical");
        addTodo(fx.target, input({component: "设计", title: "验证中文布局", sourceKey: "设计:布局:1"}));
        const body = text(fx.target);
        expect(body).toContain("## Fake\n### Fake item");
        expect(body).toContain("## 设计");
        expect(body).toContain("### 验证中文布局");
    });

    test("preserves CRLF when changing a canonical file", () => {
        const fx = fixture();
        writeFileSync(fx.target, "# TODOS\r\n\r\n## Completed\r\n");
        addTodo(fx.target, input());
        const body = text(fx.target);
        expect(body).toContain("\r\n");
        expect(body.replaceAll("\r\n", "")).not.toContain("\n");
    });

    test("annotates a verified fix but only Ship completes it", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        expect(annotateTodoFixed(fx.target, {
            id: added.id,
            skill: "design-review",
            branch: "feature/design",
            date: "2026-08-24",
        })).toMatchObject({changed: true, state: "open"});
        expect(text(fx.target)).toContain(
            "**Fixed:** design-review on feature/design (2026-08-24), pending ship",
        );
        expect(text(fx.target).indexOf("### Handle stale sessions"))
            .toBeLessThan(text(fx.target).indexOf("## Completed"));

        expect(completeTodo(fx.target, {
            id: added.id,
            version: "1.2.3",
            date: "2026-08-25",
        })).toMatchObject({changed: true, state: "completed"});
        const completed = text(fx.target);
        expect(completed.indexOf("## Completed")).toBeLessThan(completed.indexOf("### Handle stale sessions"));
        expect(completed).not.toContain("pending ship");
        expect(completed).toContain("**Completed:** v1.2.3 (2026-08-25)");
        expect(completeTodo(fx.target, {
            id: added.id,
            version: "1.2.3",
            date: "2026-08-25",
        }).changed).toBe(false);
    });

    test("does not reopen or duplicate a completed source", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        completeTodo(fx.target, {id: added.id, version: "1.2.3", date: "2026-08-25"});
        const before = text(fx.target);
        expect(addTodo(fx.target, input())).toMatchObject({changed: false, state: "completed"});
        expect(text(fx.target)).toBe(before);
    });

    test("classifies an existing empty backlog as disorganized and preserves it", () => {
        const fx = fixture();
        writeFileSync(fx.target, "");

        expect(inspectTodos(fx.target)).toMatchObject({status: "disorganized"});
        expect(() => addTodo(fx.target, input())).toThrow("disorganized");
        expect(text(fx.target)).toBe("");
    });

    test("rejects invalid fields and disorganized automatic writes without changing bytes", () => {
        const fx = fixture();
        expect(() => addTodo(fx.target, input({priority: "P9" as TodoInput["priority"]})))
            .toThrow("priority");
        expect(() => addTodo(fx.target, input({effort: "XXL" as TodoInput["effort"]})))
            .toThrow("effort");

        const legacy = "# TODO\n\n- [ ] P1: legacy item\n";
        writeFileSync(fx.target, legacy);
        expect(inspectTodos(fx.target).status).toBe("disorganized");
        expect(() => addTodo(fx.target, input())).toThrow("disorganized");
        expect(text(fx.target)).toBe(legacy);
    });

    test("validates an approved staged replacement before one atomic target write", () => {
        const fx = fixture();
        const legacy = "# TODO\n\n- [ ] P1: legacy item\n";
        writeFileSync(fx.target, legacy);
        const invalid = join(fx.dir, "invalid.md");
        writeFileSync(invalid, "# TODOS\n\n## Review\n\n### Missing fields\n\n## Completed\n");
        expect(() => replaceTodos(fx.target, invalid)).toThrow("canonical");
        expect(text(fx.target)).toBe(legacy);

        const stagedTarget = join(fx.dir, "staged-target.md");
        addTodo(stagedTarget, input({context: "Legacy item preserved: P1 legacy item."}));
        expect(replaceTodos(fx.target, stagedTarget)).toEqual({changed: true, status: "canonical"});
        expect(text(fx.target)).toBe(text(stagedTarget));
    });

    test("rejects malformed dates and versions without changing the item", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        const before = text(fx.target);
        expect(() => annotateTodoFixed(fx.target, {
            id: added.id,
            skill: "review",
            branch: "main",
            date: "2026-02-31",
        })).toThrow("UTC date");
        expect(() => completeTodo(fx.target, {
            id: added.id,
            version: "1.2",
            date: "2026-08-25",
        })).toThrow("X.Y.Z");
        expect(text(fx.target)).toBe(before);
    });

    test("keeps the original bytes when the atomic replacement cannot be published", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        const before = text(fx.target);
        chmodSync(fx.dir, 0o500);
        try {
            expect(() => annotateTodoFixed(fx.target, {
                id: added.id,
                skill: "review",
                branch: "main",
                date: "2026-08-24",
            })).toThrow();
            expect(text(fx.target)).toBe(before);
        } finally {
            chmodSync(fx.dir, 0o700);
        }
    });

    test("reports open, completed, and priority counts", () => {
        const fx = fixture();
        const first = addTodo(fx.target, input({priority: "P0"}));
        addTodo(fx.target, input({sourceKey: "review:plan-a:T2", title: "Second", priority: "P2"}));
        completeTodo(fx.target, {id: first.id, version: "1.2.3", date: "2026-08-25"});
        expect(todoStats(fx.target)).toEqual({
            open: 1,
            completed: 1,
            priorities: {P0: 0, P1: 0, P2: 1, P3: 0, P4: 0},
        });
    });
});
