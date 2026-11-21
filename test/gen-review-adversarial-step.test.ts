/**
 * @fileoverview 验证代码对抗复核的有效差异、来源数和降级规则
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewAdversarialStep} from "../scripts/resolvers/gen-review-adversarial-step.ts";

describe("gen-review-adversarial-step", () => {

    test("keeps worktree and untracked changes in the review target", () => {
        const output = genReviewAdversarialStep();
        expect(output).toContain('git diff --patch-with-raw --no-color --no-ext-diff "$DIFF_BASE"');
        expect(output).toContain("git ls-files --others --exclude-standard -z");
        expect(output).toContain("replace `<base>` with the previously reported `BASE_BRANCH` as one shell-quoted word");
        expect(output).toContain("baseState=worktree-only");
        expect(output).toContain("no-diff` remains unforceable");
    });
    test("counts model sources rather than repeated passes", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("Pass 2 and Pass 3 are the same Codex source and cannot confirm each other.");
        expect(output).toContain("If no pass produced usable review evidence, do NOT persist");
        expect(output).toContain("With one usable source both consensus counts are zero.");
    });

    test("reads the Codex switch and availability before any pass", () => {
        const output = genReviewAdversarialStep();
        const switchIndex = output.indexOf("### Codex switch and availability (read before any pass)");
        const passIndex = output.indexOf("### Pass 1");
        expect([switchIndex, passIndex]).not.toContain(-1);
        expect(switchIndex).toBeLessThan(passIndex);
    });

    test("both reviewers read the same material without the primary review or each other's output", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("an external installation's .claude/skills/ directory or agents/openai.yaml file");
        expect(output).toContain("The material carries no primary-review or checklist conclusions and no other reviewer's output.");
        expect(output).toContain("The Codex adversarial pass reads the complete diff with `git diff --no-ext-diff \"$DIFF_BASE\"` and each untracked file in full, including tests and fixtures.");
        expect(output).toContain("classifies tracked and untracked paths using the repository's test and fixture directories and file naming conventions");
        expect(output).toContain('git --literal-pathspecs diff --no-ext-diff "$DIFF_BASE" -- "${sources[@]}"');
        expect(output).toContain("Read untracked source files in full");
        expect(output).toContain("Both reviewers use only the link text for an untracked symlink, even in a summary; do not open its target.");
        expect(output).not.toContain("untracked files, which Pass 1 and Pass 2 read in full");
        expect(output).toContain("Run the inventory and file reads from the repository root.");
        expect(output).not.toContain("Contextual Review Context");
    });

    test("asks for production failure modes and a closing Recommendation from both adversarial reviewers", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("edge cases, race conditions, security holes, resource leaks, failure paths, silent data corruption, logic that silently produces wrong results, error handling that swallows failures, and untrusted input used as trusted.");
        expect(output).toContain("Each adversarial reviewer ends with ONE line: `Recommendation: <action> because <specific finding or no-fix rationale>`.");
    });

    test("routes Claude FIXABLE findings to Fix-First and shows Codex output verbatim as information", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("FIXABLE findings flow into the same Fix-First pipeline as the structured review; INVESTIGATE findings are informational.");
        expect(output).toContain("Present usable output verbatim under `CODEX ADVERSARIAL REVIEW:`; it is informational.");
    });

    test("keeps the structured check independent of missing or unreadable shared material", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("If the current material could not be written or read, mark only the affected pass as failed; do not use older material. Pass 3 still follows its own conditions.");
    });

    test("rechecks a P1 fix and respects Ship's project test setting", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("A) Investigate and fix now (recommended) B) Continue — the review still completes");
        expect(output).toContain("Select A: fix the authorized findings. In Ship, re-run project tests only when `ship_tests` is enabled and the run is authorized. If Ship skips project tests, report why they were not re-run. Then re-run the structured check and use its result for the gate.");
    });

    test("synthesizes by source: confirmed first, disagreements listed, single-source findings by their own rule", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("The same finding raised by both → **CONFIRMED**; give it priority in Fix-First.");
        expect(output).toContain("Opposite judgments of the same point → **DISAGREE**; list both views.");
        expect(output).toContain("A finding raised by only one source follows that source's rule: Claude FIXABLE findings enter Fix-First; Claude INVESTIGATE findings and Pass 2 findings stay informational; Pass 3 findings follow the P1 gate above.");
        expect(output).toContain("Carry existing decisions into Fix-First. Agreement does not authorize a fix or reopen a decision to continue.");
        expect(output).toContain("A finding raised by more than one of the primary review, the Claude subagent, and Codex is high confidence; give it priority.");
        expect(output).toContain("The two consensus counts still compare only the Claude subagent and Codex.");
        expect(output).not.toContain("Unresolved adversarial findings block APPROVE");
    });

    test("records the gate from the structured check, availability and diff size", () => {
        const output = genReviewAdversarialStep().replace(/\s+/g, " ");
        expect(output).toContain("GATE: \"pass\" or \"fail\" when Pass 3 completed, by whether it found a P1; \"informational\" when Pass 3 was required but Codex was disabled or unavailable, or Pass 3 failed; \"skipped\" when `baseState` is `resolved` or `worktree-only`, `diffLines < 200`, and the user did not request it.");
        expect(output).toContain("SOURCE records only the model sources that returned a usable result; failed attempts are reported but are not sources.");
    });
});

/**
 * 用假 codex 执行生成的结构化检查命令
 * @param mode 仓库启动场景或假 codex 的输出方式
 * @param withoutTimeoutTool 是否让 PATH 里没有 gtimeout 和 timeout
 */
function runStructuredReview(
    mode: "p1" | "clean" | "empty" | "fail" | "hang" | "not-a-repo" | "missing-directory" | "known-root" | "blocked-tmp",
    withoutTimeoutTool = false,
): {stdout: string; args: string[]} {
    const root = mkdtempSync(join(tmpdir(), "parax-structured-review-"));
    const repo = join(root, "repo");
    const home = join(root, "home");
    const fakeBin = join(root, "bin");
    const argsFile = join(root, "codex-args.txt");
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(join(home, "tmp"));
    mkdirSync(fakeBin);
    writeFileSync(join(fakeBin, "codex"), [
        "#!/usr/bin/env bash",
        `printf '%s\\n' "$@" > "${argsFile}"`,
        'case "$FAKE_CODEX_MODE" in',
        "  p1) echo '- [P1] Unchecked input in parser.ts:12' ;;",
        "  known-root) test \"$PWD\" = \"$EXPECTED_REPO\" || exit 9; echo 'No blocking findings.' ;;",
        "  clean) echo 'No blocking findings.' ;;",
        "  empty) ;;",
        "  fail) echo 'error: not logged in' >&2; exit 1 ;;",
        "  hang) exec sleep 30 ;;",
        "esac",
        "",
    ].join("\n"), {mode: 0o755});
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        HOME: home,
        TMPDIR: join(home, "tmp"),
        PARAX_STATE_ROOT: join(home, ".parax"),
        PATH: withoutTimeoutTool ? `${fakeBin}:${toolBin(root)}` : `${fakeBin}:${process.env["PATH"] ?? ""}`,
        FAKE_CODEX_MODE: mode,
        _REPO_ROOT: mode === "known-root" ? repo : "",
        EXPECTED_REPO: repo,
    };
    for (const key of Object.keys(env)) {
        if (key.startsWith("GIT_")) {
            delete env[key];
        }
    }
    try {
        const init = spawnSync("git", ["init", "-q", "-b", "main"], {cwd: repo, env, encoding: "utf8"});
        expect(init.status, init.stderr).toBe(0);
        const output = genReviewAdversarialStep();
        const block = output.slice(output.indexOf("### Pass 3")).match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replaceAll("<base>", "main").replaceAll("sleep 540", "sleep 1");
        if (mode === "missing-directory") {
            writeFileSync(join(fakeBin, "git"), '#!/bin/sh\nprintf "%s\\n" "$PWD/missing"\n', {mode: 0o755});
        }
        if (mode === "blocked-tmp") {
            mkdirSync(join(home, ".parax"));
            writeFileSync(join(home, ".parax", "tmp"), "occupied\n");
        }
        env.GIT_CEILING_DIRECTORIES = root;
        const cwd = mode === "not-a-repo" || mode === "known-root" ? home : repo;
        const result = spawnSync("bash", ["-c", script], {cwd, env, encoding: "utf8", timeout: 20000});
        expect(result.status, result.stderr).toBe(["not-a-repo", "missing-directory", "blocked-tmp"].includes(mode) ? 1 : 0);
        return {stdout: result.stdout, args: existsSync(argsFile) ? readFileSync(argsFile, "utf8").trimEnd().split("\n") : []};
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
    for (const tool of ["bash", "sleep", "git", "mkdir", "mktemp", "cat", "tr", "grep", "tail", "rm"]) {
        const path = spawnSync("bash", ["-c", `command -v ${tool}`], {encoding: "utf8"}).stdout.trim();
        symlinkSync(path, join(dir, tool));
    }
    return dir;
}

test.each(["not-a-repo", "missing-directory", "blocked-tmp"] as const)("reports failed startup without invoking Codex for %s", (mode) => {
    const {stdout, args} = runStructuredReview(mode);
    expect(stdout.trim()).toBe("STRUCTURED_REVIEW: failed | exit: 1");
    expect(args).toEqual([]);
});

test("stops a hung structured review at the deadline without a timeout tool", () => {
    const {stdout, args} = runStructuredReview("hang", true);
    expect(stdout).toContain("STRUCTURED_REVIEW: failed | exit: 124");
    expect(args).toEqual(["review", "--base", "main", "-c", 'model_reasoning_effort="high"', "-c", 'web_search="cached"']);
});

test.each([
    ["p1", "STRUCTURED_REVIEW: ok | has_p1: true"],
    ["clean", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["known-root", "STRUCTURED_REVIEW: ok | has_p1: false"],
    ["empty", "STRUCTURED_REVIEW: failed | exit: 0"],
    ["fail", "STRUCTURED_REVIEW: failed | exit: 1"],
] as const)("runs the generated structured review against the base branch with fake codex output %s", (mode, status) => {
    const {stdout, args} = runStructuredReview(mode);
    expect(stdout).toContain(status);
    expect(args).toEqual(["review", "--base", "main", "-c", 'model_reasoning_effort="high"', "-c", 'web_search="cached"']);
});

test.each([50, 200])("counts %i added and removed increment lines in generated Bash", (count) => {
    const root = mkdtempSync(join(tmpdir(), "parax-diff-scale-"));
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
    try {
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
        const script = block!.replaceAll("<base>", "main")
            .replaceAll("${PARAX_ROOT}", join(import.meta.dir, ".."));
        if (count === 200) {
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
    try {
        run(["git", "init", "-q", "-b", "main"]);
        run(["git", "config", "user.name", "fixture"]);
        run(["git", "config", "user.email", "fixture@example.test"]);
        writeFileSync(join(repo, "a.ts"), "one\n");
        writeFileSync(join(repo, "b.ts"), "one\n");
        run(["git", "add", "a.ts", "b.ts"]);
        run(["git", "commit", "-qm", "seed"]);
        run(["git", "checkout", "-qb", "topic"]);
        const block = genReviewAdversarialStep().match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const script = block!.replaceAll("<base>", "main")
            .replaceAll("${PARAX_ROOT}", join(import.meta.dir, ".."));
        const missingBase = spawnSync("bash", ["-c", block!.replaceAll("<base>", "missing-base")], {cwd: repo, env, encoding: "utf8"});
        expect(missingBase.status).toBe(0);
        expect(missingBase.stdout).toContain("baseState: unresolvable | diffLines: 0");
        expect(missingBase.stderr).toContain("missing-base");
        expect(missingBase.stderr).toContain("git merge-base failed (exit 128)");
        expect(run(["bash", "-c", script])).toContain("baseState: no-diff | diffLines: 0");
        writeFileSync(join(repo, "empty.ts"), "");
        run(["git", "add", "empty.ts"]);
        expect(run(["bash", "-c", script])).toContain("baseState: worktree-only | diffLines: 0");

        mkdirSync(join(repo, "app"));
        writeFileSync(join(repo, "c.ts"), "1\n2\n3\n4\n");
        const fromApp = run(["bash", "-c", `cd app &&\n${script}`]);
        expect(fromApp).toContain("baseState: worktree-only | diffLines: 4");
        expect(fromApp.split("\n")).toContain(`REPO_ROOT: ${repo}`);
        expect(fromApp.split("\n")).toContain(`DIFF_BASE: ${run(["git", "rev-parse", "main"]).trim()}`);
        writeFileSync(join(repo, "a.ts"), "one\ntwo\nthree\nfour\n");
        run(["git", "commit", "-qam", "branch change"]);
        writeFileSync(join(repo, "b.ts"), "one\ntwo\nthree\n");
        run(["git", "add", "b.ts"]);
        expect(run(["bash", "-c", script])).toContain("baseState: resolved | diffLines: 9");

        symlinkSync("b.ts", join(repo, "alias.ts"));
        expect(run(["bash", "-c", script])).toContain("baseState: resolved | diffLines: 10");
        run(["git", "add", "alias.ts"]);
        expect(run(["bash", "-c", script])).toContain("baseState: resolved | diffLines: 10");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test("preserves generated command paths and input with a spaced runtime directory", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-adversarial-paths-"));
    try {
        const runtime = join(root, "runtime with spaces");
        mkdirSync(join(runtime, "bin"), {recursive: true});
        for (const name of ["parax-config.ts", "parax-codex.ts", "parax-review-log.ts"]) {
            writeFileSync(join(runtime, "bin", name), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text(),repoRoot:process.env.REPO_ROOT}));\n");
        }
        const prompt = join(root, "review material.md");
        writeFileSync(prompt, "Review fixture.\n");
        const output = genReviewAdversarialStep();
        const commands = [...output.matchAll(/`((?:REPO_ROOT="\$_REPO_ROOT" )?bun [^`\n]+)`/g)].map((match) => match[1]!);
        commands.push(...[...output.matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!).filter((block) => block.includes("parax-review-log.ts")));
        const args = [["get", "codex_reviews"], ["set", "codex_reviews", "enabled"], ["probe"], ["run", "challenge", "high"], ["write"]];
        expect(commands).toHaveLength(args.length);
        for (const [index, command] of commands.entries()) {
            const result = spawnSync("bash", ["-c", command], {
                cwd: root,
                env: {...process.env, HOME: root, PARAX_ROOT: runtime, ADVERSARIAL_PROMPT_FILE: prompt, REPO_ROOT: runtime, _REPO_ROOT: root},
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
            const expectedInput = index === 3 ? "Review fixture.\n"
                : index === 4 ? `${command.match(/^echo '([^']+)'/)![1]}\n` : "";
            expect(observed.input).toBe(expectedInput);
        }
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test.each(["empty", "partial"])("reports unresolvable when the untracked inventory fails with %s output", (mode) => {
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
            '  diff:*) ;;',
            '  ls-files:*)',
            '    if [ -p /dev/stdout ]; then',
            '      if [ "$INVENTORY_MODE" = partial ]; then',
            "        printf '%s\\0' untracked.ts",
            '      fi',
            '      echo "fixture inventory failure" >&2',
            '      exit 7',
            '    fi ;;',
            '  *) exit 2 ;;',
            'esac',
            '',
        ].join("\n"), {mode: 0o755});
        const block = genReviewAdversarialStep().match(/```bash\n([\s\S]*?)```/)?.[1];
        expect(block).toBeDefined();
        const result = spawnSync("bash", ["-c", block!.replaceAll("<base>", "main")], {
            cwd: root,
            env: {...process.env, HOME: root, PATH: `${bin}:${process.env["PATH"] ?? ""}`, INVENTORY_MODE: mode},
            input: "",
            encoding: "utf8",
            timeout: 10000,
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toContain("fixture inventory failure");
        expect(result.stdout).toContain("baseState: unresolvable | diffLines: 0");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
