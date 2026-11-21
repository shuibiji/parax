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
// 直接运行生成的复核和清理命令
const blocks = [...OUTPUT.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
const run = blocks.find((value) => value.includes("codex exec"))!;
const cleanup = blocks.find((value) => value.includes("cat \"$PROMPT_FILE.err\""))!;

describe("genPlanIndependentReview", () => {
    test("is empty on the Codex host", () => {
        expect(genPlanIndependentReview(context("codex"))).toBe("");
    });

    test("records null when the user declines", () => {
        expect(FLAT).toMatch(/In the same question, explain that the reviewer gets a structured summary .*can inspect the repository read-only/);
        expect(FLAT).toContain("If they decline, set `independentReviewEvidence` to `null` and continue to Phase 4.");
    });

    test("preserves user quotes and runs Codex read-only with separate cleanup", () => {
        expect(FLAT).toContain("the key answers with relevant verbatim user quotes");
        expect(OUTPUT).toContain("> " + FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> "));
        expect(OUTPUT).toContain("(`timeout: 300000`)");
        expect(OUTPUT).toContain("-s read-only -c 'model_reasoning_effort=\"high\"' -c 'web_search=\"cached\"'");
        expect(OUTPUT).toContain("rm -f -- \"$PROMPT_FILE\" \"$PROMPT_FILE.err\"");
        expect(FLAT).toContain("set `PROMPT_FILE` to the same path in a separate Bash call");
    });

    test("the Codex step prints only the review and keeps its exit status; the next step prints the diagnostic and removes both files", () => {
        for (const [status, stderr] of [[0, "warning"], [3, "unauthorized"]] as const) {
            const dir = mkdtempSync(join(tmpdir(), "parax-independent-review-"));
            try {
                const repo = join(dir, "repo");
                mkdirSync(repo);
                Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
                mkdirSync(join(dir, "bin"));
                writeFileSync(join(dir, "bin", "codex"), `#!/bin/sh
printf '%s' "$2" > "${join(dir, "prompt-seen.txt")}"
printf '%s' "Review body"
printf '%s' "${stderr}" >&2
exit ${status}
`);
                chmodSync(join(dir, "bin", "codex"), 0o755);
                const prompt = join(dir, "prompt.md");
                writeFileSync(prompt, "Review this Plan.");
                const env = {...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, PROMPT_FILE: prompt};
                const child = Bun.spawnSync(["bash", "-c", run], {cwd: repo, env, stdout: "pipe", stderr: "pipe"});
                expect(child.exitCode).toBe(status);
                expect(child.stdout.toString()).toBe("Review body");
                expect(readFileSync(join(dir, "prompt-seen.txt"), "utf8")).toBe("Review this Plan.");
                const after = Bun.spawnSync(["bash", "-c", cleanup], {cwd: repo, env, stdout: "pipe", stderr: "pipe"});
                expect(after.exitCode).toBe(0);
                expect(after.stdout.toString()).toBe(stderr);
                expect(existsSync(prompt)).toBe(false);
                expect(existsSync(`${prompt}.err`)).toBe(false);
            } finally {
                rmSync(dir, {recursive: true, force: true});
            }
        }
    });

    test("reports unreadable inputs without invoking a reviewer or losing the cleanup error", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-review-read-"));
        const prompt = join(dir, "prompt.md");
        const options = {cwd: import.meta.dir, env: {...process.env, PROMPT_FILE: prompt}, stdout: "pipe", stderr: "pipe"} as const;
        try {
            const missing = Bun.spawnSync(["bash", "-c", `codex() { echo 'Reviewer invoked'; }\n${run}`], options);
            expect(missing.exitCode).not.toBe(0);
            expect(missing.stdout.toString()).toBe("");
            expect(missing.stderr.toString()).toContain(prompt);

            writeFileSync(prompt, "Review this Plan.");
            const after = Bun.spawnSync(["bash", "-c", cleanup], options);
            expect(after.exitCode).not.toBe(0);
            expect(after.stderr.toString()).toContain(`${prompt}.err`);
            expect(existsSync(prompt)).toBe(false);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("asks for four answers including what to build first and what to defer", () => {
        expect(FLAT).toContain("the strongest interpretation of the requirement, the most important missed evidence, the confirmed premise it challenges and what evidence would validate that challenge (or `none` if it challenges no premise), and what to build first, what to defer, and how that changes the approach comparison.");
    });

    test("falls back to a fresh Claude on any Codex failure and then to null", () => {
        expect(FLAT).toContain("Report the actual preparation or execution error before switching reviewers.");
        expect(FLAT).toContain("dispatch one fresh Claude subagent with the Agent tool");
        expect(FLAT).toContain("the same complete prompt already in this session");
        expect(FLAT).toContain("Keep a usable Codex result even if reading the diagnostic or cleaning up fails.");
        expect(FLAT).toMatch(/If the subagent fails, times out, or returns no usable text,.*`independentReviewEvidence` to `null`, and continue to Phase 4/);
        expect(FLAT).toContain("Keep at most one usable result.");
    });

    test("shows the result, summarizes it and leaves premises to the user", () => {
        expect(FLAT).toContain("Show a usable result in full, verbatim, under `SECOND OPINION (Codex):` or `SECOND OPINION (Claude subagent):`.");
        expect(FLAT).toContain("summarize it in three to five bullets: where you agree, where you disagree and why, and whether the challenged premise changes your recommendation.");
        expect(FLAT).toContain("When the review challenges a confirmed premise, use AskUserQuestion to let the user revise that premise or keep it.");
        expect(FLAT).toContain("Use the premise the user chose when comparing approaches in Phase 4.");
        expect(OUTPUT).toContain("never treat the reviewer's opinion as the user's decision.");
    });
});
