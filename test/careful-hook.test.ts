/**
 * @fileoverview 用隔离输入验证 Careful 的命令规则和 Claude 权限输出
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";

import {claudeRuntimePaths} from "../scripts/host-docs.ts";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const HOOK = join(ROOT, "hooks", "claude", "careful-hook");
let sandbox = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

type HookOutput = {
    hookSpecificOutput?: {
        hookEventName: string;
        permissionDecision: string;
        permissionDecisionReason: string;
    };
};

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-careful-hook-"));
    env = {
        ...process.env,
        HOME: sandbox,
        TMPDIR: sandbox,
        PARAX_STATE_ROOT: join(sandbox, ".parax"),
        PARAX_PROJECT_SLUG: "fixture",
    };
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 给真实包装器传入事件并解析权限结果
 * @param input Hook 标准输入
 */
function runHook(input: unknown): HookOutput {
    const shell = WINDOWS ? process.env.ComSpec! : "/bin/bash";
    const args = WINDOWS ? ["/d", "/s", "/c", `""${HOOK}.cmd""`] : [HOOK];
    const result = spawnSync(shell, args, {
        windowsVerbatimArguments: WINDOWS,
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        cwd: sandbox,
        env,
    });
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as HookOutput;
}

/**
 * 检查命令文本而不执行命令
 * @param command Bash 命令或其他输入值
 * @param cwd 本次命令工作目录
 */
function commandResult(command: unknown, cwd: unknown = sandbox): HookOutput {
    return runHook({
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        cwd,
        tool_input: {command},
    });
}

/**
 * 在临时仓库执行 Git 夹具操作
 * @param args Git 参数
 */
function git(...args: string[]): void {
    const result = spawnSync("git", ["-C", sandbox, ...args], {
        cwd: sandbox,
        env,
        encoding: "utf8",
        timeout: 5000,
    });
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 创建有默认分支引用的隔离仓库
 * @param defaultBranch 默认分支
 * @param currentBranch 当前分支
 */
function repository(defaultBranch = "main", currentBranch = "feature"): void {
    git("init", "-q", "-b", defaultBranch);
    git("-c", "user.name=Careful Test", "-c", "user.email=careful@parax.test",
        "commit", "--allow-empty", "-qm", "fixture");
    git("symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${defaultBranch}`);
    if (currentBranch !== defaultBranch) {
        git("checkout", "-qb", currentBranch);
    }
}

/**
 * 写入当前夹具的附加模式
 * @param content 规则原文
 * @param project 是否写入项目规则
 */
function patterns(content: string, project = false): void {
    const result = spawnSync(process.execPath, [join(ROOT, "bin/parax-config.ts"), "careful-patterns", "set",
        project ? "--project" : "--global"], {cwd: sandbox, env, input: content, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
}

describe("Claude Careful input and wiring", () => {
    test("mounts only the Skill-scoped Bash hook", () => {
        const template = readFileSync(join(ROOT, "skills/careful/SKILL.md.tmpl"), "utf8");
        const frontmatter = Bun.YAML.parse(template.split("---\n")[1]!) as {
            hooks: {PreToolUse: unknown[]};
        };
        expect(frontmatter.hooks.PreToolUse).toEqual([{
            matcher: "Bash",
            hooks: [{type: "command", command: '"${PARAX_ROOT}"/hooks/claude/careful-hook'}],
        }]);
        const generated = readFileSync(join(process.env.PARAX_GENERATED_ROOT || ROOT, "skills/careful/SKILL.md"), "utf8");
        const installed = Bun.YAML.parse(claudeRuntimePaths(generated, sandbox).split("---\n")[1]!) as {
            hooks: {PreToolUse: Array<{hooks: Array<{command: string}>}>};
        };
        expect(installed.hooks.PreToolUse[0]?.hooks[0]?.command)
            .toBe(WINDOWS ? `"${sandbox.replaceAll("\\", "/")}/hooks/claude/careful-hook.cmd"` : `"${sandbox}"/hooks/claude/careful-hook`);
        const plugin = readFileSync(join(ROOT, "hooks/claude/hooks.json"), "utf8");
        expect(plugin).not.toContain("careful-hook");
    });

    test("Windows quotes the entire Claude command for plugin and skill hooks", () => {
        const root = "C:\\Para X\\runtime";
        for (const name of ["careful", "freeze"]) {
            const skill = readFileSync(join(process.env.PARAX_GENERATED_ROOT || ROOT, "skills", name, "SKILL.md"), "utf8");
            const installed = claudeRuntimePaths(skill, root, "win32");
            const header = Bun.YAML.parse(installed.split("---\n")[1]!) as {
                hooks: {PreToolUse: Array<{hooks: [{command: string}]}>};
            };
            expect(header.hooks.PreToolUse.length).toBeGreaterThan(0);
            for (const group of header.hooks.PreToolUse) {
                expect(group.hooks[0].command).toBe(`"C:/Para X/runtime/hooks/claude/${name}-hook.cmd"`);
            }
        }
        const hooks = JSON.parse(readFileSync(join(ROOT, "hooks/claude/hooks.json"), "utf8")).hooks;
        expect(claudeRuntimePaths(hooks.Stop[0].hooks[0].command, root, "win32"))
            .toBe('"C:/Para X/runtime/hooks/claude/recovery-hook.cmd"');
    });

    test("allows empty input, absent commands and identifiable non-Bash events", () => {
        for (const input of ["", {}, null, {tool_input: {}}, {
            hook_event_name: "SessionEnd",
        }, {
            hook_event_name: "PreToolUse", tool_name: "Read", tool_input: {command: "rm -rf /"},
        }]) {
            expect(runHook(input)).toEqual({});
        }
        for (const command of [undefined, null, 42, "", "   "]) {
            expect(commandResult(command)).toEqual({});
        }
    });

    test("asks when nonempty JSON cannot be parsed", () => {
        const result = runHook("not-json").hookSpecificOutput!;
        expect(result.hookEventName).toBe("PreToolUse");
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("parse");
    });

    test("asks when the wrapper cannot start Bun", () => {
        env.PATH = sandbox;
        env.BUN_INSTALL = "";
        env.USERPROFILE = sandbox;
        const result = runHook({}).hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("could not run");
    });

    test("preserves the full command through escaped and multiline JSON", () => {
        const command = 'printf "ok"; rm -rf /\nrm -rf node_modules';
        const raw = JSON.stringify({tool_input: {command}}, null, 2);
        const result = runHook(raw).hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain(command);
    });
});

describe("Careful command policy", () => {
    test("allows ordinary and standalone generated-directory cleanup", () => {
        for (const command of [
            "printf hello", "git status", "npm test", "cat file.b64 | base64 -d > out.bin",
            "rm -rf node_modules .next dist __pycache__ .cache build .turbo coverage",
            "rm -Rf app/node_modules $BUILD/dist", "rm --recursive ./build",
        ]) {
            expect(commandResult(command), command).toEqual({});
        }
    });

    test("asks before destructive commands and includes the exact command", () => {
        const command = "rm -rf src";
        const result = commandResult(command).hookSpecificOutput!;
        expect(result.hookEventName).toBe("PreToolUse");
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("recursive delete");
        expect(result.permissionDecisionReason).toContain(command);
    });

    test.each([
        "rm -rf /", "sudo rm -R /", "rm / -rf", "rm -r -- /", "rm --recursive ~", "rm -rf ~/", "rm -rf $HOME",
        "rm -rf $HOME/", "rm -rf ${HOME}", "rm -rf ${HOME}/", "rm -rf //", "rm -rf /*",
        'rm -rf "/"', "rm -rf '~'", "rm -rf --no-preserve-root /", "rm -rf / --no-preserve-root",
        "rm -rf / 2>/dev/null", "rm -rf / $HOME",
        'rm -rf "$HOME" &>/dev/null', "sudo rm -r / &>> log", 'rm -rf "$HOME"&>>log',
        'rm -rf / &>>"log file"',
        'rm -rf "$HOME" &>"$HOME"/cleanup.log',
    ])("denies a simple root or whole-home deletion: %s", (command) => {
        const result = commandResult(command).hookSpecificOutput!;
        expect(result.permissionDecision).toBe("deny");
        expect(result.permissionDecisionReason).toContain("HIGH");
    });

    test.each([
        "rm \\\n -rf data", 'rm "foo&bar" -rf', "rm 2>&1 -rf data", "rm $(echo a | head -n 1) -rf",
        'rm "-r"f data', "bash -c 'rm data -rf; echo done'", "rm -r&>log data", "rm -rf>|log data", "rm -rf>log data",
        "rm $(realpath -- data) -rf", "rm $(echo a |\n head -n 1) -rf", 'rm "foo\nbar" -rf',
        'rm -rf "$HOME" &>/dev/null&wait',
        "rm -rf / &>log src", "rm -rf / &>>log && echo done", 'rm -rf / "&>log"',
        "rm -rf ~/subdir", "rm -rf / src", "rm -rf target", "rm -rf node_modules /var/data",
        "rm -rf /; rm -rf node_modules", "rm -rf / && rm -rf dist",
        "rm -rf node_modules || rm -rf /", "rm -rf / # rm -rf node_modules",
        "rm -rf node_modules\nrm -rf /", "cd app && rm -rf node_modules",
        "rm -rf $(./wipe-all)/node_modules", "rm -rf `./wipe-all`/node_modules",
        'bash -c "rm -rf /"', "rm -rf dist | cat", "rm /foo -rf", "cd app && rm /foo -rf", "rm -fR /var/data", "rm -rf distcoverage", "rm -rf data>tmp/dist", "rm -f -r /var/data",
    ])("keeps uncertain or compound deletion at MEDIUM: %s", (command) => {
        const result = commandResult(command).hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("recursive delete");
    });

    test.each([
        "rm${IFS}-rf${IFS}/", "rm$IFS-rf$IFS/", "echo cm0gLXJmIC8= | base64 -d | sh",
        "base64 --decode command.b64 | bash", "$(printf code | base64 -d)",
    ])("asks before interpreting obfuscated shell text: %s", (command) => {
        const result = commandResult(command).hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("obfuscation");
    });

    test("ends rm arguments at a background separator", () => {
        expect(commandResult("rm old.txt & date -r README.md")).toEqual({});
    });

    test("asks before a force push with a quoted short flag", () => {
        const result = commandResult('git push "-f"').hookSpecificOutput;
        expect(result?.permissionDecision).toBe("ask");
        expect(result?.permissionDecisionReason).toContain("force-push");
    });

    test("recognizes quoted push arguments on a feature branch", () => {
        repository();
        expect(commandResult('git "push" "-f" origin feature').hookSpecificOutput?.permissionDecision).toBe("ask");
    });

    test.each([
        'git push 2>&1 "--force-with-lease" origin feature',
        'git push -o "message=a&b" "-f" origin feature',
        'git push $(git remote | head -n 1) "+HEAD:feature"',
    ])("keeps force arguments after a redirect or shell operand: %s", (command) => {
        const result = commandResult(command).hookSpecificOutput;
        expect(result?.permissionDecision).toBe("ask");
        expect(result?.permissionDecisionReason).toContain("force-push");
    });

    test("ignores a quoted force flag in a trailing comment", () => {
        expect(commandResult('git push origin feature # avoid "-f"')).toEqual({});
    });

    test("does not borrow a quoted short flag from the next command", () => {
        expect(commandResult('git push origin feature && test "-f" README.md')).toEqual({});
    });

    test("asks for a plus refspec with either quote placement", () => {
        for (const command of ['git push origin +"feature"', 'git push origin "+feature"']) {
            const result = commandResult(command).hookSpecificOutput;
            expect(result?.permissionDecision, command).toBe("ask");
            expect(result?.permissionDecisionReason).toContain("force-push");
        }
    });

    test("treats a quoted file name containing -r as one operand", () => {
        expect(commandResult('rm "report -r draft"')).toEqual({});
        expect(commandResult("rm $(realpath -r data)")).toEqual({});
    });

    test("ignores recursive flags in comments but keeps quoted file names and later commands", () => {
        expect(commandResult("rm file # -r")).toEqual({});
        expect(commandResult("rm file # rm -r other")).toEqual({});
        for (const command of ['rm "file # tag" -r', "rm file # note\nrm other -r", "# cleanup \\\nrm -rf data", "# note \\\ngit push -f origin topic"]) {
            expect(commandResult(command).hookSpecificOutput?.permissionDecision).toBe("ask");
        }
    });

    test("leaves commands outside the built-in families to additive rules", () => {
        for (const command of ["rm --force file", "DROP SCHEMA public", "docker container rm box",
            "docker rm --force=false box",
            "docker rm -v box", "git push -u origin topic", "git checkout -- file",
            "docker rmi -f image", "docker volume rm volume", "docker network rm network", "rm -- / -r",
            "rm > -r /", "rm &> -r data", "rm /foo -- -r", "echo $IFS_FOO"]) {
            expect(commandResult(command), command).toEqual({});
        }
    });

    test.each(["git checkout .; printf done", "git restore .&&printf done", "git checkout .|cat"])(
        "asks for a discard command next to shell separators: %s", (command) => {
            expect(commandResult(command).hookSpecificOutput?.permissionDecision).toBe("ask");
        },
    );

    test.each(["--force origin feature", "--force-with-lease origin feature", "origin +feature"])(
        "checks a continued force-push as MEDIUM: %s", (args) => {
            const command = "git push " + "\\" + "\n  " + args;
            expect(commandResult(command).hookSpecificOutput?.permissionDecision).toBe("ask");
        },
    );

    test("uses the first matching built-in family", () => {
        const result = commandResult('psql -c "DROP TABLE users"; rm -rf data').hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("recursive delete");
    });
});

describe("Careful default-branch force pushes", () => {
    test.each([
        "git push -fu origin main", "git push -uf origin HEAD:main",
        "git push --force origin main", "git push -f origin HEAD:main", "git push -f origin HEAD:refs/heads/main",
        "git push origin +main", "git push origin +HEAD:main", 'git push -f origin "main"',
        "git push --force-with-lease --force origin main", "git push --force-with-lease origin +main",
    ])("denies an explicit force push to the default branch: %s", (command) => {
        repository();
        expect(commandResult(command).hookSpecificOutput?.permissionDecision).toBe("deny");
    });

    test("keeps the complete default branch name", () => {
        repository("release/2.0");
        const result = commandResult("git push -f origin release/2.0").hookSpecificOutput!;
        expect(result.permissionDecision).toBe("deny");
        expect(result.permissionDecisionReason).toContain("release/2.0");
        expect(commandResult("git push origin +HEAD:refs/heads/release/2.0").hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(commandResult("git push -f origin HEAD:refs/tags/release/2.0").hookSpecificOutput?.permissionDecision).toBe("ask");
        expect(commandResult("git push -f origin release/2x0").hookSpecificOutput?.permissionDecision)
            .toBe("ask");
    });

    test.each(["main", "master"])("uses origin/%s when origin/HEAD is absent", (branch) => {
        repository(branch);
        git("symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
        git("update-ref", `refs/remotes/origin/${branch}`, "HEAD");
        expect(commandResult(`git push --force origin ${branch}`).hookSpecificOutput?.permissionDecision)
            .toBe("deny");
    });

    test("uses the current branch only for a bare explicit force push", () => {
        repository("main", "main");
        expect(commandResult("git push --force").hookSpecificOutput?.permissionDecision).toBe("deny");
        git("checkout", "-qb", "feature");
        expect(commandResult("git push --force").hookSpecificOutput?.permissionDecision).toBe("ask");
    });

    test("asks for lease-only, feature-branch and compound force pushes", () => {
        repository();
        for (const command of [
            "git push -fu origin feature", "git push -uf origin feature", "git push -f origin feature &>main",
            "git push --force-with-lease origin main", "git push -f origin feature",
            "git push origin +feature", 'git push origin "+HEAD:feature"', "git push origin '+feature'",
            "cd elsewhere && git push --force origin main",
            "git push --force main feature", "git push origin +feature main",
        ]) {
            expect(commandResult(command).hookSpecificOutput?.permissionDecision, command).toBe("ask");
        }
    });

    test("asks when the default branch cannot be determined", () => {
        expect(commandResult("git push --force origin main").hookSpecificOutput?.permissionDecision)
            .toBe("ask");
    });
});

describe("Careful additive patterns", () => {
    test("uses POSIX ERE and skips comments, blank lines and invalid patterns", () => {
        patterns("# command rules\n\n([unclosed\nterraform[[:space:]]+destroy\n");
        const result = commandResult("terraform destroy").hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("terraform[[:space:]]+destroy");
        expect(commandResult("ls -la")).toEqual({});
    });

    test("reads project rules without creating a slug cache and uses HOME for an empty state root", () => {
        env.PARAX_PROJECT_SLUG = "";
        env.PARAX_STATE_ROOT = "";
        expect(commandResult("git status")).toEqual({});
        const state = join(sandbox, ".parax");
        expect(existsSync(state)).toBe(false);
        patterns("custom command\n", true);
        for (const cwd of [sandbox, "", 42]) {
            expect(commandResult("custom command", cwd).hookSpecificOutput).toMatchObject({
                permissionDecision: "ask", permissionDecisionReason: expect.stringContaining("Custom rule matched: custom command"),
            });
        }
        expect(existsSync(join(state, "slug-cache"))).toBe(false);
    });

    test("checks global rules before the current project's rules", () => {
        patterns("terraform\n");
        patterns("destroy\n", true);
        expect(commandResult("terraform destroy").hookSpecificOutput).toMatchObject({
            permissionDecision: "ask", permissionDecisionReason: expect.stringContaining("Custom rule matched: terraform"),
        });
        expect(commandResult("custom destroy").hookSpecificOutput).toMatchObject({
            permissionDecision: "ask", permissionDecisionReason: expect.stringContaining("Custom rule matched: destroy"),
        });
    });

    test("does not borrow another project's patterns or an unknown project", () => {
        patterns("terraform\n", true);
        env.PARAX_PROJECT_SLUG = "other";
        expect(commandResult("terraform destroy")).toEqual({});
        env.PARAX_PROJECT_SLUG = "";
        expect(commandResult("terraform destroy", "/")).toEqual({});
    });

    test("preserves earlier built-in decisions and cleanup exceptions", () => {
        patterns(".*\n");
        expect(commandResult("rm -rf /").hookSpecificOutput?.permissionDecision).toBe("deny");
        expect(commandResult("rm -rf data").hookSpecificOutput).toMatchObject({
            permissionDecision: "ask", permissionDecisionReason: expect.stringContaining("recursive delete"),
        });
        expect(commandResult("rm -rf dist")).toEqual({});
    });

    test("asks if a present ParaX database cannot be read", () => {
        mkdirSync(join(env.PARAX_STATE_ROOT!, "parax.db"), {recursive: true});
        const result = commandResult("ls -la").hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("could not complete");
    });

    test("asks when the pattern matcher cannot run", () => {
        patterns("terraform\n");
        if (WINDOWS) {
            const preload = join(sandbox, "missing-grep.ts");
            writeFileSync(preload, "process.env.PATH = process.cwd();");
            env.BUN_OPTIONS = `--preload=${preload}`;
        } else {
            writeFileSync(join(sandbox, "grep"), "#!/bin/sh\nexit 3\n", {mode: 0o755});
            env.PATH = `${sandbox}${delimiter}${process.env.PATH}`;
        }
        const result = commandResult("terraform destroy").hookSpecificOutput!;
        expect(result.permissionDecision).toBe("ask");
        expect(result.permissionDecisionReason).toContain("could not complete");
    });

    test("treats pattern text only as data", () => {
        const sentinel = join(sandbox, "must-not-exist");
        patterns(`$(touch ${sentinel})\nterraform\n`);
        expect(commandResult("terraform destroy").hookSpecificOutput?.permissionDecision).toBe("ask");
        expect(existsSync(sentinel)).toBe(false);
    });
});
