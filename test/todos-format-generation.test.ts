/**
 * @fileoverview 验证 TODOS 格式文档的生成结果和安装路径
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {TODO_OPTIONAL_FIELDS, TODO_REQUIRED_FIELDS} from "../lib/todos-artifact.ts";
import {genTodosFormat} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");
const FORMAT = join(ROOT, "docs", "TODOS-format.md");

describe("TODOS format generation", () => {
    test("the committed reference is generated from the shared policy source", () => {
        expect(existsSync(FORMAT)).toBe(true);
        expect(readFileSync(FORMAT, "utf8")).toBe(genTodosFormat());
    });

    test("the reference carries every parser field and balanced Markdown fences", () => {
        const text = genTodosFormat();
        for (const field of [...TODO_REQUIRED_FIELDS, ...TODO_OPTIONAL_FIELDS]) {
            expect(text).toContain(`**${field}:**`);
        }
        const fences = text.match(/^```/gm)?.length ?? 0;
        expect(fences).toBeGreaterThan(0);
        expect(fences % 2).toBe(0);
        expect(text.match(/^```(?:markdown|json)$/gm)?.length ?? 0).toBe(4);
        expect(text).toContain("parax-todo-id");
        expect(text).toContain("**Completed:** vX.Y.Z (YYYY-MM-DD)");
        expect(text).toContain("**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship");
        expect(text).toContain("formal backlog at `<repository-root>/TODOS.md`");
        expect(text).toContain("valid UTF-8, LF line endings, no NUL, and exactly one final newline");
        expect(text).toContain("no target override, whole-file replacement");
        expect(text).not.toContain("Local scope");
        expect(text).not.toContain("shared scope");
    });

    test("npm and both host runtimes expose docs through their declared roots", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {files?: string[]};
        expect(pkg.files?.some((entry) => entry.replace(/\/$/, "") === "docs")).toBe(true);
        for (const hostName of ["claude", "codex"] as const) {
            expect(getHostConfig(hostName).runtimeRoot.globalSymlinks).toContain("docs");
        }
    });
});
