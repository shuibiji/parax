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
        for (const input of ["`add` input:", "`annotate-fixed` input:", "`complete` input:", "`reorganize` input lists"]) {
            expect(text).toContain(input);
        }
        for (const command of ["check", "init", "add <input-json-path>", "annotate-fixed <input-json-path>", "complete <input-json-path>", "reorganize <input-json-path>", "stats"]) {
            expect(text).toContain(`- \`${command}\`:`);
        }
        expect(text).toContain("parax-todo-id");
        expect(text).toContain("**Completed:** vX.Y.Z (YYYY-MM-DD)");
        expect(text).toContain("**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship");
        expect(text).toContain("formal backlog at `<repository-root>/TODOS.md`");
        expect(text).toContain("valid UTF-8, LF line endings, no NUL, and exactly one final newline");
        expect(text).toContain("`reorganize` is the only whole-file rewrite and takes semantic JSON.");
        expect(text).toContain("`reorganize` input lists every open and completed item after reorganization");
        expect(text).toContain("- `reorganize <input-json-path>`: for a malformed existing file only.");
        expect(text).toContain("An existing malformed candidate returns exit `2` with `{status,target,content}`, where `content` is the unparsed original text");
        expect(text).toContain("indentation and line endings do not matter");
        expect(text).toContain("It then strictly reads the published bytes back before reporting success.");
        expect(text.replace(/\s+/g, " ")).toContain("If any TODO mutation exits nonzero, retain its input and original diagnostic and run `bun ${PARAX_ROOT}/bin/parax-todos.ts check`.");
        expect(text).toContain("Do not infer zero writes from an error");
        expect(text).toContain("- **P0** — Blocking: must be done before the next release.\n"
            + "- **P1** — Critical: should be done this cycle.\n"
            + "- **P2** — Important: do it once P0 and P1 are clear.\n"
            + "- **P3** — Nice to have: revisit after usage data.\n"
            + "- **P4** — Someday: a good idea with no urgency.");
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
