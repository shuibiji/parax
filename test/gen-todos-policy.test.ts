/**
 * @fileoverview 验证项目待办规则的读取和五种模式
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genTodosFormat, genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

describe("genTodosPolicy", () => {
    test("reads only through the parsed check result", () => {
        const output = genTodosPolicy("read");
        expect(output).toContain("bun \"${PARAX_ROOT}/bin/parax-todos.ts\" check");
        expect(output).toContain("Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly.");
        expect(output).toContain("Exit `3` with `status: \"missing\"` is the fixed optional no-data state.");
        expect(output).toContain("Any other exit, malformed JSON, or an existing malformed file stops this TODO flow (only Ship offers to reorganize a malformed existing file)");
        expect(output).toContain("Do not write, annotate, or complete any item in this mode.");
    });

    test("adds approved items one at a time", () => {
        const output = genTodosPolicy("add");
        expect(output).toContain("Handle proposed backlog work one item at a time.");
        expect(output).toContain("Skip writes nothing. Never batch several independent items behind one approval.");
        expect(output).toContain("bun \"${PARAX_ROOT}/bin/parax-todos.ts\" add \"$TODO_INPUT\"");
        expect(output).toContain("An identical open retry is a no-op. A completed identity is immutable: an exact retry is a no-op and changed content stops.");
        expect(output).toContain("This path never completes an item.");
    });

    test("review annotates a proven fix without moving the item", () => {
        const output = genTodosPolicy("review");
        expect(output).toContain(genTodosPolicy("add"));
        expect(output).toContain("bun \"${PARAX_ROOT}/bin/parax-todos.ts\" annotate-fixed \"$TODO_INPUT\"");
        expect(output).toContain("This upserts the pending-ship annotation without moving the item. Only Ship moves an item to `## Completed`.");
    });

    test("failure mode records a P0 test item after an explicit Add", () => {
        const output = genTodosPolicy("failure");
        expect(output).toContain("\"component\": \"Tests\"");
        expect(output).toContain("\"priority\": \"P0\"");
        expect(output).toContain("After a successful add, treat the pre-existing failure as non-blocking and continue.");
        expect(output).toContain("\"context\": \"<actual error output, the branch where it was found, the command, and the failing case>\"");
    });

    test("ship creates on request, completes proven items and reports stats", () => {
        const output = genTodosPolicy("ship").replace(/\s+/g, " ");
        expect(output).toContain("If `check` returns the fixed missing state, ask Create or Skip.");
        expect(output).toContain("run `bun \"${PARAX_ROOT}/bin/parax-todos.ts\" init`; TypeScript creates the exact empty formal structure; then run `check` again and continue with its canonical result.");
        expect(output).toContain("Skip ends this TODO step without writes or stats.");
        expect(output).toContain("compare each returned `open` record with the real shipped diff, the shipped commits, and the exact release scope. Complete only an item whose whole `what` the diff and commits clearly prove done; uncertain items stay open. For each proven item, use the Write tool");
        expect(output).not.toContain("annotate-fixed");
        expect(output).toContain("Finish with `bun \"${PARAX_ROOT}/bin/parax-todos.ts\" stats`");
    });

    test("ship asks to reorganize a malformed file and Keep leaves it untouched", () => {
        const output = genTodosPolicy("ship").replace(/\s+/g, " ");
        expect(output).toContain("If `check` exits `2` with `{status, target, content}` for a malformed existing file, show the validation error and ask Reorganize or Keep.");
        expect(output).toContain("keep every existing item, its wording, and any existing `parax-todo-id`, and fill in missing required fields.");
        expect(output).toContain("bun \"${PARAX_ROOT}/bin/parax-todos.ts\" reorganize \"$TODO_INPUT\"");
        const recheck = output.indexOf("strictly reads it back; then run `check` again and continue with its canonical result.");
        expect(recheck).toBeGreaterThan(output.indexOf("parax-todos.ts\" reorganize \"$TODO_INPUT\""));
        expect(recheck).toBeLessThan(output.indexOf("For a canonical file, compare each returned `open` record"));
        expect(output).toContain("Keep leaves the TODOs untouched this round and ends this TODO step without stats.");
    });

    test("ship continues the release after a TODO write failure", () => {
        expect(genTodosPolicy("ship").replace(/\s+/g, " ")).toContain("A TODO write failure never stops Ship: after the check above confirms and reports the actual result, continue the release.");
    });

    test.each(["add", "review", "failure", "ship"])("%s checks actual saved content after a failed mutation", (mode) => {
        const output = genTodosPolicy(mode);
        expect(output).toContain("If any TODO mutation exits nonzero");
        expect(output).toContain("bun \"${PARAX_ROOT}/bin/parax-todos.ts\" check");
        expect(output.replace(/\s+/g, " ")).toContain("match the intended complete content, together with the exact returned `id` when the command returned one");
        expect(output).toContain("If saving is confirmed,\ndo not repeat the operation");
        expect(output).toContain("unconfirmed and stops this TODO flow");
        expect(output).toContain("Do not infer zero writes from an error, add an automatic retry");
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("If it is reliably confirmed unsaved, follow the caller's existing failure rule.");
        expect(flat).toContain("A missing result means the file is absent;");
        expect(flat).toContain("invalid data, a failed read, or unmatched content leaves saving unconfirmed and stops this TODO flow.");
    });

    test("rejects an unknown or missing mode", () => {
        expect(() => genTodosPolicy("bogus")).toThrow("TODOS_POLICY requires read | add | review | failure | ship (got bogus)");
        expect(() => genTodosPolicy(undefined)).toThrow("(got missing)");
    });
});

describe("generated TODO commands", () => {
    const cases = [
        ["read", genTodosPolicy("read"), ["check"]],
        ["add", genTodosPolicy("add"), ["add", "check"]],
        ["review", genTodosPolicy("review"), ["check", "add", "check", "annotate-fixed"]],
        ["failure", genTodosPolicy("failure"), ["add", "check"]],
        ["ship", genTodosPolicy("ship"), ["check", "init", "reorganize", "complete", "stats", "check"]],
        ["format", genTodosFormat(), ["check"]],
    ] as const;

    test.each(cases)("%s preserves command arguments for ordinary and spaced installation paths", (_mode, output, expected) => {
        const root = mkdtempSync(join(tmpdir(), "parax-todo-command-"));
        try {
            const input = join(root, "semantic input.json");
            writeFileSync(input, "{}\n");
            const commands = [...output.matchAll(/(?:^|\n|`)(bun [^`\n]+)/g)].map((match) => match[1]!);
            expect(commands).toHaveLength(expected.length);
            for (const name of ["runtime", "runtime with spaces"]) {
                const runtime = join(root, name);
                mkdirSync(join(runtime, "bin"), {recursive: true});
                writeFileSync(join(runtime, "bin", "parax-todos.ts"), `/**
 * @fileoverview 返回模拟待办命令收到的参数和标准输入
 */
console.log(JSON.stringify({args: process.argv.slice(2), input: await Bun.stdin.text()}));
`);
                for (const [index, command] of commands.entries()) {
                    const action = expected[index]!;
                    const result = spawnSync("bash", ["-c", command], {
                        cwd: root,
                        env: {...process.env, HOME: root, PARAX_ROOT: runtime, PARAX_STATE_ROOT: join(root, "state"), TODO_INPUT: input},
                        input: "", encoding: "utf8", timeout: 10000,
                    });
                    expect(result.status, result.stderr).toBe(0);
                    const args = [action, ...(["add", "annotate-fixed", "complete", "reorganize"].includes(action) ? [input] : [])];
                    expect(JSON.parse(result.stdout)).toEqual({args, input: ""});
                }
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
