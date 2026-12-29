/**
 * @fileoverview 验证当前项目的经验检索命令、失败处理和应用判定
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

const ROOT = join(import.meta.dir, "..");
const output = genPriorLearnings();

describe("genPriorLearnings", () => {
    test("the generated command searches the current project once", () => {
        const blocks = [...output.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!.trim());
        expect(blocks).toEqual(['bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10']);
        const home = mkdtempSync(join(tmpdir(), "parax-learning-home-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            delete env.PARAX_PROJECT_SLUG;
            const command = ["bash", "-c", blocks[0]!];
            const empty = Bun.spawnSync(command, {cwd: home, env});
            expect(empty.exitCode, empty.stderr.toString()).toBe(0);
            expect(empty.stderr.toString()).toBe("");
            expect(JSON.parse(empty.stdout.toString())).toEqual([]);

            const record = {type: "pattern", key: "project-fact", insight: "Use the project convention", confidence: 8, source: "user-stated"};
            const saved = Bun.spawnSync(["bun", join(ROOT, "bin/parax-learning.ts"), "log"], {
                cwd: home, env, stdin: Buffer.from(JSON.stringify(record)),
            });
            expect(saved.exitCode, saved.stderr.toString()).toBe(0);
            const result = Bun.spawnSync(command, {cwd: home, env});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(JSON.parse(result.stdout.toString())).toMatchObject([record]);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("an empty or failed search does not stop independent work", () => {
        expect(output).toContain("Read the result only after the search exits zero. If it is empty, continue silently.");
        expect(output).toContain("On a non-zero exit, report the actual error, discard this search's output, keep any valid results already obtained, and continue independent work.");
    });

    test("a learning counts as applied only when it has an observable effect", () => {
        expect(output).toContain("A search result is not an applied learning");
        expect(output).toContain("artifact, code change, case, or finding");
        expect(output).toContain("include this completion line: `Prior learning applied: [key] (confidence N/10, from [date]) — [concrete effect and file/section]`");
        expect(output).toContain("Use `_effectiveConfidence` for N and the date from `ts` for [date].");
        expect(output).toContain("Do not print `Prior learning applied` for a record that was merely returned or read");
    });
});
