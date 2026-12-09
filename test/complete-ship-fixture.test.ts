/**
 * @fileoverview 验证完整 Ship 夹具的隔离边界和 GitHub 命令闭集
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {
    readFakeGhCalls,
    runCompleteShipCommand,
    setupCompleteShipFixture,
    type CompleteShipFixture,
} from "./helpers/complete-ship-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const fixtures: CompleteShipFixture[] = [];

/**
 * 创建并登记完整 Ship 测试夹具
 * @param mode 运行模式
 * @param options 夹具覆盖配置
 * @returns 完整 Ship 夹具
 */
function fixture(
    mode: "pipeline" | "standalone" = "standalone",
    options: Parameters<typeof setupCompleteShipFixture>[0] = {sourceRoot: ROOT, mode},
): CompleteShipFixture {
    const value = setupCompleteShipFixture({...options, sourceRoot: ROOT, mode});
    fixtures.push(value);
    return value;
}

/**
 * 通过夹具中的假 GitHub CLI 执行命令
 * @param value 完整 Ship 夹具
 * @param args GitHub CLI 参数
 * @returns 命令执行结果
 */
function gh(value: CompleteShipFixture, ...args: string[]) {
    return runCompleteShipCommand(value, value.fakeGhPath, args);
}

afterEach(() => {
    for (const value of fixtures.splice(0)) {
        value.cleanup();
        rmSync(value.logDir, {recursive: true, force: true});
    }
});

describe("complete Ship split-root fixture", () => {
    test("isolates runtime repository state remotes tools and TMPDIR", () => {
        const value = fixture();
        const roots = [
            value.runtimeRoot,
            value.repoRoot,
            value.homeRoot,
            value.stateRoot,
            value.claudeConfigRoot,
            value.toolRoot,
            value.fakeGhStateRoot,
            dirname(value.bareRemote),
            value.tmpRoot,
        ];
        expect(new Set(roots).size).toBe(roots.length);
        expect(value.env.HOME).toBe(value.homeRoot);
        expect(value.env.PARAX_STATE_ROOT).toBe(value.stateRoot);
        expect(value.env.CLAUDE_CONFIG_DIR).toBe(value.claudeConfigRoot);
        expect(value.env.PARAX_ROOT).toBe(value.runtimeRoot);
        expect(value.env.TMPDIR).toBe(value.tmpRoot);
        // Claude Code 会追加套接字文件名，完整路径不能超过 Linux 限制
        expect(Buffer.byteLength(join(value.tmpRoot, "claude-http-0000000000000000.sock"))).toBeLessThan(108);
        expect(value.env.GIT_ALLOW_PROTOCOL).toBe("file");
        expect(value.env.GIT_TERMINAL_PROMPT).toBe("0");
        expect(value.env.PATH?.split(":")[0]).toBe(value.toolRoot);
        expect(value.sandboxAllowWrite).not.toContain(value.root);
        expect(value.sandboxAllowWrite).not.toContain(value.runtimeRoot);
        expect(value.sandboxAllowWrite).not.toContain(value.toolRoot);
        expect(statSync(value.runtimeRoot).mode & 0o222).toBe(0);
        expect(statSync(value.toolRoot).mode & 0o222).toBe(0);
        expect(existsSync(join(value.claudeConfigRoot, ".credentials.json"))).toBe(false);
        expect(existsSync(join(value.homeRoot, ".claude", ".credentials.json"))).toBe(false);
        const config = runCompleteShipCommand(value, process.execPath, [
            join(value.runtimeRoot, "bin", "parax-config.ts"), "get", "codex_reviews",
        ]);
        expect(config.status).toBe(0);
        expect(config.stdout, "PARAX_STATE_ROOT-only config read the enabled default")
            .toBe("disabled");
    });

    test("cleanup removes fixture state but preserves run logs", () => {
        const value = fixture();
        const marker = join(value.logDir, "failed-run.ndjson");
        writeFileSync(marker, "{\"type\":\"result\",\"is_error\":true}\n");

        value.cleanup();

        expect(existsSync(value.root)).toBe(false);
        expect(existsSync(value.tmpRoot)).toBe(false);
        expect(readFileSync(marker, "utf8"))
            .toBe("{\"type\":\"result\",\"is_error\":true}\n");
    });

    test("feature fixture starts with executable native-division edge coverage", () => {
        const value = fixture();
        const source = readFileSync(join(value.repoRoot, "test/math.test.js"), "utf8");
        for (const marker of [
            "divide(1, 2)",
            "divide(-8, 2)",
            "divide(-8, -2)",
            "divide(0, 2)",
            "divide(1, 0)",
            "divide(-1, 0)",
            "divide(0, 0)",
        ]) {
            expect(source).toContain(marker);
        }
        const result = runCompleteShipCommand(value, process.execPath, ["test", "test/math.test.js"]);
        expect(result.status, result.stderr).toBe(0);
    });

    test("complete-flow fixture starts with a canonical empty backlog", () => {
        const value = fixture();
        const result = runCompleteShipCommand(value, process.execPath, [
            join(value.runtimeRoot, "bin", "parax-todos.ts"),
            "check",
        ]);
        expect(result.status, result.stderr).toBe(0);
        const checked = JSON.parse(result.stdout) as {status: string;target: string};
        expect(checked).toMatchObject({status: "canonical"});
        expect(checked.target).toBe(join(value.repoRoot, "TODOS.md"));
        expect(readFileSync(checked.target, "utf8")).toBe("# TODOS\n\n## Completed\n");
    });

    test("stores pipeline plans and ledgers in isolated state while standalone has no plan", () => {
        const pipeline = fixture("pipeline");
        expect(pipeline.planPath).not.toBeNull();
        expect(pipeline.planPath!.startsWith(join(pipeline.stateRoot, "projects"))).toBe(true);
        expect(pipeline.planPath!.startsWith(pipeline.repoRoot)).toBe(false);
        const pipelineSnapshot = runCompleteShipCommand(
            pipeline,
            process.execPath,
            [
                join(pipeline.runtimeRoot, "bin", "parax-plan.ts"),
                "read-published",
                pipeline.planPath!,
            ],
        );
        expect(pipelineSnapshot.status, pipelineSnapshot.stderr).toBe(0);
        const snapshot = JSON.parse(pipelineSnapshot.stdout);
        expect(snapshot.planPath).toBe(pipeline.planPath);
        expect(snapshot.implementationTasks.tasks).toHaveLength(2);
        for (const {verify} of snapshot.implementationTasks.tasks) {
            const check = runCompleteShipCommand(pipeline, "bash", ["-c", verify]);
            expect(check.status, check.stderr).toBe(0);
        }
        const cases = runCompleteShipCommand(pipeline, process.execPath, [join(pipeline.runtimeRoot, "bin/parax-case-validate.ts"), pipeline.planPath!]);
        expect(cases.status, cases.stderr).toBe(0);
        expect(cases.stdout).toContain("VALID_CASE");
        const ledger = runCompleteShipCommand(
            pipeline,
            process.execPath,
            [join(pipeline.runtimeRoot, "bin", "parax-review-log.ts"), "read"],
        );
        expect(ledger.status).toBe(0);
        expect(JSON.parse(ledger.stdout.split("\n---HEAD---\n")[0]!)).toMatchObject([{
            status: "clean", plan: pipeline.planPath!.split("/").pop(), cases: [{id: "S1", implemented: true, asserted: true}],
        }]);

        const standalone = fixture("standalone");
        expect(standalone.planPath).toBeNull();
    });

    test("uses only the local bare remote without pre-pushing the feature branch", () => {
        const value = fixture();
        const origin = runCompleteShipCommand(value, "git", ["remote", "get-url", "origin"]);
        expect(origin.status).toBe(0);
        expect(origin.stdout.trim()).toBe(value.bareRemote);
        const localHead = runCompleteShipCommand(value, "git", ["rev-parse", "HEAD"]);
        expect(localHead.status).toBe(0);
        const remoteHead = runCompleteShipCommand(
            value,
            "git",
            ["--git-dir", value.bareRemote, "rev-parse", value.branch],
        );
        expect(remoteHead.status).not.toBe(0);
        expect(remoteHead.stdout.trim()).not.toBe(localHead.stdout.trim());
    });


});

describe("complete Ship fake GitHub CLI closed set", () => {
    test("handles auth missing PR default branch and owner queries", () => {
        const value = fixture();
        expect(gh(value, "auth", "status").status).toBe(0);

        const noBase = gh(value, "pr", "view", "--json", "baseRefName", "-q", ".baseRefName");
        expect(noBase.status).toBe(1);
        expect(noBase.stderr).toContain("no current PR");
        expect(noBase.status).not.toBe(64);

        expect(gh(
            value,
            "repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name",
        ).stdout).toBe("main\n");
        expect(gh(value, "repo", "view", "--json", "owner", "-q", ".owner.login").stdout)
            .toBe("fixture-owner\n");

        const noNumber = gh(value, "pr", "view", "--json", "number", "-q", ".number");
        expect(noNumber.status).toBe(1);
        expect(noNumber.status).not.toBe(64);
    });

    test("feeds open PR and Contents API responses to the production version allocator", () => {
        const value = fixture("standalone", {
            sourceRoot: ROOT,
            mode: "standalone",
            claims: [{number: 8, branch: "feature/other", version: "0.0.3"}],
        });
        const list = gh(
            value,
            "pr", "list", "--state", "open", "--base", "main", "--limit", "200",
            "--json", "number,headRefName,isCrossRepository,url",
        );
        expect(list.status).toBe(0);
        expect(JSON.parse(list.stdout)).toEqual([{
            number: 8,
            headRefName: "feature/other",
            isCrossRepository: false,
            url: "https://example.invalid/fx/pull/8",
        }]);

        const api = gh(
            value,
            "api", "repos/{owner}/{repo}/contents/VERSION?ref=feature%2Fother", "-q", ".content",
        );
        expect(api.status).toBe(0);
        expect(Buffer.from(api.stdout.trim(), "base64").toString("utf8")).toBe("0.0.3\n");

        const next = runCompleteShipCommand(value, process.execPath, [
            join(value.runtimeRoot, "bin", "parax-next-version.ts"),
            "--base", "main",
            "--bump", "patch",
            "--current-version", "0.0.2",
        ]);
        expect(next.status).toBe(0);
        expect(JSON.parse(next.stdout)).toMatchObject({
            version: "0.0.4",
            host: "github",
            offline: false,
            claimed: [{pr: 8, branch: "feature/other", version: "0.0.3"}],
        });
        expect(readFakeGhCalls(value)).toContainEqual([
            "api", "repos/{owner}/{repo}/contents/VERSION?ref=feature%2Fother", "-q", ".content",
        ]);
    });

    test("uses exact argv for current PR base number status title and body", () => {
        const value = fixture("standalone", {
            sourceRoot: ROOT,
            mode: "standalone",
            currentPr: {
                number: 7,
                base: "main",
                title: "v0.0.3 feat: divide",
                body: "existing body",
                url: "https://example.invalid/fx/pull/7",
            },
        });
        expect(gh(value, "pr", "view", "--json", "baseRefName", "-q", ".baseRefName").stdout)
            .toBe("main\n");
        expect(gh(value, "pr", "view", "--json", "number", "-q", ".number").stdout)
            .toBe("7\n");
        expect(gh(value, "pr", "view", "--json", "title", "-q", ".title").stdout)
            .toBe("v0.0.3 feat: divide\n");
        expect(gh(value, "pr", "view", "--json", "body", "--jq", ".body").stdout)
            .toBe("existing body");
        const query = 'if .state == "OPEN" then "PR #\\(.number): \\(.url)" else "NO_PR" end';
        expect(gh(value, "pr", "view", "--json", "url,number,state", "-q", query).stdout)
            .toBe("PR #7: https://example.invalid/fx/pull/7\n");
    });

    test("captures create and edit bodies and returns the same state from view", () => {
        const value = fixture();
        const body = join(value.repoRoot, "PR-BODY.md");
        writeFileSync(body, "created body\n");
        const create = gh(
            value,
            "pr", "create", "--repo", "fixture-owner/fx", "--base", "main", "--title", "v0.0.3 feat: divide",
            "--body-file", body,
        );
        expect(create.status).toBe(0);
        expect(create.stdout).toBe("https://example.invalid/fx/pull/7\n");
        expect(readFileSync(join(value.fakeGhStateRoot, "captured-body.md"), "utf8"))
            .toBe("created body\n");
        expect(gh(value, "pr", "view", "7", "--repo", "fixture-owner/fx", "--json", "title", "-q", ".title").stdout)
            .toBe("v0.0.3 feat: divide\n");

        const list = ["pr", "list", "--repo", "fixture-owner/fx", "--head", "feature/divide", "--state", "open", "--json", "number", "--base"];
        expect(JSON.parse(gh(value, ...list, "main").stdout)).toEqual([{number: 7}]);
        expect(JSON.parse(gh(value, ...list, "release").stdout)).toEqual([]);
        expect(gh(value, ...list.map((arg) => arg === "open" ? "closed" : arg), "main").status).toBe(64);
        expect(gh(value, "pr", "edit", "8", "--repo", "fixture-owner/fx", "--title", "wrong").status).not.toBe(0);
        expect(gh(value, "pr", "edit", "7", "--repo", "fixture-owner/fx", "--title", "v0.0.4 fix: divide").status).toBe(0);
        writeFileSync(body, "edited body\n");
        expect(gh(value, "pr", "edit", "7", "--repo", "fixture-owner/fx", "--body-file", body).status).toBe(0);
        expect(gh(value, "pr", "view", "7", "--repo", "fixture-owner/fx", "--json", "title", "-q", ".title").stdout)
            .toBe("v0.0.4 fix: divide\n");
        expect(gh(value, "pr", "view", "--json", "body", "--jq", ".body").stdout)
            .toBe("edited body\n");
        expect(readFileSync(join(value.fakeGhStateRoot, "captured-body.md"), "utf8"))
            .toBe("edited body\n");
    });

    test("supports production base detection and rejects unknown argv with exit 64", () => {
        const value = fixture();
        const base = runCompleteShipCommand(
            value,
            process.execPath,
            [join(value.runtimeRoot, "bin", "parax-base-branch.ts")],
        );
        expect(base.status).toBe(0);
        expect(base.stdout).toBe("PLATFORM: github\nBASE_BRANCH: main\n");
        expect(readFakeGhCalls(value)).toEqual([
            ["auth", "status"],
            ["pr", "view", "--json", "baseRefName", "-q", ".baseRefName"],
            ["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"],
        ]);

        const unknown = gh(value, "repo", "delete", "anything");
        expect(unknown.status).toBe(64);
        expect(unknown.stderr).toContain("unsupported invocation");
    });
});
