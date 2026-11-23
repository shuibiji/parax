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
            expect(OUTPUT).toContain(`\n- ${item}`);
        }
    });

    test("honors only the gap covered by an active user decision", () => {
        expect(FLAT).toContain("the exact ID matches an active user decision whose rationale covers this gap");
        expect(FLAT).toContain("If the change or requirement shows that the agreed upgrade trigger has occurred, review the gap normally.");
        expect(FLAT).toContain("If the ID is missing or inactive, flag the unmatched marker and review the gap normally.");
        expect(FLAT).toContain("If the decision covers a different choice, explain the mismatch and review the gap normally.");
    });

    test("keeps usable decisions and distinguishes a failed read from an unmatched marker", () => {
        expect(FLAT).toContain("Report stderr diagnostics even on success, and use the returned JSON array.");
        expect(FLAT).toContain("If the read fails or stdout is not a valid JSON array, report the error and leave the marker unverified");
        expect(FLAT).toContain("assess the gap on independent evidence and continue the review");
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
});
