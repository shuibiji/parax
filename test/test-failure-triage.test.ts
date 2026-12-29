/**
 * @fileoverview 验证测试失败的归属分类和处置顺序
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {genTestFailureTriage} from "../scripts/resolvers/gen-test-failure-triage.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const output = genTestFailureTriage();
const stages = [...output.matchAll(/^### T\d+.*$/gm)];
const [t1, , , t4] = stages.map((stage, index) => output.slice(stage.index, stages[index + 1]?.index));

describe("test failure triage order", () => {
    test("classifies before stopping, asking and executing the chosen action", () => {
        expect(stages.map(([heading]) => heading.split(/ \u2014 /))).toEqual([
            ["### T1", "Classify each failure"],
            ["### T2", "Stop for in-branch or unresolved failures"],
            ["### T3", "Handle pre-existing failures"],
            ["### T4", "Execute the chosen action"],
        ]);
    });

    test("requires confidence before classifying a failure as pre-existing", () => {
        expect(t1).toContain("Only classify as pre-existing when you are confident");
        expect(t1).toContain("If ownership is ambiguous, report it as unknown and stop at T2.");
    });

    test("tries the remote base before the local base and combines tracked and untracked paths", () => {
        expect(t1).toContain('merge-base "refs/remotes/origin/$BASE_BRANCH" HEAD 2>/dev/null || git merge-base "refs/heads/$BASE_BRANCH" HEAD');
        expect(t1).toContain('--name-only "$DIFF_BASE" -- :/ && git -c core.quotePath=false ls-files --others --exclude-standard --full-name -- :/');
        expect(t1).toContain("A successful empty list is valid.");
    });

    test("keeps known in-branch evidence and stops on the remaining unknown paths", () => {
        expect(t1).toContain('echo "BASE_UNRESOLVED"');
        expect(t1).toContain("discard partial output from that read, and treat the list as unknown");
        expect(t1).toContain("**unknown**, NOT empty. Keep the evidence for failures already identified as in-branch. For the remaining failures, stop at T2");
    });

    test("defers a failure after its P0 TODO is confirmed open and preserves the failed test result", () => {
        expect(t4).toContain("Treat the pre-existing failure as non-blocking only once its P0 deferral is confirmed open");
        expect(t4).toContain("The test itself still failed.");
    });
});

describe("triage consumers share one generated contract", () => {
    const sites = [
        ["implement", "skills/implement/SKILL.md"],
        ["review", "skills/review/SKILL.md"],
        ["ship", "skills/ship/sections/tests.md"],
    ] as const;

    test("includes the complete generated triage in each product on both hosts", () => {
        const codexOutput = applyPathRewrites(output, getHostConfig("codex"));
        for (const [name, relativePath] of sites) {
            const text = readFileSync(join(ROOT, relativePath), "utf8");
            expect(text.includes(output), `${name} triage differs from the generator`).toBe(true);
            expect(readFileSync(codexSkillPath(name), "utf8"), `codex: ${name}`).toContain(codexOutput);
        }
    });
});
