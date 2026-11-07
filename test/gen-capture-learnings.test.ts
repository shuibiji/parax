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
    test("pipes one record with the current skill name into the learning command", () => {
        expect(OUTPUT).toContain("printf '%s' '{\"type\":\"TYPE\",\"key\":\"short-key\"");
        expect(OUTPUT).toContain("\"skill\":\"plan\"");
        expect(OUTPUT).toContain("| bun \"${PARAX_ROOT}/bin/parax-learning.ts\" log");
    });

    test("lists the accepted types, sources and confidence range", () => {
        for (const type of ["pattern", "pitfall", "preference", "architecture", "tool", "operational", "investigation"]) {
            expect(OUTPUT).toContain(`\`${type}\``);
        }
        expect(OUTPUT).toContain("`observed` | `inferred` | `user-stated` | `cross-model`");
        expect(OUTPUT).toContain("an integer 1-10 (7.5 is rejected)");
        expect(OUTPUT).toContain("letters, digits, hyphens, and underscores only");
        expect(OUTPUT).not.toContain("lowercase");
    });

    test("stops dependent work and verifies an uncertain write without repeating it", () => {
        expect(OUTPUT).toContain("original diagnostic and STOP dependent steps");
        expect(OUTPUT).toContain("type, key, and complete content");
        expect(OUTPUT).toContain("Report saved or not saved only when the actual result is confirmed;");
        expect(OUTPUT).toContain("report saving as unconfirmed");
        expect(OUTPUT).toContain("A limited search with no match does not prove absence");
        expect(OUTPUT).toContain("Keep the original error even when readback confirms saving");
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("Do not automatically repeat the write or claim that an error rolled it back.");
    });

    test("records only real discoveries that save a future session time", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("log only real discoveries, not obvious facts or things the user already knows; the test is whether a future session would save time by knowing it.");
    });
});

describe("generated learning log command", () => {
    test("the extracted log command saves a learning that search returns", () => {
        const root = join(import.meta.dir, "..");
        const home = mkdtempSync(join(tmpdir(), "parax-capture-learnings-run-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(root, runtime);
            const env: Record<string, string | undefined> = {...process.env, HOME: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            const block = [...genCaptureLearnings("plan").matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!.trim());
            expect(block).toHaveLength(1);
            const logged = Bun.spawnSync(["bash", "-c", block[0]!.replace('"type":"TYPE"', '"type":"pitfall"').replace("short-key", "Mixed_Key-7")], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(logged.exitCode, logged.stderr.toString()).toBe(0);
            const found = Bun.spawnSync(["bun", `${root}/bin/parax-learning.ts`, "search", "--query", "Mixed_Key-7"], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(found.exitCode, found.stderr.toString()).toBe(0);
            expect((JSON.parse(found.stdout.toString()) as {key: string; skill: string}[]).map((entry) => [entry.key, entry.skill])).toEqual([["Mixed_Key-7", "plan"]]);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
});
