/**
 * @fileoverview 验证经验记录命令、取值规则、失败处理和记录标准
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genCaptureLearnings} from "../scripts/resolvers/gen-capture-learnings.ts";

const OUTPUT = genCaptureLearnings("plan");

describe("genCaptureLearnings", () => {
    test("fills in the name of the skill that records the learning", () => {
        expect(genCaptureLearnings("ship")).toContain('"skill":"ship"');
    });

    test("lists the accepted types, sources and confidence range", () => {
        for (const type of ["pattern", "pitfall", "preference", "architecture", "tool", "operational", "investigation"]) {
            expect(OUTPUT).toContain(`\`${type}\``);
        }
        expect(OUTPUT).toContain("`observed` for something you verified directly");
        expect(OUTPUT).toContain("`inferred` for a conclusion you drew");
        expect(OUTPUT).toContain("`user-stated` for something the user explicitly told you");
        expect(OUTPUT).toContain("`cross-model` when models already agree on the finding");
        expect(OUTPUT).toContain("an integer from 1 to 10");
    });

    test("reports the log result and continues after an optional failure", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toContain("exits with code 0, report that the learning was saved");
        expect(text).toContain("If logging fails, report the actual error");
        expect(text).toContain("skip this optional record, and continue independent work with the results already obtained");
    });

    test("records only real discoveries that save at least five minutes", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toContain("log only real discoveries, not obvious facts or things the user already knows");
        expect(text).toContain("follow the preamble's Operational Self-Improvement rules");
        expect(text).toContain("save at least five minutes in a future session");
    });
});

describe("generated learning log command", () => {
    test("the extracted log command saves a learning that search returns", () => {
        const root = join(import.meta.dir, "..");
        const home = mkdtempSync(join(tmpdir(), "parax-capture-learnings-run-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(root, runtime, process.platform === "win32" ? "junction" : "dir");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            delete env.PARAX_PROJECT_SLUG;
            const block = [...genCaptureLearnings("plan").matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!.trim());
            expect(block).toHaveLength(1);
            const example = block[0]!.split("\n").find((line) => line.trimStart().startsWith("{"))!;
            const insight = `Keep the user's "CSV" export format`;
            const record = {...JSON.parse(example), type: "pitfall", key: "Mixed_Key-7", insight};
            const command = block[0]!.replace(example, JSON.stringify(record));
            const logged = Bun.spawnSync(["bash", "-c", command], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(logged.exitCode, logged.stderr.toString()).toBe(0);
            const found = Bun.spawnSync(["bun", `${root}/bin/parax-learning.ts`, "search", "--query", "Mixed_Key-7"], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(found.exitCode, found.stderr.toString()).toBe(0);
            expect(JSON.parse(found.stdout.toString())).toEqual([
                expect.objectContaining({key: "Mixed_Key-7", skill: "plan", insight}),
            ]);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
});
