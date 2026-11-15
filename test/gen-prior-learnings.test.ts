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
        expect(CLAUDE).toContain("bun \"${PARAX_ROOT}/bin/parax-config.ts\" is-set cross_project_learnings");
        expect(CLAUDE).toContain("prints `true` (already answered) → read the saved value with `bun \"${PARAX_ROOT}/bin/parax-config.ts\" get cross_project_learnings`; `true` → search with `--cross-project`, `false` → search this project only. Do not ask again.");
    });

    test("Claude uses is-set, searches this project first, then asks once with the full explanation", () => {
        expect(CLAUDE).toContain("Use `is-set`, NOT `get`");
        expect(CLAUDE).toContain("prints `false` (never asked) → search this project only first. Then, only when `SESSION_KIND` is `interactive`, ask once via AskUserQuestion.");
        expect(CLAUDE).toContain("the search stays on this machine and nothing is sent out");
        expect(CLAUDE).toContain("recommended for solo work and not recommended when you work across client projects that must not affect each other");
        expect(CLAUDE).toContain("only learnings the user stated explicitly come over from other projects, filtered by the search command itself");
        expect(CLAUDE).toContain("set cross_project_learnings true`, then search again with `--cross-project`");
        expect(CLAUDE).toContain("set cross_project_learnings false`, then search this project again");
        expect(CLAUDE).toContain("This is the registered question `preamble-cross-project-learnings`: the option labels are the stable keys `accept` and `reject`");
        expect(CLAUDE).toContain("append `<parax-qid:preamble-cross-project-learnings>` to the question");
    });

    test("a failed setting read still allows a project-only search", () => {
        expect(CLAUDE).toContain("If `is-set` or `get` exits non-zero, report the actual error, skip the cross-project question and setting writes, and search this project only.");
        expect(CLAUDE).toContain("A failed read is not an unanswered preference or a `false` value.");
        expect(CODEX).not.toContain("If `is-set` or `get` exits non-zero");
    });

    test("a failed setting save preserves the explicit choice and earlier results", () => {
        expect(CLAUDE).toContain("If `set` exits non-zero, report the actual error and say that the saved preference is unconfirmed.");
        expect(CLAUDE).toContain("Do not retry the write or ask again; run the search for the user's explicit choice in this invocation.");
        expect(CLAUDE).toContain("Keep any results from an earlier successful search if that search fails.");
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
            expect(output).toContain("If no search succeeded, say that no learnings were loaded this time.");
        }
    });

    test("a successful search reports source errors while keeping its returned records", () => {
        for (const output of [CLAUDE, CODEX]) {
            expect(output).toContain("Report actual errors from stderr even when the search succeeds, and continue with its returned records.");
        }
    });

    test("a learning counts as applied only when it has an observable effect", () => {
        for (const output of [CLAUDE, CODEX]) {
            expect(output).toContain("A search result is not an applied learning.");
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
                    expect(result.stdout.toString()).toBe("");
                }
                const after = Bun.spawnSync(["bash", "-c", search], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
                expect(after.exitCode, after.stderr.toString()).toBe(0);
                expect(after.stdout.toString()).toBe(before.stdout.toString());
            } finally {
                chmodSync(state, 0o700);
                rmSync(home, {recursive: true, force: true});
            }
        });
    }
});
