/**
 * @fileoverview 验证 TODOS 规范产物的严格解析和生命周期转换
 */
import {afterEach, describe, expect, spyOn, test} from "bun:test";
import * as fs from "node:fs";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    addTodo,
    annotateTodoFixed,
    completeTodo,
    initializeTodos,
    inspectTodos,
    todoStats,
    type TodoInput,
} from "../lib/services/todos.ts";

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

/**
 * 写入并确认一份结构变异
 * @param target 待办文件路径
 * @param canonical 规范正文
 * @param mutation 变异正文
 * @returns 变异后的检查结果
 */
function inspectMutation(
    target: string,
    canonical: string,
    mutation: string,
) {
    expect(mutation).not.toBe(canonical);
    writeFileSync(target, mutation);
    return inspectTodos(target);
}

/**
 * 读取规范待办文档的快照
 * @param target 待办文档路径
 */
function snapshotOf(target: string) {
    const result = inspectTodos(target);
    if (result.status !== "canonical") {
        throw new Error(`Expected canonical TODOs: ${result.errors.join("; ")}`);
    }
    return result.snapshot;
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
        expect(added.id).toBe("todo-review-review-plan-a-t1");
        expect(text(fx.target)).toBe([
            "# TODOS",
            "",
            "## Review",
            "",
            `<!-- parax-todo-id: ${added.id} -->`,
            "### Handle stale sessions",
            "<!-- parax-todo-source: Review:review%3Aplan-a%3AT1 -->",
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

    test("reads only the existing backlog before publishing an update", () => {
        const {target} = fixture();
        const read = spyOn(fs, "readFileSync");
        try {
            const added = addTodo(target, input());
            expect(read.mock.calls.filter(([path]) => path === target)).toHaveLength(0);
            expect(addTodo(target, input({priority: "P0"}))).toEqual({...added, changed: true});
            expect(read.mock.calls.filter(([path]) => path === target)).toHaveLength(1);
        } finally {
            read.mockRestore();
        }
        expect(snapshotOf(target).open[0]?.priority).toBe("P0");
    });

    test("keeps an identical rerun byte-for-byte unchanged", () => {
        const fx = fixture();
        const first = addTodo(fx.target, input());
        const before = text(fx.target);
        const second = addTodo(fx.target, input());
        expect(second).toEqual({...first, changed: false});
        expect(text(fx.target)).toBe(before);
    });

    test("keeps two findings on the same formal Plan as separate items", () => {
        const fx = fixture();
        const plan = "tester--feature-checkout-plan-20261201-120000.md";
        const first = input({title: "First finding", sourceKey: `plan-review:${plan}:T1`});
        const second = input({title: "Second finding", sourceKey: `plan-review:${plan}:T2`});
        const a = addTodo(fx.target, first);
        const b = addTodo(fx.target, second);
        expect(a.id).toEndWith("-t1");
        expect(b.id).toEndWith("-t2");
        expect(addTodo(fx.target, first)).toEqual({...a, changed: false});
        expect(snapshotOf(fx.target).open.map((item) => item.title)).toEqual([first.title, second.title]);
    });

    test("sorts components and open items by their fixed deterministic keys", () => {
        const fx = fixture();
        const low = addTodo(fx.target, input({
            component: "Zulu",
            title: "Alpha title",
            priority: "P3",
            sourceKey: "zulu:alpha",
        }));
        const high = addTodo(fx.target, input({
            component: "Alpha",
            title: "First component",
            priority: "P2",
            sourceKey: "alpha:first",
        }));
        const first = addTodo(fx.target, input({
            component: "Zulu",
            title: "Zulu title",
            priority: "P0",
            sourceKey: "zulu:zulu",
        }));
        const {open} = snapshotOf(fx.target);
        expect(open.map((item) => item.component)).toEqual(["Alpha", "Zulu", "Zulu"]);
        expect(open.map((item) => item.id)).toEqual([high.id, first.id, low.id]);
    });

    test("preserves an existing file mode across point updates", () => {
        const fx = fixture();
        addTodo(fx.target, input());
        expect(statSync(fx.target).mode & 0o777).toBe(0o600);
        chmodSync(fx.target, 0o640);
        addTodo(fx.target, input({context: "Updated mode-preservation evidence."}));
        expect(statSync(fx.target).mode & 0o777).toBe(0o640);
    });

    test("rejects an open ID collision across components without changing the backlog", () => {
        const {target} = fixture();
        addTodo(target, input({component: "Plan Review"}));
        const before = text(target);
        expect(() => addTodo(target, input({component: "Plan-Review", title: "Another item"})))
            .toThrow("component 'Plan Review'");
        expect(text(target)).toBe(before);
    });

    test.each([
        ["api/users", "api-users"],
        ["a".repeat(40) + "x" + "b".repeat(40), "a".repeat(40) + "y" + "b".repeat(40)],
    ])("rejects a different source that shares the ID of %s", (sourceKey, other) => {
        const {target} = fixture();
        const {id} = addTodo(target, input({sourceKey}));
        annotateTodoFixed(target, {id, skill: "review", branch: "main", date: "2026-08-24"});
        const before = text(target);
        expect(() => addTodo(target, input({sourceKey: other, title: "Another finding"}))).toThrow("different source");
        expect(text(target)).toBe(before);
        expect(addTodo(target, input({sourceKey, title: "Updated finding"}))).toEqual({id, changed: true, state: "open"});
        expect(snapshotOf(target).open[0]?.fixed).toBe("review on main (2026-08-24), pending ship");
    });

    test("keeps an open item with no recorded source intact", () => {
        const {target} = fixture();
        addTodo(target, input());
        const before = text(target).replace(/^<!-- parax-todo-source: .* -->\n/m, "");
        writeFileSync(target, before);
        expect(() => addTodo(target, input({title: "Another finding"}))).toThrow("no recorded source key");
        expect(text(target)).toBe(before);
    });

    test("does not claim a completed item for a different source with identical content", () => {
        const {target} = fixture();
        const source = input({sourceKey: "api/users"});
        const {id} = addTodo(target, source);
        completeTodo(target, {id, version: "1.2.3", date: "2026-08-25"});
        const before = text(target);
        expect(() => addTodo(target, input({sourceKey: "api-users"}))).toThrow("different source");
        expect(() => addTodo(target, {...source, component: "review"})).toThrow("different source");
        expect(addTodo(target, source)).toEqual({id, changed: false, state: "completed"});
        expect(text(target)).toBe(before);
    });

    test("updates the same source item and reorders it without dropping user prose", () => {
        const fx = fixture();
        const first = addTodo(fx.target, input({priority: "P3"}));
        addTodo(fx.target, input({
            component: "Review",
            title: "Keep a low-priority note",
            priority: "P2",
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
        const added = addTodo(fx.target, input({component: "设计", title: "验证中文布局", sourceKey: "设计:布局:1"}));
        expect(added.id).toBe("todo-urlqurkx-urlqurkx-uikjui80-1");
        const body = text(fx.target);
        expect(body).toContain("## Fake\n### Fake item");
        expect(body).toContain("## 设计");
        expect(body).toContain("### 验证中文布局");
    });

    test("rejects unclosed fences and noncanonical heading structure", () => {
        const fx = fixture();
        addTodo(fx.target, input());
        const canonical = text(fx.target);
        const mutations = [
            {
                name: "unclosed fence",
                body: `${canonical}\`\`\`markdown\nexample\n`,
                status: "invalid",
                error: "unclosed Markdown fence",
            },
            {
                name: "short fence closer",
                body: canonical.replace(
                    "# TODOS\n",
                    "# TODOS\n\n\`\`\`\`markdown\n## Hidden\n\`\`\`\n",
                ),
                status: "invalid",
                error: "unclosed Markdown fence",
            },
            {
                name: "extra H1",
                body: `${canonical}# Other\n`,
                status: "invalid",
                error: "exactly one level-one heading",
            },

            {
                name: "duplicate component",
                body: canonical.replace("## Review\n", "## Review\n\n## Review\n"),
                status: "invalid",
                error: "duplicate component heading 'Review'",
            },
            {
                name: "noncanonical component heading",
                body: canonical.replace("## Review\n", "## Review \n"),
                status: "invalid",
                error: "component heading must contain one canonical name",
            },
        ] as const;

        for (const mutation of mutations) {
            const inspection = inspectMutation(fx.target, canonical, mutation.body);
            expect(inspection.status, mutation.name).toBe(mutation.status);
            expect(inspection.errors.join("; "), mutation.name).toContain(mutation.error);
        }
    });

    test("reports an empty required field once without also reporting it missing", () => {
        const {target} = fixture();
        const {id} = addTodo(target, input());
        writeFileSync(target, text(target).replace(/^\*\*What:\*\* .*$/m, "**What:** "));
        const {errors} = inspectTodos(target);
        expect(errors).toContain(`TODO '${id}' has empty 'What'`);
        expect(errors).not.toContain(`TODO '${id}' is missing 'What'`);
    });

    test("rejects misplaced, empty, and unknown item nodes", () => {
        const fx = fixture();
        addTodo(fx.target, input({
            dependsOn: "A stable plan.",
            blockedBy: "A verified fixture.",
        }));
        const canonical = text(fx.target);
        const requiredPair = [
            "**Why:** A stale session can attach evidence to the wrong review run.",
            "",
            "**Context:** The review runtime reads session.json before restoring a saved run.",
        ].join("\n");
        const swappedRequiredPair = [
            "**Context:** The review runtime reads session.json before restoring a saved run.",
            "",
            "**Why:** A stale session can attach evidence to the wrong review run.",
        ].join("\n");
        const mutations = [
            {
                name: "required field order",
                body: canonical.replace(requiredPair, swappedRequiredPair),
                error: "fields are out of order",
            },
            {
                name: "optional field order",
                body: canonical.replace(
                    "**Depends on:** A stable plan.\n**Blocked by:** A verified fixture.",
                    "**Blocked by:** A verified fixture.\n**Depends on:** A stable plan.",
                ),
                error: "fields are out of order",
            },
            {
                name: "empty optional field",
                body: canonical.replace("**Depends on:** A stable plan.", "**Depends on:**"),
                error: "has empty 'Depends on'",
            },
            {
                name: "unknown field",
                body: canonical.replace(
                    "**Priority:** P1",
                    "**Priority:** P1\n**Owner:** release-team",
                ),
                error: "unknown field 'Owner'",
            },
            {
                name: "marker boundary",
                body: canonical.replace("-->\n### Handle", "-->\n\n### Handle"),
                error: "immediately followed",
            },
            {
                name: "empty title",
                body: canonical.replace("### Handle stale sessions", "### "),
                error: "non-empty canonical title",
            },
        ];

        for (const mutation of mutations) {
            const inspection = inspectMutation(fx.target, canonical, mutation.body);
            expect(inspection.status, mutation.name).toBe("invalid");
            expect(inspection.errors.join("; "), mutation.name).toContain(mutation.error);
        }
    });

    test("rejects duplicate item identities and managed fields", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        const canonical = text(fx.target);
        const itemStart = canonical.indexOf(`<!-- parax-todo-id: ${added.id} -->`);
        const itemEnd = canonical.indexOf("\n## Completed");
        const itemBlock = canonical.slice(itemStart, itemEnd);
        const mutations = [
            {
                body: canonical.replace(
                    "\n## Completed",
                    `\n${itemBlock}\n\n## Completed`,
                ),
                error: `duplicate TODO id '${added.id}'`,
            },
            {
                body: canonical.replace(
                    "**Priority:** P1",
                    "**Priority:** P1\n**Priority:** P1",
                ),
                error: "repeats the 'Priority' field",
            },
        ];

        for (const mutation of mutations) {
            const inspection = inspectMutation(fx.target, canonical, mutation.body);
            expect(inspection.status).toBe("invalid");
            expect(inspection.errors.join("; ")).toContain(mutation.error);
        }
    });

    test("accepts line-ending, blank-line, NUL, and size variations", () => {
        const fx = fixture();
        addTodo(fx.target, input());
        const canonical = text(fx.target);
        const mutations = [
            {
                name: "CRLF",
                body: canonical.replaceAll("\n", "\r\n"),
            },
            {
                name: "no blank line after the title",
                body: canonical.replace("# TODOS\n\n", "# TODOS\n"),
            },
            {
                name: "missing final newline",
                body: canonical.slice(0, -1),
            },
            {
                name: "extra final blank line",
                body: `${canonical}\n`,
            },
            {
                name: "NUL byte",
                body: canonical.replace(
                    "Reject stale session state before review resumes.",
                    "Reject stale session state before review resumes.\0",
                ),
            },
            {
                name: "large file",
                body: canonical.replace(
                    "Reject stale session state before review resumes.",
                    "x".repeat(2 * 1024 * 1024),
                ),
            },
        ];

        for (const mutation of mutations) {
            const inspection = inspectMutation(fx.target, canonical, mutation.body);
            expect(inspection.status, mutation.name).toBe("canonical");
        }
    });

    test("keeps identical retries byte-for-byte unchanged across line-ending, blank-line, and spacing variations", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        const fixed = {id: added.id, skill: "review", branch: "main", date: "2026-08-24"};
        annotateTodoFixed(fx.target, fixed);
        const canonical = text(fx.target);
        for (const body of [
            canonical.replaceAll("\n", "\r\n"),
            canonical.replace("<!-- parax-todo-source:", "\n<!-- parax-todo-source:"),
            canonical.replace("# TODOS\n\n", "# TODOS\n"),
            canonical.slice(0, -1),
            `${canonical}\n`,
            canonical.replace("**Priority:** P1", "**Priority:**  P1  ").replace("pending ship", "pending ship  "),
        ]) {
            writeFileSync(fx.target, body);
            expect(addTodo(fx.target, input())).toMatchObject({changed: false, state: "open"});
            expect(annotateTodoFixed(fx.target, fixed)).toMatchObject({changed: false, state: "open"});
            expect(text(fx.target)).toBe(body);
        }
    });

    test("rejects a BOM before the root heading and preserves the original bytes", () => {
        const {target} = fixture();
        const original = "\uFEFF# TODOS\n\n## Completed\n";
        writeFileSync(target, original);
        expect(inspectTodos(target)).toMatchObject({status: "invalid", content: original});
        expect(() => addTodo(target, input())).toThrow("must start with exactly one '# TODOS' heading");
        expect(readFileSync(target)).toEqual(Buffer.from(original));
    });

    test("rejects invalid UTF-8, symlinks, and directories", () => {
        const invalidUtf8 = fixture();
        writeFileSync(invalidUtf8.target, Buffer.from([0xc3, 0x28]));
        expect(() => initializeTodos(invalidUtf8.target)).toThrow(`TODOS.md is invalid: TODOS.md is not valid UTF-8: ${invalidUtf8.target}`);
        expect(inspectTodos(invalidUtf8.target)).toMatchObject({
            status: "invalid",
            errors: [expect.stringContaining("valid UTF-8")],
        });

        const linked = fixture();
        const real = join(linked.dir, "real.md");
        writeFileSync(real, "# TODOS\n\n## Completed\n");
        symlinkSync(real, linked.target);
        expect(() => initializeTodos(linked.target)).toThrow(`TODOS.md is invalid: TODOS.md must be a regular file: ${linked.target}`);
        expect(inspectTodos(linked.target)).toMatchObject({
            status: "invalid",
            errors: [expect.stringContaining("regular file")],
        });

        const directory = fixture();
        mkdirSync(directory.target);
        expect(() => initializeTodos(directory.target)).toThrow(`TODOS.md is invalid: TODOS.md must be a regular file: ${directory.target}`);
        expect(inspectTodos(directory.target)).toMatchObject({
            status: "invalid",
            errors: [expect.stringContaining("regular file")],
        });
    });

    test("returns a closed strictly parsed snapshot", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input({dependsOn: "A plan."}));
        const snapshot = snapshotOf(fx.target);
        expect(snapshot.content).toBe(text(fx.target));
        expect(snapshot.open).toEqual([{
            id: added.id,
            component: "Review",
            title: "Handle stale sessions",
            what: "Reject stale session state before review resumes.",
            why: "A stale session can attach evidence to the wrong review run.",
            context: "The review runtime reads session.json before restoring a saved run.",
            effort: "S",
            priority: "P1",
            depends_on: "A plan.",
            blocked_by: null,
            fixed: null,
            completed: null,
        }]);
        expect(snapshot.completed).toEqual([]);
    });

    test("completing the last item keeps the component heading and its notes", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        writeFileSync(fx.target, text(fx.target).replace("## Review\n", "## Review\n\nNotes about the review component.\n"));
        expect(inspectTodos(fx.target).status).toBe("canonical");
        annotateTodoFixed(fx.target, {id: added.id, skill: "review", branch: "main", date: "2026-08-24"});
        expect(completeTodo(fx.target, {id: added.id, version: "1.2.3", date: "2026-08-25"}))
            .toMatchObject({changed: true, state: "completed"});
        const completed = text(fx.target);
        expect(completed).toContain("## Review\n\nNotes about the review component.\n");
        expect(snapshotOf(fx.target).completed.map(item => item.id)).toEqual([added.id]);
    });

    test("annotates a fix without moving the item and keeps the annotation through updates", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input({
            dependsOn: "A stable plan.",
            blockedBy: "A verified fixture.",
        }));
        expect(annotateTodoFixed(fx.target, {
            id: added.id,
            skill: "design-review",
            branch: "feature/design",
            date: "2026-08-24",
        })).toMatchObject({changed: true, state: "open"});
        const fixedBody = text(fx.target);
        expect(fixedBody).toContain(
            [
                "**Priority:** P1",
                "**Depends on:** A stable plan.",
                "**Blocked by:** A verified fixture.",
                "**Fixed:** design-review on feature/design (2026-08-24), pending ship",
            ].join("\n"),
        );
        expect(snapshotOf(fx.target).open.map(item => item.id)).toEqual([added.id]);
        expect(addTodo(fx.target, input({
            dependsOn: "A stable plan.",
            blockedBy: "A verified fixture.",
        }))).toMatchObject({changed: false, state: "open"});
        expect(addTodo(fx.target, input({
            what: "Reject stale and expired session state before review resumes.",
            dependsOn: "A stable plan.",
            blockedBy: "A verified fixture.",
        }))).toMatchObject({changed: true, state: "open"});
        expect(text(fx.target)).toContain("**What:** Reject stale and expired session state before review resumes.");
        expect(text(fx.target)).toContain("**Fixed:** design-review on feature/design (2026-08-24), pending ship");

        expect(completeTodo(fx.target, {
            id: added.id,
            version: "1.2.3",
            date: "2026-08-25",
        })).toMatchObject({changed: true, state: "completed"});
        const completed = text(fx.target);
        expect(snapshotOf(fx.target).completed.map(item => item.id)).toEqual([added.id]);
        expect(completed).not.toContain("pending ship");
        expect(completed).toContain(
            [
                "**Priority:** P1",
                "**Depends on:** A stable plan.",
                "**Blocked by:** A verified fixture.",
                "**Completed:** v1.2.3 (2026-08-25)",
            ].join("\n"),
        );
        expect(completeTodo(fx.target, {
            id: added.id,
            version: "1.2.3",
            date: "2026-08-25",
        }).changed).toBe(false);
        expect(() => completeTodo(fx.target, {
            id: added.id,
            version: "1.2.4",
            date: "2026-08-25",
        })).toThrow("conflicts with version or date");
        expect(() => addTodo(fx.target, input({title: "Conflicting completed title"})))
            .toThrow("conflicts with the repeated source input");
    });

    test("completion keeps fenced field examples and removes only the real Fixed field", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        const fence = ["", "```markdown", "**Fixed:** example only", "**Completed:** example only", "```", ""].join("\n");
        const body = text(fx.target);
        const context = body.split("\n").find((line) => line.startsWith("**Context:**"))!;
        writeFileSync(fx.target, body.replace(`${context}\n`, `${context}\n${fence}`));
        expect(inspectTodos(fx.target).status).toBe("canonical");
        annotateTodoFixed(fx.target, {id: added.id, skill: "review", branch: "main", date: "2026-08-24"});
        completeTodo(fx.target, {id: added.id, version: "1.2.3", date: "2026-08-25"});
        const completed = text(fx.target);
        expect(completed).toContain("```markdown\n**Fixed:** example only\n**Completed:** example only\n```");
        expect(completed).not.toContain("pending ship");
        expect(completed.match(/^\*\*Completed:\*\* v1\.2\.3 \(2026-08-25\)$/gm)).toHaveLength(1);
        expect(inspectTodos(fx.target).status).toBe("canonical");
    });

    test("completes an open item that has no Fixed annotation", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        expect(completeTodo(fx.target, {
            id: added.id,
            version: "1.2.3",
            date: "2026-08-25",
        })).toMatchObject({changed: true, state: "completed"});
        const completed = text(fx.target);
        expect(snapshotOf(fx.target).completed.map(item => item.id)).toEqual([added.id]);
        expect(completed).toContain("**Priority:** P1\n**Completed:** v1.2.3 (2026-08-25)");
    });

    test("accepts long versions, long branch names, and NUL characters in values", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input({context: "Seen in a log line with a NUL\0byte."}));
        expect(annotateTodoFixed(fx.target, {
            id: added.id,
            skill: "review",
            branch: `feature/${"b".repeat(300)}`,
            date: "2026-08-24",
        })).toMatchObject({changed: true, state: "open"});
        expect(snapshotOf(fx.target).open[0]!.fixed).toBe(`review on feature/${"b".repeat(300)} (2026-08-24), pending ship`);
        expect(completeTodo(fx.target, {
            id: added.id,
            version: `1.2.${"3".repeat(200)}`,
            date: "2026-08-25",
        })).toMatchObject({changed: true, state: "completed"});
        expect(snapshotOf(fx.target).completed[0]).toMatchObject({
            completed: `v1.2.${"3".repeat(200)} (2026-08-25)`, context: "Seen in a log line with a NUL\0byte.",
        });
    });

    test("sorts completed items by Completed value, title, and ID", () => {
        const fx = fixture();
        const later = addTodo(fx.target, input({
            title: "Alpha release",
            sourceKey: "review:completed:alpha",
        }));
        const earlier = addTodo(fx.target, input({
            title: "Zulu release",
            sourceKey: "review:completed:zulu",
        }));
        for (const id of [later.id, earlier.id]) {
            annotateTodoFixed(fx.target, {
                id,
                skill: "review",
                branch: "main",
                date: "2026-08-24",
            });
        }
        completeTodo(fx.target, {id: later.id, version: "2.0.0", date: "2026-08-25"});
        completeTodo(fx.target, {id: earlier.id, version: "1.0.0", date: "2026-08-26"});
        const {completed} = snapshotOf(fx.target);
        expect(completed.map((item) => item.id)).toEqual([earlier.id, later.id]);
    });

    test("rejects malformed lifecycle fields in stored content", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input({
            dependsOn: "A stable plan.",
            blockedBy: "A verified fixture.",
        }));
        annotateTodoFixed(fx.target, {
            id: added.id,
            skill: "review",
            branch: "feature/recovery",
            date: "2026-08-24",
        });
        const fixed = text(fx.target);
        const fixedMutations = [
            fixed.replace(
                "**Fixed:** review on feature/recovery (2026-08-24), pending ship",
                "**Fixed:** Review on feature/recovery (2026-08-24), pending ship",
            ),
            fixed.replace("(2026-08-24), pending ship", "(2026-02-31), pending ship"),
        ];
        for (const mutation of fixedMutations) {
            const inspection = inspectMutation(fx.target, fixed, mutation);
            expect(inspection.status).toBe("invalid");
            expect(inspection.errors.join("; ")).toContain("invalid 'Fixed' value");
        }

        writeFileSync(fx.target, fixed);
        completeTodo(fx.target, {id: added.id, version: "1.2.3", date: "2026-08-25"});
        const completed = text(fx.target);
        const completedMutations = [
            {
                body: completed.replace("v1.2.3", "v01.2.3"),
                error: "invalid 'Completed' value",
            },
            {
                body: completed.replace("2026-08-25", "2026-02-31"),
                error: "invalid 'Completed' value",
            },
            {
                body: completed.replace(
                    "**Completed:**",
                    "**Fixed:** review on feature/recovery (2026-08-24), pending ship\n**Completed:**",
                ),
                error: "cannot contain 'Fixed'",
            },
        ];
        for (const mutation of completedMutations) {
            const inspection = inspectMutation(fx.target, completed, mutation.body);
            expect(inspection.status).toBe("invalid");
            expect(inspection.errors.join("; ")).toContain(mutation.error);
        }
    });

    test("does not reopen or duplicate a completed source", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        annotateTodoFixed(fx.target, {
            id: added.id,
            skill: "review",
            branch: "main",
            date: "2026-08-24",
        });
        completeTodo(fx.target, {id: added.id, version: "1.2.3", date: "2026-08-25"});
        const before = text(fx.target);
        expect(addTodo(fx.target, input())).toMatchObject({changed: false, state: "completed"});
        expect(text(fx.target)).toBe(before);
    });

    test("initializes only a missing backlog and keeps canonical retries unchanged", () => {
        const fx = fixture();
        expect(inspectTodos(fx.target).status).toBe("missing");
        expect(initializeTodos(fx.target)).toEqual({changed: true, status: "canonical"});
        expect(text(fx.target)).toBe("# TODOS\n\n## Completed\n");
        expect(statSync(fx.target).mode & 0o777).toBe(0o600);

        expect(initializeTodos(fx.target)).toEqual({changed: false, status: "canonical"});
        expect(text(fx.target)).toBe("# TODOS\n\n## Completed\n");
        addTodo(fx.target, input());
        const before = text(fx.target);
        chmodSync(fx.target, 0o640);
        expect(initializeTodos(fx.target)).toEqual({changed: false, status: "canonical"});
        expect(text(fx.target)).toBe(before);
        expect(statSync(fx.target).mode & 0o777).toBe(0o640);
    });

    test("rejects empty and legacy candidates without changing their bytes", () => {
        for (const original of ["", "# TODO\n\n- [ ] P1: legacy item\n"]) {
            const fx = fixture();
            writeFileSync(fx.target, original);
            expect(inspectTodos(fx.target).status).toBe("invalid");
            expect(() => initializeTodos(fx.target)).toThrow("invalid");
            expect(() => addTodo(fx.target, input())).toThrow("invalid");
            expect(text(fx.target)).toBe(original);
        }
    });

    test("rejects invalid semantic fields before creating a formal file", () => {
        const fx = fixture();
        expect(() => addTodo(fx.target, input({priority: "P9" as TodoInput["priority"]})))
            .toThrow("priority");
        expect(() => addTodo(fx.target, input({effort: "XXL" as TodoInput["effort"]})))
            .toThrow("effort");
        expect(existsSync(fx.target)).toBe(false);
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

    test("keeps the original bytes when renaming the replacement fails", () => {
        const fx = fixture();
        const added = addTodo(fx.target, input());
        const before = text(fx.target);
        const rename = spyOn(fs, "renameSync").mockImplementationOnce(() => {
            throw new Error("rename failed");
        });
        try {
            expect(() => annotateTodoFixed(fx.target, {
                id: added.id,
                skill: "review",
                branch: "main",
                date: "2026-08-24",
            })).toThrow("rename failed");
            expect(rename).toHaveBeenCalledWith(expect.any(String), fx.target);
            expect(text(fx.target)).toBe(before);
        } finally {
            rename.mockRestore();
        }
    });

    test("reports open, completed, and priority counts", () => {
        const fx = fixture();
        const first = addTodo(fx.target, input({priority: "P0"}));
        const second = addTodo(fx.target, input({sourceKey: "review:plan-a:T2", title: "Second", priority: "P2"}));
        annotateTodoFixed(fx.target, {
            id: first.id,
            skill: "review",
            branch: "main",
            date: "2026-08-24",
        });
        completeTodo(fx.target, {id: first.id, version: "1.2.3", date: "2026-08-25"});
        const {open, completed} = snapshotOf(fx.target);
        expect(open.map(item => item.id)).toEqual([second.id]);
        expect(completed.map(item => item.id)).toEqual([first.id]);
        expect(todoStats(fx.target)).toEqual({
            open: 1,
            completed: 1,
            priorities: {P0: 0, P1: 0, P2: 1, P3: 0, P4: 0},
        });
    });
});
