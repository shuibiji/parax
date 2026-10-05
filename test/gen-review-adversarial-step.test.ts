/**
 * @fileoverview 验证代码对抗复核的有效差异、来源数和降级规则
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewAdversarialStep} from "../scripts/resolvers/gen-review-adversarial-step.ts";

describe("gen-review-adversarial-step", () => {

    test("keeps worktree and untracked changes in the review target", () => {
        const output = genReviewAdversarialStep();
        expect(output).toContain('git diff "$DIFF_BASE"');
        expect(output).toContain("git ls-files --others --exclude-standard -z");
        expect(output).toContain("baseState=worktree-only");
        expect(output).toContain("no-diff` remains unforceable");
    });
    test("Codex switch gates both external passes and unknown diff is not small", () => {
        const output = genReviewAdversarialStep();
        expect(output).toContain("skip BOTH Codex passes");
        expect(output).toContain("diffLines >= 200");
        expect(output).toContain("the skip\nbranch must not fire");
    });
    test("counts model sources rather than repeated passes", () => {
        const output = genReviewAdversarialStep();
        expect(output).toContain("Pass 2 and Pass 3 cannot confirm each other");
        expect(output).toContain("If ALL passes failed, do NOT persist");
        expect(output).toContain("With one usable outside voice, consensus is N/A");
    });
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
        expect(run(["git", "diff", "--numstat", "HEAD"]).trim())
            .toBe(`${count / 2}\t${count / 2}\tcounter.ts`);
        expect(run(["bash", "-c", script]))
            .toContain(`baseState: worktree-only | diffLines: ${count}`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
