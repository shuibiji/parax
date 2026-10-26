/**
 * @fileoverview 验证 /plan 可选独立复核的两条路径和结果处理
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "plan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default", hostName};
}

const OUTPUT = genPlanIndependentReview(context("claude"));
// 连续空白换成一个空格后的 Claude 宿主输出
const FLAT = OUTPUT.replace(/\s+/g, " ");

describe("genPlanIndependentReview", () => {
    test("is empty on the Codex host", () => {
        expect(genPlanIndependentReview(context("codex"))).toBe("");
    });

    test("records null when the user declines", () => {
        expect(FLAT).toContain("If they decline, set `independentReviewEvidence` to `null` and continue to Phase 4.");
    });

    test("runs Codex read-only with a timeout and cleans up", () => {
        expect(OUTPUT).toContain("> " + FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> "));
        expect(OUTPUT).toContain("(`timeout: 300000`)");
        expect(OUTPUT).toContain("-s read-only -c 'model_reasoning_effort=\"high\"' -c 'web_search=\"cached\"'");
        expect(OUTPUT).toContain("rm -f -- \"$PROMPT_FILE\" \"$ERR_FILE\"");
        expect(FLAT).toContain("If the call times out, remove `PROMPT_FILE` and `$PROMPT_FILE.err` with their exact paths.");
    });

    test("the generated Codex command passes the prompt, keeps its exit status and removes both files", () => {
        const block = [...OUTPUT.matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!)
            .find((value) => value.includes("codex exec"))!;
        for (const [status, stderr] of [[0, "warning"], [3, "unauthorized"]] as const) {
            const dir = mkdtempSync(join(tmpdir(), "parax-independent-review-"));
            try {
                const repo = join(dir, "repo");
                mkdirSync(repo);
                Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
                mkdirSync(join(dir, "bin"));
                writeFileSync(join(dir, "bin", "codex"), `#!/bin/sh
printf '%s' "$2" > "${join(dir, "prompt-seen.txt")}"
printf '%s' "${stderr}" >&2
exit ${status}
`);
                chmodSync(join(dir, "bin", "codex"), 0o755);
                const prompt = join(dir, "prompt.md");
                writeFileSync(prompt, "Review this Plan.");
                const child = Bun.spawnSync(["bash", "-c", block], {
                    cwd: repo,
                    env: {...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, PROMPT_FILE: prompt},
                    stdout: "pipe",
                    stderr: "pipe",
                });
                expect(child.exitCode).toBe(status);
                expect(child.stdout.toString()).toContain(stderr);
                expect(readFileSync(join(dir, "prompt-seen.txt"), "utf8")).toBe("Review this Plan.");
                expect(existsSync(prompt)).toBe(false);
                expect(existsSync(`${prompt}.err`)).toBe(false);
            } finally {
                rmSync(dir, {recursive: true, force: true});
            }
        }
    });

    test("asks for four answers including what to build first and what to defer", () => {
        expect(FLAT).toContain("the strongest interpretation of the requirement, the most important missed evidence, the confirmed premise it challenges (or `none`), and what to build first, what to defer, and how that changes the approach comparison.");
    });

    test("falls back to a fresh Claude on any Codex failure and then to null", () => {
        expect(FLAT).toContain("When Codex is not installed, or its run fails for any reason, or it times out, or it returns no content, dispatch one fresh Claude subagent with the Agent tool and the same prompt.");
        expect(FLAT).toContain("When the error output contains `auth`, `login`, `unauthorized`, or `API key`, say that Codex authentication failed.");
        expect(FLAT).toContain("If the subagent also fails or times out, say that the independent review is unavailable, set `independentReviewEvidence` to `null`, and continue to Phase 4.");
        expect(FLAT).toContain("Keep at most one usable result.");
    });

    test("shows the result, summarizes it and leaves premises to the user", () => {
        expect(FLAT).toContain("Show a usable result in full, verbatim, under `SECOND OPINION (Codex):` or `SECOND OPINION (Claude subagent):`.");
        expect(FLAT).toContain("summarize it in three to five bullets: where you agree, where you disagree and why, and whether the challenged premise changes your recommendation.");
        expect(FLAT).toContain("When the review challenges a confirmed premise, use AskUserQuestion to let the user revise that premise or keep it.");
        expect(OUTPUT).toContain("never treat the reviewer's opinion as the user's decision.");
    });
});
