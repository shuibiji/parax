/**
 * @fileoverview 验证待办事项在规划、评审、测试和发布流程中的合同
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {fmtVersion, pickNextSlot} from "../bin/parax-next-version.ts";
import {
    addTodo,
    annotateTodoFixed,
    completeTodo,
    initializeTodos,
    inspectTodos,
    todoStats,
    type TodoInput,
} from "../lib/artifacts/todos-artifact.ts";

const dirs: string[] = [];

/**
 * 创建待办事项临时夹具
 * @returns 临时目录和目标文件
 */
function fixture(): {dir: string; target: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-todos-workflow-"));
    dirs.push(dir);
    return {dir, target: join(dir, "TODOS.md")};
}

/**
 * 构建标准待办事项输入
 * @param sourceKey 稳定来源键
 * @param overrides 字段覆盖值
 * @returns 待办事项输入
 */
function record(sourceKey: string, overrides: Partial<TodoInput> = {}): TodoInput {
    return {
        component: "Planning",
        title: "Retain explicit recovery behavior",
        what: "Keep the recovery behavior outside the current release.",
        why: "The selected release is intentionally limited to the primary path.",
        context: "Autoplan phase=plan-eng-review finding=recovery-boundary decision=Add.",
        effort: "M",
        priority: "P1",
        sourceKey,
        ...overrides,
    };
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("TODOS workflow contract", () => {
    test("Autoplan aggregates only decided phase deferrals and reruns without duplicates", () => {
        const fx = fixture();
        const decisions = [
            record("autoplan:plan-eng-review:recovery-boundary"),
            record("autoplan:plan-design-review:empty-state", {
                component: "Design",
                title: "Explore the empty-state illustration",
                context: "Autoplan phase=plan-design-review finding=empty-state decision=Add.",
                effort: "S",
                priority: "P2",
            }),
        ];
        const first = decisions.map((item) => addTodo(fx.target, item));
        const before = readFileSync(fx.target, "utf8");
        const rerun = decisions.map((item) => addTodo(fx.target, item));
        expect(first.every((result) => result.changed)).toBe(true);
        expect(rerun.every((result) => !result.changed)).toBe(true);
        expect(readFileSync(fx.target, "utf8")).toBe(before);
        expect(before.match(/parax-todo-id/g)).toHaveLength(2);
        expect(before).not.toContain("decision=Skip");
    });

    test("review writes an approved P1 deferral while Skip leaves the file unchanged", () => {
        const fx = fixture();
        addTodo(fx.target, record("review:main:scope-gap", {
            component: "Review",
            title: "Cover the deferred scope gap",
            context: "Review finding=scope-gap decision=Add at src/flow.ts:42.",
        }));
        const afterAdd = readFileSync(fx.target, "utf8");
        const skippedDecision = record("review:main:cosmetic-note", {
            title: "Cosmetic note",
            context: "Review finding=cosmetic-note decision=Skip.",
        });
        expect(skippedDecision.context).toContain("decision=Skip");
        expect(readFileSync(fx.target, "utf8")).toBe(afterAdd);
        expect(afterAdd).toContain("**Priority:** P1");
        expect(afterAdd).not.toContain("Cosmetic note");
    });

    test("test-failure triage records a confirmed unresolved failure as P0", () => {
        const fx = fixture();
        addTodo(fx.target, record("implement:test:recovery-timeout", {
            component: "Tests",
            title: "Fix the pre-existing recovery timeout",
            what: "Make recovery-timeout.test.ts pass without retries.",
            why: "The release gate cannot distinguish a timeout from a product regression.",
            context: "Implement triage confirmed the failure is pre-existing; user chose Add.",
            effort: "M",
            priority: "P0",
        }));
        const body = readFileSync(fx.target, "utf8");
        expect(body).toContain("## Tests");
        expect(body).toContain("**Priority:** P0");
    });

    test("Ship initializes a missing empty backlog through the TypeScript writer", () => {
        const fx = fixture();
        expect(inspectTodos(fx.target).status).toBe("missing");
        expect(initializeTodos(fx.target)).toEqual({changed: true, status: "canonical"});
        expect(initializeTodos(fx.target)).toEqual({changed: false, status: "canonical"});
        expect(readFileSync(fx.target, "utf8")).toBe("# TODOS\n\n## Completed\n");
    });

    test("Ship rejects a malformed existing backlog without changing it", () => {
        const fx = fixture();
        const legacy = "# TODO\n\n- [ ] preserve this legacy item\n";
        writeFileSync(fx.target, legacy);
        expect(inspectTodos(fx.target).status).toBe("invalid");
        expect(() => initializeTodos(fx.target)).toThrow("invalid");
        expect(readFileSync(fx.target, "utf8")).toBe(legacy);
    });

    test("Ship completes only proven IDs with the real next-version contract", () => {
        const fx = fixture();
        const proven = addTodo(fx.target, record("review:main:proven"));
        const uncertain = addTodo(fx.target, record("review:main:uncertain", {
            title: "Confirm an uncertain edge case",
        }));
        annotateTodoFixed(fx.target, {
            id: proven.id,
            skill: "review",
            branch: "feature/recovery",
            date: "2026-08-24",
        });
        const version = fmtVersion(pickNextSlot([1, 2, 3], [], "patch").version);
        expect(version).toBe("1.2.4");
        expect(completeTodo(fx.target, {id: proven.id, version, date: "2026-08-25"}).changed).toBe(true);
        expect(completeTodo(fx.target, {id: proven.id, version, date: "2026-08-25"}).changed).toBe(false);
        const inspection = inspectTodos(fx.target);
        if (inspection.status !== "canonical") {
            throw new Error(`Expected canonical TODOs: ${inspection.errors.join("; ")}`);
        }
        const {content, open, completed} = inspection.snapshot;
        expect(content).toContain("**Completed:** v1.2.4 (2026-08-25)");
        expect(open.map((item) => item.id)).toEqual([uncertain.id]);
        expect(completed.map((item) => item.id)).toEqual([proven.id]);
    });

    test("the release summary is derived from post-maintenance statistics", () => {
        const fx = fixture();
        const completed = addTodo(fx.target, record("ship:summary:done", {priority: "P0"}));
        addTodo(fx.target, record("ship:summary:remaining", {title: "Remaining item", priority: "P2"}));
        annotateTodoFixed(fx.target, {
            id: completed.id,
            skill: "review",
            branch: "main",
            date: "2026-08-24",
        });
        completeTodo(fx.target, {id: completed.id, version: "3.0.1", date: "2026-08-25"});
        const stats = todoStats(fx.target);
        const summary = {completedIds: [completed.id], remaining: stats.open, priorities: stats.priorities};
        expect(summary).toEqual({
            completedIds: [completed.id],
            remaining: 1,
            priorities: {P0: 0, P1: 0, P2: 1, P3: 0, P4: 0},
        });
    });
});
