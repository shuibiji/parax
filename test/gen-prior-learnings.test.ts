/**
 * @fileoverview 验证项目经验的两宿主读取、跨项目设置、失败处理和应用判定
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

const ROOT = join(import.meta.dir, "..");
const CLAUDE = genPriorLearnings("claude").replace(/\s+/g, " ");
const CODEX = genPriorLearnings("codex").replace(/\s+/g, " ");

/**
 * 取出生成文字里的经验搜索命令
 * @param output 生成器的原始输出
 */
function searchBlocks(output: string): string[] {
    return [...output.matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1]!.trim())
        .filter((block) => block.includes("parax-learning.ts\" search"));
}

describe("genPriorLearnings", () => {
    test("Codex searches this project only, with no cross-project question or setting", () => {
        expect(CODEX).toContain("bun \"${PARAX_ROOT}/bin/parax-learning.ts\" search --limit 10 ```");
        expect(CODEX).not.toContain("cross_project_learnings");
        expect(CODEX).not.toContain("--cross-project");
        expect(CODEX).not.toContain("AskUserQuestion");
    });

    test("Claude applies a saved setting before the first search", () => {
        const firstSearch = CLAUDE.indexOf("bun \"${PARAX_ROOT}/bin/parax-learning.ts\" search");
        expect(firstSearch).toBeGreaterThan(0);
        const beforeSearch = CLAUDE.slice(0, firstSearch);
        expect(beforeSearch).toContain("bun \"${PARAX_ROOT}/bin/parax-config.ts\" is-set cross_project_learnings");
        expect(beforeSearch).toContain("If `is-set` prints `true`, read the saved value with `bun \"${PARAX_ROOT}/bin/parax-config.ts\" get cross_project_learnings`");
        expect(beforeSearch).toContain("For `true`, search with `--cross-project`; for `false`, search this project only. Do not ask again.");
    });

    test("Claude searches locally first, then uses this question's preference or asks once", () => {
        expect(CLAUDE).toContain("If `is-set` prints `false`, search this project first.");
        expect(CLAUDE).toContain("In an `interactive` session, follow the question rules for `preamble-cross-project-learnings`");
        expect(CLAUDE).toContain("If those rules return `AUTO_DECIDE` for this question, use the recommended option and tell the user why. Otherwise, ask once via AskUserQuestion.");
        expect(CLAUDE).toContain("the command searches records on this machine and returns matches to the current session");
        expect(CLAUDE).toContain("Recommend `accept` for solo work and `reject` when client projects need to stay separate");
        expect(CLAUDE).toContain("Only records of things the user explicitly stated can appear in results from other projects");
        expect(CLAUDE).toContain("set cross_project_learnings true`, then search again with `--cross-project`");
        expect(CLAUDE).toContain("set cross_project_learnings false`, then search this project again");
        expect(CLAUDE).toContain("Use `accept` and `reject` as the option labels and append `(recommended)` only to the recommended label.");
        expect(CLAUDE).toContain("append `<parax-qid:preamble-cross-project-learnings>` to the question");
    });

    test("a failed setting read still allows a project-only search", () => {
        expect(CLAUDE).toContain("If `is-set` or `get` exits non-zero, report the actual error, skip the cross-project question and setting writes, and search this project only.");
        expect(CLAUDE).toContain("Do not treat a read error as an absent setting or a saved `false`.");
        expect(CODEX).not.toContain("If `is-set` or `get` exits non-zero");
    });

    test("a failed setting save preserves the selected search scope and earlier results", () => {
        expect(CLAUDE).toContain("If `set` exits non-zero, report the actual error and say that the saved preference is unconfirmed.");
        expect(CLAUDE).toContain("Do not retry the write or ask again. Run this search with the selected scope.");
        expect(CLAUDE).toContain("If it fails, keep the results from the first search.");
        expect(CODEX).not.toContain("If `set` exits non-zero");
    });

    test("every generated search command runs as written", () => {
        const blocks = [...searchBlocks(genPriorLearnings("claude")), ...searchBlocks(genPriorLearnings("codex"))];
        expect(blocks).toEqual([
            "bun \"${PARAX_ROOT}/bin/parax-learning.ts\" search --limit 10",
            "bun \"${PARAX_ROOT}/bin/parax-learning.ts\" search --limit 10 --cross-project",
            "bun \"${PARAX_ROOT}/bin/parax-learning.ts\" search --limit 10",
        ]);
        const home = mkdtempSync(join(tmpdir(), "parax-learning-home-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(ROOT, runtime, "dir");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            for (const block of blocks) {
                const result = Bun.spawnSync(["bash", "-c", block], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
                expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
                expect(result.stderr.toString()).toBe("");
                expect(JSON.parse(result.stdout.toString())).toEqual([]);
            }
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("a spawned session neither asks nor writes the setting", () => {
        expect(CLAUDE).toContain("When `SESSION_KIND` is `spawned`, do not ask and do not write the setting; use the project-only result.");
    });

    test("a failed search preserves results from an earlier successful search", () => {
        for (const output of [CLAUDE, CODEX]) {
            expect(output).toContain("Read the result only after the search exits zero.");
            expect(output).toContain("On a non-zero exit, report the actual error, discard only that search's output, keep any results from an earlier successful search, and continue the current workflow.");
            expect(output).toContain("After the last search for this run, report that no learnings were loaded only if every search failed.");
        }
    });

    test("a successful search reports source errors while keeping its returned records", () => {
        for (const output of [CLAUDE, CODEX]) {
            expect(output).toContain("Report actual errors from stderr even when the search succeeds, and continue with its returned records.");
        }
    });

    test("a learning counts as applied only when it has an observable effect", () => {
        for (const output of [CLAUDE, CODEX]) {
            expect(output).toContain("include this completion line: `Prior learning applied: [key] (confidence N/10, from [date]) — [concrete effect and file/section]`");
            expect(output).toContain("Use `_effectiveConfidence` for N and the date from `ts` for [date]; omit the date if the record has no timestamp.");
            expect(output).toContain("Do not print `Prior learning applied` for a record that was merely returned or read");
        }
    });
});

describe("generated learning setting check", () => {
    test("the extracted is-set command prints false before the user chooses", () => {
        const block = [...genPriorLearnings("claude").matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!.trim())
            .find((text) => text.includes("is-set cross_project_learnings"))!;
        expect(block).toBe("bun \"${PARAX_ROOT}/bin/parax-config.ts\" is-set cross_project_learnings");
        const home = mkdtempSync(join(tmpdir(), "parax-learning-setting-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(ROOT, runtime, "dir");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            const result = Bun.spawnSync(["bash", "-c", block], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe("false");
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
});

describe("independent project learning reads", () => {
    for (const failure of ["read", "save"] as const) {
        test(`project search remains usable when the setting ${failure} fails`, () => {
            const home = mkdtempSync(join(tmpdir(), "parax-learning-config-failure-"));
            const state = join(home, ".parax");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, PARAX_ROOT: ROOT};
            delete env.PARAX_STATE_ROOT;
            try {
                const saved = Bun.spawnSync(["bun", join(ROOT, "bin/parax-learning.ts"), "log"], {
                    cwd: home, env, stdout: "pipe", stderr: "pipe",
                    stdin: Buffer.from(JSON.stringify({type: "pattern", key: "project-fact", insight: "Use the project convention", confidence: 8, source: "user-stated"})),
                });
                expect(saved.exitCode, saved.stderr.toString()).toBe(0);
                const generated = genPriorLearnings("claude");
                const search = searchBlocks(generated)[0]!;
                const before = Bun.spawnSync(["bash", "-c", search], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
                expect(before.exitCode, before.stderr.toString()).toBe(0);
                expect(JSON.parse(before.stdout.toString()).map((row: {key: string}) => row.key)).toEqual(["project-fact"]);
                const commands = failure === "read"
                    ? [...generated.matchAll(/bun "\$\{PARAX_ROOT\}\/bin\/parax-config\.ts" (?:is-set|get) cross_project_learnings/g)].map((match) => match[0])
                    : [...generated.matchAll(/bun "\$\{PARAX_ROOT\}\/bin\/parax-config\.ts" set cross_project_learnings (?:true|false)/g)].map((match) => match[0]);
                expect(commands).toHaveLength(2);
                if (failure === "read") {
                    writeFileSync(join(state, "config.json"), "{invalid\n");
                } else {
                    chmodSync(state, 0o555);
                }
                for (const command of commands) {
                    const result = Bun.spawnSync(["bash", "-c", command], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
                    expect(result.exitCode).not.toBe(0);
                    expect(result.stderr.toString()).toContain(failure === "read" ? "not valid JSON" : "EACCES");
                }
                const after = Bun.spawnSync(["bash", "-c", search], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
                expect(after.exitCode, after.stderr.toString()).toBe(0);
                expect(JSON.parse(after.stdout.toString())).toMatchObject([{key: "project-fact", insight: "Use the project convention"}]);
            } finally {
                chmodSync(state, 0o700);
                rmSync(home, {recursive: true, force: true});
            }
        });
    }
});
