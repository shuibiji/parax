/**
 * @fileoverview 验证代码对抗复核的有效差异、来源数和降级规则
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {delimiter, join} from "node:path";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {genReviewAdversarialStep} from "../scripts/resolvers/gen-review-adversarial-step.ts";
import {LEGACY_AGENT_LEVEL} from "./helpers/test-contract-patterns.ts";

describe("gen-review-adversarial-step", () => {

    test("keeps an empty diff outside the full review override", () => {
        const output = genReviewAdversarialStep();
        expect(output).toContain("no-diff` remains unforceable");
    });
    test("counts model sources rather than repeated passes", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("Pass 2 and Pass 3 are the same Codex source and cannot confirm each other.");
        expect(output).toContain("If no pass produced usable review evidence, do NOT persist");
        expect(output).toContain("With one usable source both consensus counts are zero.");
    });

    test("limits the probe, shared prompt and external supplement to authorized paths", () => {
        const output = genReviewAdversarialStep();
        expect(output.split("```bash")[0]).toContain("only for a repository-wide target");
        expect(output.split("### Shared review material")[1]!.split("### Pass 1")[0]).toContain("exact authorized paths");
        expect(output.split("### Pass 2:")[1]!).toContain("only within that read scope");
        expect(output.split("### Pass 3")[1]!).toContain("requires repository-wide read permission");
    });

    test("reads the external switch and availability before any pass", () => {
        const output = genReviewAdversarialStep();
        const switchIndex = output.indexOf('parax-config.ts" get external_reviews');
        const probe = output.indexOf('parax-agent.ts" --host claude preflight');
        const passIndex = output.indexOf("### Pass 1");
        expect(switchIndex).toBeGreaterThanOrEqual(0);
        expect(probe).toBeGreaterThan(switchIndex);
        expect(passIndex).toBeGreaterThan(probe);
    });

    test("both reviewers read the same material without the primary review or each other's output", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(genReviewAdversarialStep()).toContain(FILESYSTEM_BOUNDARY);
        expect(output).toContain("The material carries no primary-review or checklist conclusions and no other reviewer's output.");
        expect(output).toContain("The external adversarial pass reads the complete diff with `git diff --no-ext-diff --no-textconv \"$DIFF_BASE\"` and each untracked file in full, including tests and fixtures.");
        expect(output).toContain("Read untracked source files in full");
        expect(output).not.toContain("Contextual Review Context");
    });

    test.each(["claude", "codex", "agy"])("%s supplies a private patch for managed and shell-free Pass 2 reviews", (host) => {
        const output = genReviewAdversarialStep(host);
        expect(output).toContain("If the host supports a 360000ms foreground timeout, use it.");
        expect(output.includes("If the host supports a 600000ms foreground timeout, use it.")).toBe(host !== "codex");
        const pass = output.indexOf("### Pass 2");
        expect(pass).toBeGreaterThan(0);
        const second = output.slice(pass).split(/### Pass 3|### Cross-model synthesis/)[0]!.replace(/\s+/g, " ");
        expect(output.slice(0, pass)).toContain("For Pass 1, use the repository's test and fixture conventions");
        expect(output.slice(0, pass)).toContain("Tests and fixtures (summary only)");
        expect(output.slice(0, pass)).not.toContain("append the full tracked patch");
        expect(second).toContain("Every managed target, including Codex, must review without running commands.");
        expect(second).toContain("For a direct call, use this private copy only when `REVIEW_AGENT` is `claude` or `agy`.");
        expect(second).toContain("replace command instructions with evidence from the parent");
        expect(second).toContain("append the full tracked patch, untracked inventory and link text");
        expect(second).toContain("For managed reviews, include the full contents of authorized untracked regular files, including tests and fixtures.");
        expect(second).toContain("For direct calls, give the reviewer only authorized paths to read untracked regular files in full.");
        expect(second).toContain("Never give this supplement to Pass 1.");
        expect(second).toContain("Managed single-stage (review and ship): when external review is available and the prompt was saved");
        expect(second).toContain("`reviewPath` with current events in `receiptPath`");
        expect(second).toContain("For every managed target, point to the private copy with the patch.");
        expect(second).toContain('For ship, omit `checkpoint` (including `kind:"qa"`) and `body`');
        expect(second).toContain("exit to release the slot");
        const [managed, direct] = second.split("Outside managed single-stage:");
        expect(managed).toContain("extract the actual answer from the parent's `reviewLog` using the target's native output format");
        expect(managed).toContain("The parent handles blocked runs and recovery. A failed or empty run supplies no new `reviewLog`.");
        expect(managed).toContain("report only the diagnostic in that answer");
        expect(direct).toContain("For an unusable result, report the actual exit status and the returned reason or relevant diagnostic, using stderr if no JSON was returned.");
        expect(managed).toContain("Never repeat the call.");
        expect(managed).toContain("Remove the private copy only after consuming the log and recording the result.");
        expect(direct).toContain("Remove the private copy after recording the result.");
        expect(output).not.toMatch(/\bBash\b/);
    });

    test("asks for production failure modes and a closing Recommendation from both adversarial reviewers", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("edge cases, race conditions, security holes, resource leaks, failure paths, silent data corruption, logic that silently produces wrong results, error handling that swallows failures, and untrusted input used as trusted.");
        expect(output).toContain("Each adversarial reviewer ends with ONE line: `Recommendation: <action> because <specific finding or no-fix rationale>`.");
    });

    test("routes Claude FIXABLE findings to Fix-First and shows external output verbatim as information", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("FIXABLE findings flow into the same Fix-First pipeline as the structured review; INVESTIGATE findings are informational.");
        expect(output).toContain("Present usable output verbatim under `<AGENT> ADVERSARIAL REVIEW:`; it is informational.");
    });

    test("keeps the structured check independent of missing or unreadable shared material", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("If the current material could not be written or read, mark only the affected pass as failed; do not use older material. Pass 3 still follows its own conditions.");
    });

    test("runtime unavailability overrides the earlier probe for a required structured pass", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("If Pass 2 returned `auth_failed` or `unavailable`, do not invoke Codex again; record `gate: informational` when Pass 3 was required.");
    });

    test("rechecks a P1 fix after authorized Ship tests", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("Apply the P1 gate rules below to both P0 and P1 findings, keeping each finding's reported priority.");
        expect(output).toContain("A) Investigate and fix now (recommended) B) Continue — the review still completes");
        expect(output).toContain("Select A: fix the authorized findings. In Ship, run the authorized tests needed to verify the repair. Then re-run the structured check and use its result for the gate.");
    });

    test("synthesizes by source: confirmed first, disagreements listed, single-source findings by their own rule", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("The same finding raised by both → **CONFIRMED**; give it priority in Fix-First.");
        expect(output).toContain("Opposite judgments of the same point → **DISAGREE**; list both views.");
        expect(output).toContain("A finding raised by only one source follows that source's rule: Claude FIXABLE findings enter Fix-First; Claude INVESTIGATE findings and Pass 2 findings stay informational; Pass 3 findings follow the P1 gate above.");
        expect(output).toContain("Carry existing decisions into Fix-First. Agreement does not authorize a fix or reopen a decision to continue.");
        expect(output).toContain("A finding raised by more than one of the primary review, the Claude subagent, and the external reviewer is high confidence; give it priority.");
        expect(output).toContain("The two consensus counts still compare only the Claude subagent and the external reviewer.");
        expect(output).not.toContain("Unresolved adversarial findings block APPROVE");
    });

    test("records the gate from the structured check, availability and diff size", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("GATE: \"pass\" or \"fail\" when Pass 3 completed, using `has_p1` (true: fail for P0 or P1; false: pass); \"informational\" when Pass 3 was required but external review was disabled, Codex was unavailable, or Pass 3 failed; \"skipped\" when `baseState` is `resolved` or `worktree-only`, `diffLines < 200`, and the user did not request it.");
        expect(output).toContain("SOURCE records only the model sources that returned a usable result; failed attempts are reported but are not sources.");
    });
});

// 假 Codex 的输出或运行场景，以及对应的状态行
const structuredReviewCases = [
    ["- [P1] Unchecked input in parser.ts:12", "STRUCTURED_REVIEW: ok | has_p1: true"],
    ["P1: Unchecked input", "STRUCTURED_REVIEW: ok | has_p1: true"],
    ["- [P0] Missing validation", "STRUCTURED_REVIEW: ok | has_p1: true"],
    ["- P0: Missing validation", "STRUCTURED_REVIEW: ok | has_p1: true"],
    ["[P2] Minor issue", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["P2: Minor issue", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["fooP1: Identifier", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["APP0: Identifier", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["clean", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["known-root", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["empty", "STRUCTURED_REVIEW: failed | exit: 0"],
    ["fail", "STRUCTURED_REVIEW: failed | exit: 1"],
] as const;

/**
 * 用假 codex 执行生成的结构化检查命令
 * @param mode 仓库启动场景或假 codex 的输出方式
 * @param timeoutTools 是否使用系统超时工具
 * @param baseRef 探测交给结构化检查的引用
 * @param model 预检返回的手选模型
 * @param effort 预检返回的手选档位
 */
function runStructuredReview(
    mode: (typeof structuredReviewCases)[number][0] | "hang" | "not-a-repo",
    timeoutTools: "system" | "none" = "system",
    baseRef = "main",
    model = "",
    effort = "",
): {stdout: string; args: string[]} {
    const root = mkdtempSync(join(tmpdir(), "parax-structured-review-"));
    try {
        const repo = join(root, "repo");
        const home = join(root, "home");
        const fakeBin = join(root, "bin");
        const argsFile = join(root, "codex-args.txt");
        const watchSleep = mode === "clean" && timeoutTools === "none";
        const sleepPid = join(root, "sleep.pid");
        mkdirSync(repo);
        mkdirSync(home);
        mkdirSync(join(home, "tmp"));
        mkdirSync(fakeBin);
        if (watchSleep) {
            writeFileSync(join(fakeBin, "sleep"), `#!/bin/sh\necho $$ > "${sleepPid}"\nexec "${root}/tools/sleep" "$@"\n`, {mode: 0o755});
        }
        const codexBin = mode === "known-root" ? join(home, ".codex/bin") : fakeBin;
        mkdirSync(codexBin, {recursive: true});
        writeFileSync(join(codexBin, "codex"), [
            "#!/usr/bin/env bash",
            `printf '%s\\0' "$@" > "${argsFile}"`,
            // 等计时进程登记 PID 后再让假 Codex 退出
            watchSleep ? `while [[ ! -s "${sleepPid}" ]]; do "${root}/tools/sleep" 0.01; done` : "",
            'case "$FAKE_CODEX_MODE" in',
            "  known-root) test \"$PWD\" = \"$EXPECTED_REPO\" || exit 9; echo 'No blocking findings.' ;;",
            "  clean) printf '%s' 'No blocking findings.' ;;",
            "  empty) ;;",
            '  fail) printf "%s" "Partial output"; for i in {1..23}; do echo "error $i" >&2; done; exit 1 ;;',
            "  hang) trap 'exit 1' TERM; while sleep 0.1; do :; done ;;",
            '  *) printf "%s\\n" "$FAKE_CODEX_MODE" ;;',
            "esac",
            "",
        ].join("\n"), {mode: 0o755});
        const env: NodeJS.ProcessEnv = {
            ...process.env,
            HOME: home,
            TMPDIR: join(home, "tmp"),
            PARAX_STATE_ROOT: join(home, ".parax"),
            PATH: timeoutTools === "system" && mode !== "known-root" ? `${fakeBin}${delimiter}${process.env["PATH"] ?? ""}` : `${fakeBin}${delimiter}${toolBin(root)}`,
            FAKE_CODEX_MODE: mode,
            _REPO_ROOT: mode === "known-root" ? repo : "",
            EXPECTED_REPO: repo,
            DIFF_BASE_REF: baseRef,
            REVIEW_AGENT: "codex",
            REVIEW_MODEL: model,
            REVIEW_EFFORT: effort,
        };
        for (const key of Object.keys(env)) {
            if (key.startsWith("GIT_")) {
                delete env[key];
            }
        }
        const init = spawnSync("git", ["init", "-q", "-b", "main"], {cwd: repo, env, encoding: "utf8"});
        expect(init.status, init.stderr).toBe(0);
        const output = genReviewAdversarialStep();
        const block = output.slice(output.indexOf("### Pass 3")).match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replace("_review_limit=540", "_review_limit=1");
        env.GIT_CEILING_DIRECTORIES = root;
        const cwd = mode === "not-a-repo" || mode === "known-root" ? home : repo;
        const result = spawnSync("bash", ["-c", script], {cwd, env, encoding: "utf8", timeout: 20000});
        expect(result.status, result.stderr).toBe(mode === "not-a-repo" ? 1 : 0);
        if (watchSleep) {
            const pid = Number(readFileSync(sleepPid, "utf8"));
            expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({code: "ESRCH"}));
        }
        if (mode === "fail") {
            expect(readdirSync(join(home, ".parax", "tmp"))).toEqual([]);
        }
        return {stdout: result.stdout, args: existsSync(argsFile) ? readFileSync(argsFile, "utf8").split("\0").slice(0, -1) : []};
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
}

/**
 * 建一个只放结构化检查所需工具、不含超时工具的目录
 * @param root 本次测试的临时目录
 */
function toolBin(root: string): string {
    const dir = join(root, "tools");
    mkdirSync(dir);
    for (const tool of ["bash", "sleep", "git", "mkdir", "mktemp", "cat", "grep", "tail", "rm"]) {
        const path = spawnSync("bash", ["-c", `command -v ${tool}`], {encoding: "utf8"}).stdout.trim();
        symlinkSync(path, join(dir, tool));
    }
    return dir;
}

test("reports failed startup without invoking Codex outside a repository", () => {
    const {stdout, args} = runStructuredReview("not-a-repo");
    expect(stdout.trim()).toBe("STRUCTURED_REVIEW: failed | exit: 1");
    expect(args).toEqual([]);
});

test.each(["none", "system"] as const)("stops a hung review at the deadline with %s timeout tools", (timeoutTools) => {
    const {stdout, args} = runStructuredReview("hang", timeoutTools);
    expect(stdout.split("\n")).toContain("STRUCTURED_REVIEW: failed | exit: 124");
    expect(args).toEqual(["review", "--base", "main", "-c", 'web_search="cached"', "-c", 'sandbox_mode="read-only"']);
});

test.each(structuredReviewCases)("runs the generated structured review against the base branch with fake codex output %s", (mode, status) => {
    const {stdout, args} = runStructuredReview(mode, mode === "clean" ? "none" : "system");
    expect(stdout.split("\n")).toContain(status);
    if (mode === "fail") {
        expect(stdout.trim().split("\n")).toEqual(["Partial output", status, ...Array.from({length: 20}, (_, i) => `error ${i + 4}`)]);
    } else if (mode !== "empty") {
        expect(stdout.split("\n")[0]).toBe(mode === "clean" || mode === "known-root" ? "No blocking findings." : mode);
    }
    expect(args).toEqual(["review", "--base", "main", "-c", 'web_search="cached"', "-c", 'sandbox_mode="read-only"']);
});

test.each([
    ["0/0", "", "", []],
    ["1/0", 'model "a"\\b', "", ["-c", 'model="model \\"a\\"\\\\b"']],
    ["0/1", "", "low", ["-c", 'model_reasoning_effort="low"']],
    ["1/1", "selected", "xhigh", ["-c", 'model="selected"', "-c", 'model_reasoning_effort="xhigh"']],
] as const)("Pass 3 forwards only the %s overrides from preflight", (_, model, effort, overrides) => {
    const {args, stdout} = runStructuredReview("clean", "system", "origin/main", model, effort);
    expect(stdout).toContain("STRUCTURED_REVIEW: ok | has_p1: false");
    expect(args).toEqual(["review", "--base", "origin/main", "-c", 'web_search="cached"', "-c", 'sandbox_mode="read-only"', ...overrides]);
});

test.each([50, 200])("counts %i added and removed increment lines in generated Bash", (count) => {
    const root = mkdtempSync(join(tmpdir(), "parax-diff-scale-"));
    try {
        const repo = join(root, "repo");
        const home = join(root, "home");
        mkdirSync(repo);
        mkdirSync(home);
        mkdirSync(join(home, "tmp"));
        const env: NodeJS.ProcessEnv = {...process.env, HOME: home, TMPDIR: join(home, "tmp"), PARAX_STATE_ROOT: join(home, ".parax")};
        for (const key of Object.keys(env)) {
            if (key.startsWith("GIT_")) {
                delete env[key];
            }
        }
        /**
         * 在隔离仓库运行命令并检查退出码
         * @param args 完整命令参数
         */
        const run = (args: string[]): string => {
            const result = spawnSync(args[0]!, args.slice(1), {cwd: repo, env, encoding: "utf8"});
            expect(result.status, result.stderr).toBe(0);
            return result.stdout;
        };
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"--counter;\n".repeat(count / 2)}`);
        run(["git", "add", "counter.ts"]);
        run(["git", "commit", "-qm", "seed"]);
        writeFileSync(join(repo, "counter.ts"), `let counter = 0;\n${"++counter;\n".repeat(count / 2)}`);
        const output = genReviewAdversarialStep();
        const block = output.match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replaceAll("<base>", "main");
        if (count === 200) {
            writeFileSync(join(repo, ".git", "info", "attributes"), "counter.ts diff=first-line\n");
            run(["git", "config", "diff.first-line.textconv", "head -n 1"]);
            run(["git", "config", "color.diff", "always"]);
            run(["git", "config", "diff.external", join(root, "uninstalled-diff-viewer")]);
        }
        expect(run(["git", "diff", "--numstat", "HEAD"]).trim())
            .toBe(`${count / 2}\t${count / 2}\tcounter.ts`);
        expect(run(["bash", "-c", script]))
            .toContain(`baseState: worktree-only | diffLines: ${count}`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test("reports no-diff on a clean branch and counts branch, staged and untracked lines in generated Bash", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-diff-state-"));
    try {
        const repo = join(root, "repo");
        const home = join(root, "home");
        mkdirSync(repo);
        mkdirSync(home);
        mkdirSync(join(home, "tmp"));
        const env: NodeJS.ProcessEnv = {...process.env, HOME: home, TMPDIR: join(home, "tmp"), PARAX_STATE_ROOT: join(home, ".parax")};
        for (const key of Object.keys(env)) {
            if (key.startsWith("GIT_")) {
                delete env[key];
            }
        }
        /**
         * 在隔离仓库运行命令并检查退出码
         * @param args 完整命令参数
         */
        const run = (args: string[]): string => {
            const result = spawnSync(args[0]!, args.slice(1), {cwd: repo, env, encoding: "utf8"});
            expect(result.status, result.stderr).toBe(0);
            return result.stdout;
        };
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "a.ts"), "one\n");
        writeFileSync(join(repo, "b.ts"), "one\n");
        writeFileSync(join(repo, ".gitattributes"), "marked.dat binary\n");
        run(["git", "add", "a.ts", "b.ts", ".gitattributes"]);
        run(["git", "commit", "-qm", "seed"]);
        run(["git", "checkout", "-qb", "topic"]);
        const block = genReviewAdversarialStep().match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replaceAll("<base>", "main");
        expect(run(["bash", "-c", script])).toContain("baseState: no-diff | diffLines: 0");
        for (const [file, content] of [["bytes.bin", "a\0b\n"], ["marked.dat", "text\n"]] as const) {
            writeFileSync(join(repo, file), content);
            for (const opts of [[], ["-o", "pipefail"]]) {
                const result = spawnSync("bash", [...opts, "-c", script], {cwd: repo, env, encoding: "utf8"});
                expect(result.status).toBe(0);
                expect(result.stderr).toBe("");
                expect(result.stdout.split("\n")).toContain("baseState: worktree-only | diffLines: 0");
            }
            rmSync(join(repo, file));
        }
        for (const target of ["missing-target", home]) {
            symlinkSync(target, join(repo, "link"));
            const result = spawnSync("bash", ["-c", script], {cwd: repo, env, encoding: "utf8"});
            expect(result.status).toBe(0);
            expect(result.stderr).toBe("");
            expect(result.stdout.split("\n")).toContain("baseState: worktree-only | diffLines: 1");
            rmSync(join(repo, "link"));
        }
        writeFileSync(join(repo, "empty.ts"), "");
        const missingBase = spawnSync("bash", ["-c", block!.replaceAll("<base>", "missing-base")], {cwd: repo, env, encoding: "utf8"});
        expect(missingBase.status).toBe(0);
        const missingBaseLines = missingBase.stdout.split("\n");
        expect(missingBaseLines).toContain("baseState: unresolvable | diffLines: 0");
        expect(missingBase.stderr).toContain("missing-base");
        expect(missingBase.stderr).toContain("git merge-base failed (exit 128)");
        expect(run(["bash", "-c", script])).toContain("baseState: worktree-only | diffLines: 0");
        run(["git", "add", "empty.ts"]);
        expect(run(["bash", "-c", script])).toContain("baseState: worktree-only | diffLines: 0");

        mkdirSync(join(repo, "app"));
        writeFileSync(join(repo, "c.ts"), "1\n2\n3\n4\n");
        const fromApp = run(["bash", "-c", `cd app &&\n${script}`]);
        expect(fromApp).toContain("baseState: worktree-only | diffLines: 4");
        expect(fromApp.split("\n")).toContain("DIFF_BASE_REF: refs/heads/main");
        expect(fromApp.split("\n")).toContain(`REPO_ROOT: ${run(["git", "rev-parse", "--show-toplevel"]).trim()}`);
        expect(fromApp.split("\n")).toContain(`DIFF_BASE: ${run(["git", "rev-parse", "main"]).trim()}`);
        writeFileSync(join(repo, "a.ts"), "one\ntwo\nthree\nfour\n");
        run(["git", "commit", "-qam", "branch change"]);
        writeFileSync(join(repo, "b.ts"), "one\ntwo\nthree\n");
        run(["git", "add", "b.ts"]);
        expect(run(["bash", "-c", script])).toContain("baseState: resolved | diffLines: 9");

        for (const base of ["remote-only", "main"]) {
            run(["git", "update-ref", `refs/remotes/origin/${base}`, "HEAD"]);
            const probe = run(["bash", "-c", block!.replaceAll("<base>", base)]).split("\n");
            expect(probe).toContain(`DIFF_BASE: ${run(["git", "rev-parse", "HEAD"]).trim()}`);
            const ref = probe.find((line) => line.startsWith("DIFF_BASE_REF: "))?.slice("DIFF_BASE_REF: ".length);
            expect(ref).toBe(`refs/remotes/origin/${base}`);
            expect(runStructuredReview("clean", "system", ref).args).toEqual([
                "review", "--base", `refs/remotes/origin/${base}`, "-c", 'web_search="cached"', "-c", 'sandbox_mode="read-only"',
            ]);
        }
        mkdirSync(join(repo, "test"));
        writeFileSync(join(repo, "test", "example.ts"), "test sample\n");
        run(["git", "add", "test/example.ts"]);
        const material = genReviewAdversarialStep();
        const source = material.match(/Source \(full patch\): `([^`]+)`/)![1];
        const summary = material.match(/Tests and fixtures \(summary only\): `([^`]+)`/)![1];
        const patch = run(["bash", "-c", `DIFF_BASE=main; ${source}`]);
        expect(patch).toContain("+++ b/a.ts");
        expect(patch).not.toContain("test/example.ts");
        const stat = run(["bash", "-c", `DIFF_BASE=main; ${summary}`]);
        expect(stat).toContain("test/example.ts");
        expect(stat).not.toContain("test sample");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test("preserves generated command paths and input with a spaced runtime directory", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-adversarial-paths-"));
    try {
        const runtime = join(root, "runtime with spaces");
        mkdirSync(join(runtime, "bin"), {recursive: true});
        for (const name of ["parax-config.ts", "parax-agent.ts", "parax-review-log.ts"]) {
            writeFileSync(join(runtime, "bin", name), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text(),repoRoot:process.env.REPO_ROOT}));\n");
        }
        const prompt = join(root, "review material.md");
        writeFileSync(prompt, "Review fixture.\n");
        const output = genReviewAdversarialStep();
        const commands = [...output.matchAll(/`((?:REPO_ROOT="\$_REPO_ROOT" )?bun [^`\n]+)`/g)].map((match) => match[1]!);
        commands.push(...[...output.matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!).filter((block) => block.includes("parax-review-log.ts")));
        const args = [["get", "external_reviews"], ["set", "external_reviews", "enabled"], ["--host", "claude", "preflight"], ["--host", "claude", "run", "challenge", "--agent", "codex"], ["write"]];
        expect(commands).toHaveLength(args.length);
        for (const [index, command] of commands.entries()) {
            const runnable = command.replace("<clean|issues_found>", "issues_found")
                .replaceAll("<agent>", "codex").replace("codex+subagent|subagent-only|codex-only", "codex+subagent")
                .replace("<N>", "2").replace("<N>", "1").replace("<pass|fail|skipped|informational>", "fail");
            const result = spawnSync("bash", ["-c", runnable], {
                cwd: root,
                env: {...process.env, HOME: root, PARAX_ROOT: runtime, ADVERSARIAL_PROMPT_FILE: prompt, REVIEW_AGENT: "codex", REPO_ROOT: runtime, _REPO_ROOT: root},
                input: "",
                encoding: "utf8",
                timeout: 10000,
            });
            expect(result.status, result.stderr).toBe(0);
            const observed = JSON.parse(result.stdout);
            expect(observed.args).toEqual(args[index]);
            if (index === 3) {
                expect(observed.repoRoot).toBe(root);
            }
            if (index === 4) {
                expect(JSON.parse(observed.input)).toEqual({
                    type: "adversarial-review", host: "claude", agent: "codex", status: "issues_found", source: "codex+subagent",
                    consensus_confirmed: 2, consensus_disagree: 1, gate: "fail",
                });
            } else {
                expect(observed.input).toBe(index === 3 ? "Review fixture.\n" : "");
            }
        }
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test.each([
    ["bash", "partial"], ["bash", "unreadable"], ["zsh", "complete"], ["zsh", "partial"],
] as const)("checks untracked inventory in %s when the listing is %s", (shell, mode) => {
    const root = mkdtempSync(join(tmpdir(), "parax-adversarial-inventory-"));
    try {
        const bin = join(root, "bin");
        mkdirSync(bin);
        writeFileSync(join(root, "untracked.ts"), "one\ntwo\nthree\nfour\n");
        writeFileSync(join(bin, "git"), [
            "#!/usr/bin/env bash",
            'case "$1:$2" in',
            '  rev-parse:--show-toplevel) pwd ;;',
            '  merge-base:*|rev-parse:HEAD) echo fixture-base ;;',
            "  diff:--numstat) printf '1\\t1\\ttracked.ts\\n' ;;",
            '  diff:--no-index) exec "$REAL_GIT" "$@" ;;',
            '  ls-files:*)',
            '    if [ "$INVENTORY_MODE" = unreadable ]; then',
            "      printf '%s\\0' missing.ts",
            '    fi',
            "    printf '%s\\0' untracked.ts",
            '    if [ "$INVENTORY_MODE" = partial ]; then',
            '      echo "fixture inventory failure" >&2',
            '      exit 7',
            '    fi ;;',
            '  *) exit 2 ;;',
            'esac',
            '',
        ].join("\n"), {mode: 0o755});
        const block = genReviewAdversarialStep().match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const result = spawnSync(shell, ["-c", block!.replaceAll("<base>", "main")], {
            cwd: root,
            env: {...process.env, HOME: root, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`, INVENTORY_MODE: mode,
                REAL_GIT: spawnSync("bash", ["-c", "command -v git"], {encoding: "utf8"}).stdout.trim()},
            input: "",
            encoding: "utf8",
            timeout: 10000,
        });
        expect(result.status, result.stderr).toBe(0);
        const lines = result.stdout.split("\n");
        if (mode === "complete") {
            expect(result.stderr).toBe("");
            expect(lines).toContain("baseState: worktree-only | diffLines: 6");
        } else {
            expect(result.stderr).toContain(mode === "unreadable" ? "missing.ts" : "fixture inventory failure");
            expect(lines).toContain("baseState: unresolvable | diffLines: 0");
        }
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test.each([["claude", "Agent tool"], ["agy", "invoke_subagent"], ["codex", "spawn_agent"]] as const)("%s challenges the preflight target and gates only with a selected Codex", (host, tool) => {
    const output = genReviewAdversarialStep(host);
    expect(output).toContain(`--host ${host} preflight`);
    expect(output).toContain("`agent` as `REVIEW_AGENT`");
    expect(output).toContain("`exitCode === 0`");
    expect(output).toContain(`--host ${host} run challenge --agent "$REVIEW_AGENT"`);
    expect(output).not.toMatch(LEGACY_AGENT_LEVEL);
    expect(output).toContain(tool);
    expect(output).toContain(`"host":"${host}","agent":"<agent>"`);
    expect(output).toContain("source: <agent>+subagent");
    expect(output).toContain("For a selected Claude or AGY target, run the full Pass 2 challenge when available and record `gate: skipped`");
    expect(output.includes("codex review --base")).toBe(host !== "codex");
    if (host === "codex") {
        expect(output).toContain("### Pass 3: gate: skipped");
    } else {
        expect(output).toContain("only if `REVIEW_AGENT = codex`");
        expect(output).toContain("`model` and `effort` as `REVIEW_MODEL` and `REVIEW_EFFORT`");
        expect(output).not.toContain("--model");
    }
});
