/**
 * @fileoverview 验证清单共用表、消费方步骤和宿主派发规则
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {genChecklistSelection, genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

describe("gen-review-parallel-checklists", () => {

    test("every selected checklist has a real reference file", () => {
        const output = genChecklistSelection();
        const paths = [...output.matchAll(/`(references\/[^`]+\.md)`/g)].map((match) => match[1]!);
        expect(paths).toHaveLength(8);
        for (const path of paths) {
            expect(existsSync(join(import.meta.dir, "../skills/checklists", path)), path).toBe(true);
        }
        expect(output).toContain("Write-time never skips a scoped-in checklist");
    });
    test.each(["review", "ship"])("%s retains exact consumer step references", (consumer) => {
        const output = genReviewParallelChecklists(consumer);
        expect(output).toContain(consumer === "review" ? "Step 2.3" : "Step 9 item 3");
        expect(output).toContain(consumer === "review" ? "Step 4" : "Step 9 item 9");
        expect(output).toContain("no-diff");
        expect(output).toContain("unresolvable");
        expect(output).toContain("worktree-only");
    });
    test("rejects unregistered consumers", () => {
        expect(() => genReviewParallelChecklists("implement")).toThrow("unregistered skill");
    });
    test("Codex waits for every agent and Claude uses foreground dispatch", () => {
        const codex = genReviewParallelChecklists("review", "codex");
        expect(codex).toContain("spawn_agent");
        expect(codex).toContain("wait_agent");
        expect(codex).toContain("every id is terminal");
        expect(genReviewParallelChecklists("review")).toContain("Do NOT use `run_in_background`");
    });
    test("failed dispatches cannot be counted as successful empty findings", () => {
        const output = genReviewParallelChecklists("review");
        expect(output).toContain('dispatched:false, reason:"error"');
        expect(output).toContain("Security and\n  data-migration are insurance");
        expect(output).toContain("quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))");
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
        const output = genReviewParallelChecklists("review");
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
