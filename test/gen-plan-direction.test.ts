/**
 * @fileoverview 验证方向产物语义示例、宿主复核和归档确认
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {BuildContext} from "../scripts/resolvers";
import {genPlanDirection} from "../scripts/resolvers/gen-plan-direction.ts";

const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/"};
const PLAN_REF = "parax-plan://acme-widget/acme-widget--main-plan-20260824-120000.md";

/**
 * 用模拟命令执行方向规则里含指定命令的 Bash 块
 * @param marker 用来找到 Bash 块的命令片段
 * @param stubs 模拟命令的文件名和脚本内容，脚本可以把调用参数写进 CALLS 指向的文件
 * @param check 拿到执行结果和临时目录后的检查
 */
function runDirectionBlock(
    marker: string,
    stubs: Record<string, string>,
    check: (result: {status: number; stdout: string; stderr: string; calls: string[][]}, dir: string) => void,
): void {
    const block = [...genPlanDirection(ctx).matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1]!)
        .find((value) => value.includes(marker))!;
    const dir = mkdtempSync(join(tmpdir(), "parax-direction-block with spaces-"));
    try {
        mkdirSync(join(dir, "bin"));
        for (const [name, body] of Object.entries(stubs)) {
            writeFileSync(join(dir, "bin", name), body);
        }
        writeFileSync(join(dir, "input.json"), "{}\n");
        const calls = join(dir, "calls.txt");
        const child = Bun.spawnSync(["bash", "-c", block], {
            cwd: dir,
            env: {
                PATH: process.env.PATH ?? "",
                HOME: dir,
                TMPDIR: dir,
                PARAX_ROOT: dir,
                CALLS: calls,
                PLAN_FILE: PLAN_REF,
                PLAN_DIRECTION_INPUT: join(dir, "input.json"),
                SPEC_REVIEW_INPUT: join(dir, "input.json"),
            },
            stdout: "pipe",
            stderr: "pipe",
        });
        check({
            status: child.exitCode ?? -1,
            stdout: child.stdout.toString(),
            stderr: child.stderr.toString(),
            calls: existsSync(calls)
                ? readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[])
                : [],
        }, dir);
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

// 模拟命令开头用来记录调用参数的一行
const RECORD = "await Bun.write(process.env.CALLS!, `${existsSync(process.env.CALLS!) ? readFileSync(process.env.CALLS!, \"utf8\") : \"\"}${JSON.stringify(process.argv.slice(2))}\\n`);\n";
// 模拟命令需要的文件读取函数
const RECORD_IMPORTS = "import {existsSync, readFileSync} from \"node:fs\";\n";

describe("gen-plan-direction", () => {

    test("writes and reads the generated direction example through the CLI", () => {
        const output = genPlanDirection(ctx);
        const dir = mkdtempSync(join(tmpdir(), "parax-direction-example-"));
        try {
            const options = {cwd: dir, env: {PATH: process.env.PATH, HOME: dir, TMPDIR: dir}, encoding: "utf8"} as const;
            execFileSync("git", ["init", "-q", "-b", "main"], options);
            execFileSync("git", ["remote", "add", "origin", "https://example.com/acme/widget.git"], options);
            const cli = join(import.meta.dir, "../bin/parax-plan-direction.ts");
            const input = join(dir, "input.json");
            writeFileSync(input, output.match(/```json\n([\s\S]*?)\n```/)![1]!);
            const receipt = execFileSync(process.execPath, [cli, "write", input], options).trim();
            expect(receipt).toStartWith("PLAN_DIRECTION=");
            const body = execFileSync(process.execPath, [cli, "read", receipt.slice("PLAN_DIRECTION=".length)], options);
            expect(body).toContain("Branch: main | Mode: EXPANSION");
            expect(body).toContain("| 1 | ... | M | ACCEPTED | ... |");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
        expect(output).toContain("Supply exactly these five fields in any order:");
        expect(output).toContain("This statistic never includes `via`.");
        expect(output).toContain("Accepted and Deferred lists are derived from `scopeDecisions`");
        expect(output.replace(/\s+/g, " ")).toContain("`featureName`, `featureSlug`, every `proposal` and `reasoning`, and every reviewer concern are each one non-empty line; `tenXCheck` and a non-null `platonicIdeal` are non-empty and contain no Markdown headings.");
    });
    test("only expansion modes enter the direction section after proposal decisions", () => {
        const output = genPlanDirection(ctx).replace(/\s+/g, " ");
        expect(output).toContain("Run this section only in `SCOPE_EXPANSION` or `SELECTIVE_EXPANSION`, after the user has decided which expansion proposals to accept, defer, or skip.");
        expect(output).toContain("`HOLD_SCOPE` and `SCOPE_REDUCTION` never create, update, read, or archive a Plan Direction during this phase.");
    });
    test("history instructions read a supplied direction ID directly and use latest only for discovery", () => {
        const output = genPlanDirection(ctx).replace(/\s+/g, " ");
        expect(output).toMatch(/by ID.*including.*PLAN_DIRECTION_ARCHIVED.*read <id>.*directly/);
        expect(output).toMatch(/no ID.*latest.*PLAN_DIRECTION=<id>.*read <id>.*PLAN_DIRECTION=none.*continue without a direction document/);
    });
    test("the generated write block uses the returned direction ID and preserves failed input", () => {
        expect(genPlanDirection(ctx).replace(/\s+/g, " ")).toContain("If a Plan Direction query, archive, write, or strict read fails, report the actual error and stop steps that depend on that result. Keep existing inputs and diagnostics.");
        const body = "# Plan Direction: Cache\n\nCache repeated reads.\n";
        runDirectionBlock('parax-plan-direction.ts" write', {
            "parax-plan-direction.ts": `${RECORD_IMPORTS}${RECORD}if (process.argv[2] === "write") {
    process.stdout.write("PLAN_DIRECTION=direction-1\\n");
} else if (process.argv[2] === "read") {
    process.stdout.write(${JSON.stringify(body)});
}
`,
        }, (result, dir) => {
            expect(result.status, result.stderr).toBe(0);
            expect(result.calls).toEqual([
                ["write", join(dir, "input.json")],
                ["read", "direction-1"],
            ]);
            expect(result.stdout).toContain(body);
        });
        for (const failurePoint of ["write", "read"]) {
            runDirectionBlock('parax-plan-direction.ts" write', {
                "parax-plan-direction.ts": `${RECORD_IMPORTS}${RECORD}if (process.argv[2] === "write") {
    process.stdout.write("PLAN_DIRECTION=direction-1\\n");
}
if (process.argv[2] === "${failurePoint}") {
    process.stderr.write("direction readback failed");
    process.exit(7);
}
`,
            }, (result, dir) => {
                expect(result.status).toBe(7);
                expect(result.stderr).toContain("direction readback failed");
                expect(result.calls.map((call) => call[0]))
                    .toEqual(failurePoint === "write" ? ["write"] : ["write", "read"]);
                expect(existsSync(join(dir, "input.json"))).toBe(true);
            });
        }
    });

    test("the generated statistics block keeps the input and continues when the write fails", () => {
        expect(genPlanDirection(ctx).replace(/\s+/g, " ")).toContain("keep the input, and continue without automatically retrying the write.");
        runDirectionBlock('parax-spec-review.ts" write plan-review', {
            "parax-spec-review.ts": `${RECORD_IMPORTS}${RECORD}process.stderr.write("ledger locked");
process.exit(4);
`,
        }, (result, dir) => {
            expect(result.status).toBe(0);
            expect(result.calls).toEqual([["write", "plan-review", PLAN_REF, join(dir, "input.json")]]);
            expect(result.stderr).toContain("Spec Review metrics unavailable: ledger locked");
            expect(result.stderr).toContain("Spec Review metrics exit: 4");
            expect(existsSync(join(dir, "input.json"))).toBe(true);
        });
    });

    test("the generated statistics block removes the input after a successful write", () => {
        runDirectionBlock('parax-spec-review.ts" write plan-review', {
            "parax-spec-review.ts": `${RECORD_IMPORTS}${RECORD}process.stdout.write("recorded");
`,
        }, (result, dir) => {
            expect(result.status).toBe(0);
            expect(result.calls).toEqual([["write", "plan-review", PLAN_REF, join(dir, "input.json")]]);
            expect(result.stdout).toContain("recorded");
            expect(existsSync(join(dir, "input.json"))).toBe(false);
        });
    });

    test("a successful statistics write reports a cleanup failure separately", () => {
        runDirectionBlock('parax-spec-review.ts" write plan-review', {
            "parax-spec-review.ts": `import {mkdirSync, unlinkSync} from "node:fs";
unlinkSync("input.json");
mkdirSync("input.json");
process.stdout.write("recorded");
`,
        }, (result, dir) => {
            expect(result.status).toBe(0);
            expect(result.stdout).toContain("recorded");
            expect(result.stderr).toContain(`Spec Review metrics saved; input cleanup failed: ${join(dir, "input.json")}`);
            expect(result.stderr).not.toContain("Spec Review metrics unavailable");
        });
    });

    test("keeps archive approval and bounded review", () => {
        const output = genPlanDirection(ctx);
        expect(output).toContain('parax-plan-direction.ts" archive-candidates');
        expect(output).toContain("only after the user explicitly");
        expect(output).toContain("Never archive automatically");
        expect(output).toContain("at most three review rounds");
        expect(output).toContain("two consecutive rounds");
        expect(output).toContain("write plan-review");
    });
    test("all hosts run the same spec review with a fresh-context reviewer", () => {
        const claude = genPlanDirection({...ctx, hostName: "claude"}).replace(/\s+/g, " ");
        const codex = genPlanDirection({...ctx, hostName: "codex"}).replace(/\s+/g, " ");
        expect(claude).toContain("dispatch one fresh Claude with the Agent tool");
        expect(codex).toContain("dispatch one reviewer with `spawn_agent`: pass the review prompt as `message` and set `fork_turns: \"none\"` so it starts with a fresh context, then collect its terminal result with `wait_agent`");
        expect(codex).not.toContain("Agent tool");
        expect(codex).not.toContain("Write tool");
        const agy = genPlanDirection({...ctx, hostName: "agy"}).replace(/\s+/g, " ");
        expect(agy).toContain("`invoke_subagent`");
        expect(agy).toContain("fresh context");
        expect(agy).toContain("read-only");
        expect(agy).toContain("`send_message`");
        expect(agy).toContain("terminal result");
        expect(agy).toContain("wait timeout");
        expect(agy).not.toMatch(/Agent tool|spawn_agent|wait_agent/);
        for (const [output, ask] of [[claude, "AskUserQuestion"], [codex, "request_user_input or the preamble fallback"], [agy, "ask_question"]] as const) {
            expect(output).toContain("the host's file editor");
            expect(output).toContain("This write is best-effort");
            expect(output).toContain("check completeness, consistency, clarity, scope, and implementability");
            expect(output).toContain("For each dimension, ask for `PASS` or numbered issues with a specific correction.");
            expect(output).toContain(`Ask the user about each new scope or direction change through one ${ask} per issue.`);
            expect(output).toContain(`Present each candidate and its reasons through a separate ${ask}.`);
            expect(output).toContain("A failed, timed-out, unavailable, or empty reviewer response does not block Plan Review: show `Spec Review unavailable`");
            expect(output).toMatch(/no accepted correction changes the document.*two consecutive rounds report the same unresolved issue.*third round.*remaining issues in `reviewerConcerns`.*strictly read the returned direction ID.*Dispatch another reviewer only if the loop continues/);
            expect(output).toContain("keep the last strictly read Plan Direction and the results of the usable rounds so far");
            expect(output).toContain("Keep usable findings even when a round has no score.");
            expect(output).toContain("Use the most recent integer score from 1 to 10 for `quality_score`. If none was given, skip the statistic.");
            expect(output).toContain("If staging fails, report the error and tell the user that no statistic was written.");
            expect(output).toContain("If any required metric is unknown, skip the statistic without asking for another review.");
            expect(output).toContain("Show the reviewer's full output only when the user asks for it.");
            expect(output).toContain('parax-spec-review.ts" write plan-review');
        }
    });
});
