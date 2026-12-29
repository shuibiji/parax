/**
 * @fileoverview 验证项目待办规则的读取和五种模式
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {TODO_OPTIONAL_FIELDS, TODO_REQUIRED_FIELDS} from "../lib/services/todos.ts";
import {genTodosFormat, genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");

describe("genTodosPolicy", () => {
    test("uses canonical records and skips only dependent work after a read error", () => {
        const output = genTodosPolicy("read");
        expect(output).toContain("Do not read the returned `target` or root `TODOS.md` directly");
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-todos.ts" check');
        expect(output).toContain("returned `content`, `open`, and `completed` fields");
        expect(output).toContain('Exit `3` with `status: "missing"`');
        expect(output).toContain("skip optional context silently");
        expect(output).toContain("report the diagnostic and skip work that needs those records");
        expect(output).toContain("Do not write, annotate, or complete any item in this mode.");
    });

    test("reuses decisions and confirmed receipts for individual items", () => {
        const output = genTodosPolicy("add");
        const command = 'bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"';
        expect(output).toContain(command);
        expect(output.slice(0, output.indexOf(command))).toContain("After an explicit Add decision");
        expect(output).toContain("stable `sourceKey`");
        expect(output).toContain("Changed content for a completed identity is rejected.");
        expect(output).toContain("one item at a time");
        expect(output).toContain("why it is worth tracking");
        expect(output).toContain("ask once for Add or Skip. Skip writes nothing.");
        expect(output).toContain("For the same proposal and input, reuse any successful `add` receipt from this run (including `false/completed`) without writing again.");
        expect(output).toContain("`true/open` means the open item was created or updated");
        expect(output).toContain("`false/open` means it was already open and unchanged");
        expect(output).toContain("`false/completed`, keep the Add decision and report the historical ID: this deferral was not recorded as open");
        expect(output).toContain("This path never completes an item.");
    });

    test("review annotates a proven fix without moving the item", () => {
        const output = genTodosPolicy("review");
        const disposition = output.split("\n\n").find((paragraph) => paragraph.includes("caller's TODO disposition step"));
        expect(disposition).toContain('use the one-item Add/Skip flow below only if the applicable `check` returned a canonical snapshot (exit `0`) or confirmed `status: "missing"` (exit `3`)');
        expect(disposition).toContain("For any other result, retain the diagnostic and existing decisions, report the deferred findings, and continue the review without asking Add/Skip or calling `add` for them.");
        expect(output).toContain("exact returned `id`");
        expect(output).toContain("if preparation already ran an applicable `check` for this project");
        expect(output).toContain("reuse its exit status, diagnostic, and any output even if it returned no JSON");
        expect(output).toContain("If `annotate-fixed` fails or returns no receipt, follow the write failure rules above.");
        expect(output).toContain("`changed: true, state: open` records a new annotation");
        expect(output).toContain("`false/open` means the same annotation was already present");
        expect(output).toContain("`false/completed` means no annotation was made");
        expect(output).toContain(genTodosPolicy("add"));
        expect(output).toContain("successful `annotate-fixed` receipt for the same ID, Skill, branch, and UTC date, report that receipt without writing again");
        expect(output).toContain('the `annotate-fixed` input in `${PARAX_ROOT}/docs/TODOS-format.md`');
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-todos.ts" annotate-fixed "$TODO_INPUT"');
        expect(output).toContain("Only Ship moves an item to `## Completed`");
    });

    test("failure mode preserves real diagnostics in a single-line P0 input", () => {
        const output = genTodosPolicy("failure");
        expect(output).toContain("successful `add` receipt for the same failure and input, use that receipt without writing again");
        expect(output).toContain("only after triage confirms that a pre-existing failure remains unresolved and the user explicitly chooses Add");
        const blocks = [...output.matchAll(/^```json\n([\s\S]*?)\n```$/gm)];
        expect(blocks).toHaveLength(1);
        const input = JSON.parse(blocks[0]![1]!);
        expect(Object.keys(input).sort()).toEqual(["component", "context", "effort", "priority", "sourceKey", "title", "what", "why"]);
        expect(input).toMatchObject({component: "Tests", priority: "P0"});
        expect(output).toContain("single line");
        expect(output).toContain("actual error, branch, command, and failing case");
        expect(output).toContain("confirmed open");
        expect(output).toContain("report the historical ID and the unrecorded open deferral");
    });

    test("ship uses the init receipt and reads entries only when needed", () => {
        const output = genTodosPolicy("ship");
        expect(output).toContain('`status: "invalid"` and raw `content`');
        expect(output).toContain("the diff and commits clearly prove done; uncertain items stay open.");
        expect(output).toContain("the exact `X.Y.Z` release version, and UTC `YYYY-MM-DD` date");
        expect(output).toContain("An exact completed retry is a no-op.");
        expect(output).toContain("A different version or date for the same completed ID is a conflict");
        expect(output).toContain("Do not stage or write formal Markdown.");
        expect(output).toContain("ask Create or Skip");
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-todos.ts" init');
        expect(output).toContain("`changed: true` created the empty file; go straight to stats");
        expect(output).toContain("`changed: false` means a canonical file already exists");
        expect(output).toContain("Skip ends this TODO step without writes or stats.");
    });

    test("ship keeps unrepresentable original content and reads actual records after reorganization", () => {
        const output = genTodosPolicy("ship");
        expect(output).toContain("including notes outside items");
        expect(output).toContain("without inventing missing facts");
        expect(output).toContain("leave the original untouched and continue Ship without stats");
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-todos.ts" reorganize "$TODO_INPUT"');
        expect(output).toContain("get the current open records and their IDs");
        expect(output).toContain("Keep leaves the file untouched");
    });

    test("ship reports confirmed completions independently of stats and uncertain writes", () => {
        const output = genTodosPolicy("ship");
        expect(output).toContain("`changed: true` completion receipts");
        expect(output).toContain("report Created or Reorganized only for a `changed: true` receipt");
        expect(output).toContain("report the current state separately when recovery found it");
        expect(output).toContain("leave that item unchanged and do not retry it");
        expect(output).toContain("Continue with independent proven items");
        expect(output).toContain('When existing results show the file is canonical, run `bun "${PARAX_ROOT}/bin/parax-todos.ts" stats`');
        expect(output).toContain("`stats.open` for the remaining total and `stats.priorities` for the breakdown");
        expect(output).toContain("Report zero newly completed only when all outcomes are known");
        expect(output).toContain("keep the confirmed IDs");
        expect(output).toContain("continue the release even if the TODO result is unknown");
    });

    test.each(["add", "review", "failure", "ship"])("%s binds the editor input and checks only unclear writes", (mode) => {
        const output = genTodosPolicy(mode);
        expect(output).toContain("host's file editor");
        expect(output).toContain("assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call");
        expect(output).not.toContain("Write tool");
        expect(output).toContain("rejected before writing");
        expect(output).toContain("without another check");
        expect(output).toContain("If the write result is unclear");
        expect(output).toContain("structured `open` and `completed` items omit `sourceKey`, though `content` may include an encoded `parax-todo-source` comment");
        expect(output).toContain("do not retry automatically");
    });

    test("rejects an unknown or missing mode", () => {
        expect(() => genTodosPolicy("bogus")).toThrow("TODOS_POLICY requires read | add | review | failure | ship (got bogus)");
        expect(() => genTodosPolicy(undefined)).toThrow("(got missing)");
    });
});

describe("generated TODO commands", () => {
    const cases = [
        ["read", genTodosPolicy("read"), ["check"]],
        ["add", genTodosPolicy("add"), ["add"]],
        ["review", genTodosPolicy("review"), ["check", "add", "annotate-fixed"]],
        ["failure", genTodosPolicy("failure"), ["add"]],
        ["ship", genTodosPolicy("ship"), ["check", "init", "reorganize", "complete", "stats"]],
    ] as const;

    test.each(cases)("%s preserves command arguments for ordinary and spaced installation paths", (_mode, output, expected) => {
        const root = mkdtempSync(join(tmpdir(), "parax-todo-command-"));
        try {
            const input = join(root, "semantic input.json");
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
                    const needsInput = ["add", "annotate-fixed", "complete", "reorganize"].includes(action);
                    const shell = needsInput ? [`TODO_INPUT="$1"\n${command}`, "bash", input] : [command];
                    const result = spawnSync("bash", ["-c", ...shell], {
                        cwd: root,
                        env: {PATH: process.env.PATH, HOME: root, TMPDIR: root, PARAX_ROOT: runtime, PARAX_STATE_ROOT: join(root, "state")},
                        input: "", encoding: "utf8", timeout: 10000,
                    });
                    expect(result.status, result.stderr).toBe(0);
                    const args = needsInput ? [action, input] : [action];
                    expect(JSON.parse(result.stdout)).toEqual({args, input: ""});
                }
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});

describe("TODOS format generation", () => {
    test("the canonical example and four input objects have paired fences", () => {
        const text = genTodosFormat();
        const languages: string[] = [];
        let open = false;
        for (const line of text.split("\n")) {
            if (!line.startsWith("```")) {
                continue;
            }
            if (open) {
                expect(line).toBe("```");
            } else {
                languages.push(line.slice(3));
            }
            open = !open;
        }
        expect(open).toBe(false);
        expect(languages).toEqual(["markdown", "json", "json", "json", "json"]);
        const markdown = text.split("```markdown\n")[1]!.split("\n```")[0]!;
        for (const field of [...TODO_REQUIRED_FIELDS, ...TODO_OPTIONAL_FIELDS]) {
            expect(markdown).toContain(`**${field}:**`);
        }
        expect(markdown).toContain("parax-todo-id");
        expect(markdown).toContain("**Completed:** vX.Y.Z (YYYY-MM-DD)");
        expect(markdown).toContain("**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship");
        expect(text).toContain("Include every required field and no unknown fields.");
        expect(text).toContain("Each text value must fit on one non-empty line.");
        expect(text).not.toContain("${PARAX_ROOT}");
        for (const label of ["`add` input:", "`annotate-fixed` input:", "`complete` input:", "`reorganize` input lists"]) {
            const section = text.split(label)[1]!.split("\n\n");
            const input = JSON.parse(section[1]!.split("```json\n")[1]!.split("\n```")[0]!);
            expect(input).toBeObject();
            if (label === "`annotate-fixed` input:") {
                expect(input).toMatchObject({id: "<exact TODO ID>", skill: "<lowercase Skill name>"});
            } else if (label === "`reorganize` input lists") {
                expect(input.open[0].fixed.skill).toBe("<lowercase Skill name>");
            }
        }
        for (const command of ["check", "init", "add <input-json-path>", "annotate-fixed <input-json-path>", "complete <input-json-path>", "reorganize <input-json-path>", "stats"]) {
            expect(text).toContain(`- \`${command}\`:`);
        }
    });

    test("the release package and all three host runtimes expose docs through their declared roots", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {files?: string[]};
        expect(pkg.files?.some((entry) => entry.replace(/\/$/, "") === "docs")).toBe(true);
        for (const hostName of ["claude", "codex", "agy"] as const) {
            expect(getHostConfig(hostName).runtimeRoot.globalSymlinks).toContain("docs");
        }
    });
});
