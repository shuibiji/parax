/**
 * @fileoverview 核对十类免报项、简化标记的适用条件和三种宿主的决定读取命令
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const OUTPUT = genReviewSuppressions();
// 连续空白换成一个空格后的生成文字
const FLAT = OUTPUT.replace(/\s+/g, " ");

describe("genReviewSuppressions", () => {
    test("lists the ten suppressed patterns", () => {
        const titles = OUTPUT.split("\n").filter(line => line.startsWith("- ")).map(line => line.match(/^- (\*\*.+?\*\*)/)?.[1]);
        expect(titles).toEqual([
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
        ]);
    });

    test("honors only the gap covered by an active user decision", () => {
        expect(FLAT).toContain("Reuse the full `parax-decision.ts read-active` result for this project from the current review (the five-entry Context Recovery list is only a preview).");
        expect(FLAT).toContain('Otherwise run `bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active`.');
        expect(FLAT).toContain("the exact ID matches an active decision with `scope=repo` and `source=user` whose rationale covers this gap, including its stated limit and upgrade trigger. The simplification check follows the same rule.");
        expect(FLAT).toContain("If the change or requirement shows that the agreed upgrade trigger has occurred, review the gap normally.");
        expect(FLAT).toContain("If the ID is missing or inactive, flag the unmatched marker and review the gap normally.");
        expect(FLAT).toContain("If the scope, source, or choice differs, explain the mismatch and review the gap normally.");
    });

    test("keeps usable decisions and distinguishes a failed read from an unmatched marker", () => {
        expect(FLAT).toContain("Report stderr diagnostics even on success, and use the returned JSON array.");
        expect(FLAT).toContain("If the read fails, report the error and leave the marker unverified");
        expect(FLAT).toContain("assess the gap on independent evidence and continue the review");
    });

    const codex = applyPathRewrites(OUTPUT, getHostConfig("codex"));
    const agy = applyPathRewrites(OUTPUT, getHostConfig("agy"));
    test.each([
        ["Claude", "runtime", OUTPUT],
        ["Claude", "runtime with spaces", OUTPUT],
        ["Codex", "runtime with spaces", codex],
        ["Codex", ".parax/runtimes/codex", codex],
        ["AGY", "runtime with spaces", agy],
        ["AGY", ".parax/runtimes/agy", agy],
    ])("runs the decision read for %s at %s", (_host, directory, output) => {
        const root = mkdtempSync(join(tmpdir(), "parax-suppression-path-"));
        try {
            const commands = [...output.matchAll(/`(bun [^`\n]+)`/g)].map((match) => match[1]!);
            expect(commands).toHaveLength(1);
            const runtime = join(root, directory);
            const env: NodeJS.ProcessEnv = {...process.env, HOME: root, TMPDIR: root};
            delete env.PARAX_STATE_ROOT;
            if (directory === ".parax/runtimes/codex" || directory === ".parax/runtimes/agy") {
                delete env.PARAX_ROOT;
            } else {
                env.PARAX_ROOT = runtime;
            }
            mkdirSync(join(runtime, "bin"), {recursive: true});
            writeFileSync(join(runtime, "bin", "parax-decision.ts"), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text()}));\n");
            const result = spawnSync("bash", ["-c", commands[0]!], {
                cwd: root,
                env,
                input: "",
                encoding: "utf8",
                timeout: 10000,
            });
            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout).toBe(`${JSON.stringify({args: ["read-active"], input: ""})}\n`);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
