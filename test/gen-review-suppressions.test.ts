/**
 * @fileoverview 验证不算评审发现的十类情况、捷径标记的核实和条件不满足时照常报告
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const OUTPUT = genReviewSuppressions();
// 连续空白换成一个空格后的生成文字
const FLAT = OUTPUT.replace(/\s+/g, " ");

describe("genReviewSuppressions", () => {
    test("lists the ten suppressed patterns", () => {
        for (const item of [
            "**Redundancy that is harmless and aids readability**",
            "**\"Add a comment explaining why this threshold/constant was chosen.\"**",
            "**\"This assertion could be tighter\"**",
            "**Consistency-only changes**",
            "**\"Doesn't handle edge case X\"**",
            "**\"This test exercises several guards at once.\"**",
            "**Thresholds tuned from actual evaluation results**",
            "**Harmless no-ops**",
            "**Anything the diff already addresses.**",
            "**An accepted shortcut marked `parax-shortcut(<decision id>)`**",
        ]) {
            expect(OUTPUT).toContain(item);
        }
    });

    test("honors a shortcut only after its decision is verified active and reports it otherwise", () => {
        expect(FLAT).toContain('First verify it with `bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active`: when that id is an active decision, the gap is acknowledged debt, not a completeness gap, and the simplification check honors it too.');
        expect(FLAT).toContain("When the id is missing or no longer active, report the gap normally and point out that the marker has no matching decision.");
    });

    test("reports a failed decision read without treating the decision as missing", () => {
        expect(FLAT).toContain("If the command fails, report its actual error and state that the marker is unverified.");
        expect(FLAT).toContain("Do not treat a read failure as a missing or inactive decision, or grant the verified-shortcut suppression.");
    });

    test("preserves decision read arguments for ordinary and spaced installation paths", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-suppression-path-"));
        try {
            const commands = [...OUTPUT.matchAll(/`(bun [^`\n]+)`/g)].map((match) => match[1]!);
            expect(commands).toHaveLength(1);
            for (const name of ["runtime", "runtime with spaces"]) {
                const runtime = join(root, name);
                mkdirSync(join(runtime, "bin"), {recursive: true});
                writeFileSync(join(runtime, "bin", "parax-decision.ts"), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text()}));\n");
                const result = spawnSync("bash", ["-c", commands[0]!], {
                    cwd: root,
                    env: {...process.env, HOME: root, PARAX_ROOT: runtime},
                    input: "",
                    encoding: "utf8",
                    timeout: 10000,
                });
                expect(result.status, result.stderr).toBe(0);
                expect(result.stdout).toBe(`${JSON.stringify({args: ["read-active"], input: ""})}\n`);
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("reports an instance that fails the stated condition", () => {
        expect(FLAT).toContain("When an instance fails that condition");
        expect(FLAT).toContain("report it, and say what makes this instance different.");
    });
});
