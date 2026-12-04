/**
 * @fileoverview 验证 /plan 可选独立复核的两条路径和结果处理
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {genDesignOutsideVoices} from "../scripts/resolvers/gen-design-runtime.ts";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "plan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

const OUTPUT = genPlanIndependentReview(context("claude"));
// 连续空白换成一个空格后的 Claude 宿主输出
const FLAT = OUTPUT.replace(/\s+/g, " ");
// 直接运行生成的复核和清理命令
const blocks = [...OUTPUT.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
const run = blocks.find((value) => value.includes("CODEX_TIMEOUT_MS=300000"))!;
const cleanup = blocks.find((value) => value.includes("cat \"$PROMPT_FILE.err\""))!;

describe("genPlanIndependentReview", () => {
    test("is empty on the Codex host", () => {
        expect(genPlanIndependentReview(context("codex"))).toBe("");
    });

    test("records null when the user declines", () => {
        expect(FLAT).toMatch(/In the same question, explain that the reviewer gets a structured summary .*can inspect the repository read-only.*usually takes 2–5 minutes.*If they decline/);
        expect(FLAT).toContain("If they decline, set `independentReviewEvidence` to `null` and continue to Phase 4.");
    });

    test("preserves user quotes and runs Codex read-only with separate cleanup", () => {
        expect(FLAT).toContain("the key answers with relevant verbatim user quotes");
        expect(OUTPUT).toContain("> " + FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> "));
        expect(OUTPUT).toContain("(`timeout: 360000`)");
        expect(FLAT).toContain("set `PROMPT_FILE` to the same path in a separate Bash call");
    });

    test.each(["plan", "plan-design-review", "design-consultation", "design-review"])("%s probes only when enabled", (skillName) => {
        const dir = mkdtempSync(join(tmpdir(), "parax-voice-setting-"));
        try {
            const output = skillName === "plan" ? OUTPUT : genDesignOutsideVoices({...context("claude"), skillName});
            const command = [...output.matchAll(/```bash\n([\s\S]*?)```/g)].find((match) => match[1]!.includes("get codex_reviews"))![1]!;
            const log = join(dir, "calls");
            writeFileSync(join(dir, "codex"), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALLS"\necho "codex-cli 1.0.0"\n', {mode: 0o755});
            const env = {HOME: dir, PATH: `${dir}:${process.env.PATH}`, PARAX_ROOT: join(import.meta.dir, ".."), PARAX_STATE_ROOT: dir,
                CODEX_HOME: dir, CODEX_API_KEY: "fixture", CALLS: log};
            for (const stored of ['{"codex_reviews":"disabled"}', "{broken", '{"codex_reviews":"enabled"}']) {
                writeFileSync(join(dir, "config.json"), stored);
                const result = Bun.spawnSync(["bash", "-c", command], {env, cwd: dir});
                if (stored === "{broken" && skillName !== "plan") {
                    expect(result.exitCode, result.stderr.toString()).not.toBe(0);
                } else {
                    expect(result.exitCode, result.stderr.toString()).toBe(0);
                }
                if (stored.includes("enabled")) {
                    expect(JSON.parse(result.stdout.toString()).exitCode).toBe(0);
                    expect(readFileSync(log, "utf8").trim()).toBe("--version");
                } else {
                    expect(existsSync(log)).toBe(false);
                    if (stored.includes("disabled")) {
                        expect(result.stdout.toString().trim()).toBe("CODEX_DISABLED");
                    } else {
                        expect(result.stderr.toString()).toContain("not valid JSON");
                    }
                }
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("sends the complete prompt through the adapter and preserves its terminal result", () => {
        for (const status of [0, 3]) {
            const dir = mkdtempSync(join(tmpdir(), "parax-independent-review-"));
            try {
                const repo = join(dir, "repo");
                const cwd = join(repo, "src");
                mkdirSync(cwd, {recursive: true});
                const prompt = join(dir, "prompt.md");
                const env = {PATH: `${dir}:${process.env.PATH}`, HOME: dir, TMPDIR: dir, CODEX_HOME: dir, CODEX_API_KEY: "fixture",
                    PARAX_ROOT: join(import.meta.dir, ".."), PARAX_STATE_ROOT: dir, PROMPT_FILE: prompt};
                expect(Bun.spawnSync(["git", "init", "-q"], {cwd: repo, env}).exitCode).toBe(0);
                writeFileSync(join(dir, "codex"), `#!/bin/sh
if [ "$1" = --version ]; then echo 'codex-cli 1.0.0'; exit 0; fi
printf '%s\\n' "$@" > "$PROMPT_FILE.args"
cat > "$PROMPT_FILE.input"
echo '{"type":"item.completed","item":{"type":"agent_message","text":"Review body"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":2}}'
echo 'fixture diagnostic' >&2
exit ${status}
`, {mode: 0o755});
                writeFileSync(prompt, "Review this Plan.\nKeep both lines.\n");
                const child = Bun.spawnSync(["bash", "-c", run], {cwd, env});
                expect(child.exitCode).toBe(status === 0 ? 0 : 1);
                expect(JSON.parse(child.stdout.toString())).toMatchObject({status: status === 0 ? "ok" : "failed",
                    exit_code: status, agent_text: "Review body", stderr_tail: "fixture diagnostic"});
                expect(readFileSync(`${prompt}.input`, "utf8")).toBe(readFileSync(prompt, "utf8"));
                expect(readFileSync(`${prompt}.args`, "utf8").trim().split("\n")).toEqual(["exec", "-", "-C", realpathSync(repo),
                    "-s", "read-only", "-c", 'model_reasoning_effort="high"', "-c", 'web_search="cached"', "--json"]);
                expect(Bun.spawnSync(["bash", "-c", cleanup], {cwd, env}).exitCode).toBe(0);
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
        const env = {PATH: process.env.PATH ?? "", HOME: dir, TMPDIR: dir, PROMPT_FILE: prompt};
        const options = {cwd: dir, env, stdout: "pipe", stderr: "pipe"} as const;
        try {
            expect(Bun.spawnSync(["git", "init", "-q"], options).exitCode).toBe(0);
            const missing = Bun.spawnSync(["bash", "-c", `codex() { echo 'Reviewer invoked'; }\n${run}`], options);
            expect(missing.exitCode).not.toBe(0);
            expect(missing.stdout.toString()).toBe("");
            expect(missing.stderr.toString()).toContain(prompt);

            writeFileSync(prompt, "Review this Plan.");
            const after = Bun.spawnSync(["bash", "-c", cleanup], options);
            expect(after.exitCode).not.toBe(0);
            expect(after.stderr.toString()).toContain(`${prompt}.err`);
            expect(existsSync(prompt)).toBe(false);

            writeFileSync(prompt, "Review this Plan.");
            writeFileSync(`${prompt}.err`, "warning");
            const removal = Bun.spawnSync(["bash", "-c", `rm() { echo 'Removal failed' >&2; return 7; }\n${cleanup}`], options);
            expect(removal.exitCode).toBe(7);
            expect(removal.stdout.toString()).toBe("warning");
            expect(removal.stderr.toString()).toContain("Removal failed");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("asks for four answers including what to build first and what to defer", () => {
        expect(FLAT).toContain("the strongest interpretation of the requirement, the most important missed evidence, the confirmed premise it challenges and what evidence would validate that challenge (or `none` if it challenges no premise), and what to build first, what to defer, and how that changes the approach comparison.");
    });

    test("falls back to a fresh Claude on any Codex failure and then to null", () => {
        expect(FLAT).toContain("Report the actual preparation or execution error before switching reviewers.");
        expect(FLAT).toContain("its call fails, times out, or returns no usable text, dispatch one fresh Claude subagent with the Agent tool");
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
        expect(FLAT).toContain("Record the review and the user's decision in `independentReviewEvidence`");
        expect(OUTPUT).toContain("never treat the reviewer's opinion as the user's decision.");
    });
});
