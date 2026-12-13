/**
 * @fileoverview 验证 /plan 可选独立复核的两条路径和结果处理
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import type {BuildContext} from "../scripts/resolvers";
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
const cleanup = blocks.find((value) => value.includes('rm -f -- "$PROMPT_FILE"'))!;

describe("genPlanIndependentReview", () => {
    test.each([["codex", "Claude", "spawn_agent"], ["agy", "Codex", "invoke_subagent"]] as const)("%s offers %s then a native fallback", (host, agent, tool) => {
        const output = genPlanIndependentReview(context(host));
        expect(output).toContain(`parax-agent.ts" --host ${host} preflight`);
        expect(output).toContain(`parax-agent.ts" --host ${host} run review high`);
        expect(output).toContain(`SECOND OPINION (${agent}):`);
        expect(output).toContain(tool);
        expect(output).toContain(host === "agy" ? "ask_question" : "request_user_input");
    });

    test("records null when the user declines", () => {
        expect(FLAT).toMatch(/In the same question, explain that the reviewer gets a structured summary .*can inspect the repository read-only.*usually takes 2–5 minutes.*If they decline/);
        expect(FLAT).toContain("If they decline, set `independentReviewEvidence` to `null` and continue to Phase 4.");
    });

    test("preserves user quotes and runs Codex read-only with separate cleanup", () => {
        expect(FLAT).toContain("the key answers with relevant verbatim user quotes");
        expect(OUTPUT).toContain("> " + FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> "));
        expect(OUTPUT).toContain("(`timeout: 360000`)");
        expect(OUTPUT).not.toContain("$PROMPT_FILE.err");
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
            /**
             * 设置外审偏好并执行生成的探测命令
             * @param value 外审开关
             */
            function probe(value: string) {
                const set = Bun.spawnSync([process.execPath, join(env.PARAX_ROOT, "bin/parax-config.ts"), "set", "codex_reviews", value], {env});
                expect(set.exitCode, set.stderr.toString()).toBe(0);
                const result = Bun.spawnSync(["bash", "-c", command], {env, cwd: dir});
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                return result.stdout.toString();
            }
            expect(probe("disabled").trim()).toBe(skillName === "plan" ? "CODEX_DISABLED" : "REVIEWS_DISABLED");
            expect(existsSync(log)).toBe(false);
            writeFileSync(join(dir, "account.db"), "broken");
            const broken = Bun.spawnSync(["bash", "-c", command], {env, cwd: dir});
            expect(broken.exitCode).toBe(1);
            expect(broken.stdout.toString()).toBe("");
            expect(broken.stderr.toString()).toContain("file is not a database");
            expect(existsSync(log)).toBe(false);
            rmSync(join(dir, "account.db"));
            expect(JSON.parse(probe("enabled")).exitCode).toBe(0);
            expect(readFileSync(log, "utf8").trim()).toBe("--version");
            const unavailable = Bun.spawnSync(["bash", "-c", command], {
                cwd: dir, env: {...env, CODEX_API_KEY: "", OPENAI_API_KEY: ""},
            });
            expect(unavailable.exitCode).toBe(2);
            expect(JSON.parse(unavailable.stdout.toString())).toMatchObject({available: false, exitCode: 2});
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("runs the adapter only with a readable prompt and preserves its terminal result", () => {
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
printf '%s\\n' "$@" > "$PROMPT_FILE.args"
if [ "$1" = --version ]; then
    echo 'codex-cli 1.0.0'
    exit 0
fi
cat > "$PROMPT_FILE.input"
echo '{"type":"item.completed","item":{"type":"agent_message","text":"Review body"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":2}}'
echo 'fixture diagnostic' >&2
exit "$REVIEW_EXIT"
`, {mode: 0o755});
            const missing = Bun.spawnSync(["bash", "-c", run], {cwd, env});
            expect(missing.exitCode).not.toBe(0);
            expect(missing.stdout.toString()).toBe("");
            expect(missing.stderr.toString()).toContain(prompt);
            expect(existsSync(`${prompt}.args`)).toBe(false);

            for (const status of [0, 3]) {
                writeFileSync(prompt, "Review this Plan.\nKeep both lines.\n");
                const child = Bun.spawnSync(["bash", "-c", run], {cwd, env: {...env, REVIEW_EXIT: String(status)}});
                expect(child.exitCode).toBe(status === 0 ? 0 : 1);
                expect(JSON.parse(child.stdout.toString())).toMatchObject({status: status === 0 ? "ok" : "failed",
                    exit_code: status, agent_text: "Review body", stderr_tail: "fixture diagnostic"});
                expect(readFileSync(`${prompt}.input`, "utf8")).toBe(readFileSync(prompt, "utf8"));
                expect(readFileSync(`${prompt}.args`, "utf8").trim().split("\n")).toEqual(["exec", "-", "-C", realpathSync(repo),
                    "-s", "read-only", "-c", 'web_search="cached"', "--json", "-c", 'model_reasoning_effort="high"']);
                expect(existsSync(`${prompt}.err`)).toBe(false);
                expect(Bun.spawnSync(["bash", "-c", cleanup], {cwd, env}).exitCode).toBe(0);
                expect(existsSync(prompt)).toBe(false);
            }
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("returns the original cleanup error", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-review-cleanup-"));
        try {
            const prompt = join(dir, "prompt.md");
            writeFileSync(prompt, "Review this Plan.");
            const removal = Bun.spawnSync(["bash", "-c", `rm() { echo 'Removal failed' >&2; return 7; }\n${cleanup}`], {
                cwd: dir, env: {PROMPT_FILE: prompt},
            });
            expect(removal.exitCode).toBe(7);
            expect(removal.stdout.toString()).toBe("");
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
        expect(FLAT).toContain("Keep a usable Codex result even if cleanup fails.");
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
