/**
 * @fileoverview 执行生成 Skill 的前言脚本并验证状态输出和升级隔离
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {releaseServer, UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

const ROOT = join(import.meta.dir, "..");
const {PARAX_PROJECT_SLUG: _parentSlug, ...baseEnv} = process.env;

/**
 * 取出生成器产出的启动脚本
 * @returns 可执行 Bash 正文
 */
function generatedPreambleBash(): string {
    return bashBlock(genPreambleBash("${PARAX_ROOT}/bin/"), "genPreambleBash");
}

/**
 * 从前言文字里取出启动脚本的 Bash 正文
 * @param text 含前言的文字
 * @param source 报错时说明来源
 * @returns 可执行 Bash 正文
 */
function bashBlock(text: string, source: string): string {
    const match = /## Preamble \(run first\)\n\n```bash\n([\s\S]*?)```/.exec(text);
    if (!match) {
        throw new Error(`${source} has no preamble Bash block`);
    }
    return match[1]!;
}

let home = "";
let repo = UNINITIALIZED_DIR;
let output = "";
let status = 0;

/**
 * 在临时 HOME 中准备 Git 仓库，失败时显示对应命令的错误
 * @param directory 测试仓库目录
 * @param args Git 命令参数
 */
function prepareGit(directory: string, ...args: string[]): void {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: directory,
        env: {
            PATH: process.env.PATH!,
            HOME: home,
            TMPDIR: home,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
        stderr: "pipe",
    });
    expect(result.exitCode, `git ${args.join(" ")}: ${result.stderr.toString()}`).toBe(0);
}

beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "parax-preamble-home-"));
    mkdirSync(join(home, ".parax"));
    const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "update_check", "false"], {env: {...baseEnv, HOME: home, PARAX_STATE_ROOT: join(home, ".parax")}});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
    repo = join(home, "repo ");
    mkdirSync(repo);
    prepareGit(repo, "init", "-q");
    prepareGit(repo, "commit", "-q", "--allow-empty", "-m", "init");
    const cwd = join(repo, "src");
    mkdirSync(cwd);
    const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
        cwd,
        env: {
            ...baseEnv,
            HOME: home,
            TMPDIR: home,
            PARAX_SESSION_KIND: "interactive",
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    output = new TextDecoder().decode(child.stdout);
    status = child.exitCode ?? -1;
});

afterAll(() => {
    for (const directory of [home, repo]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

/**
 * 读取前言输出中的状态值
 * @param key 状态键
 * @returns 状态值或空值
 */
function echoed(key: string): string | undefined {
    const match = new RegExp(`^${key}: ?(.*)$`, "m").exec(output);
    return match?.[1];
}

describe("preamble Bash execution", () => {
    test("exits successfully", () => {
        expect(status, `Preamble Bash failed:\n${output.slice(0, 600)}`).toBe(0);
    });

    test("uses the same script in both preamble tiers", () => {
        for (const tier of [1, 2] as const) {
            const preamble = genPreamble(tier, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "review", "claude", "claude");
            expect(bashBlock(preamble, `tier ${tier}`), `Tier ${tier} preamble differs`).toBe(generatedPreambleBash());
        }
    });

    test("leaves formal project-directory creation to TypeScript writers", () => {
        const slug = echoed("SLUG");
        expect(slug).toBeDefined();
        expect(generatedPreambleBash()).not.toContain("mkdir -p ~/.parax/projects");
        expect(existsSync(join(home, ".parax", "projects", slug!))).toBe(false);
        expect(existsSync(join(home, ".parax", "slug-cache"))).toBe(false);
    });

    test("degrades and continues when the ParaX runtime is missing", () => {
        const isolatedHome = mkdtempSync(join(tmpdir(), "parax-preamble-missing-runtime-"));
        try {
            const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
                cwd: repo,
                env: {
                    ...baseEnv,
                    HOME: isolatedHome,
                    PARAX_ROOT: join(isolatedHome, "missing-runtime"),
                    PARAX_STATE_ROOT: join(isolatedHome, ".parax"),
                },
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(child.exitCode).toBe(0);
            expect(child.stdout.toString()).toBe(`PARAX_RUNTIME: unavailable (${isolatedHome}/missing-runtime/bin/parax-preamble-start.ts not found)\n`);
            expect(child.stderr.toString()).toBe("");
            expect(existsSync(join(isolatedHome, ".parax", "projects"))).toBe(false);
        } finally {
            rmSync(isolatedHome, {recursive: true, force: true});
        }
    });
});

describe("preamble state output", () => {
    const required = [
        "SLUG",
        "HAS_ROUTING",
        "ROUTING_STATUS",
        "ROUTING_DECLINED",
        "BRANCH",
        "SESSION_KIND",
    ];

    for (const key of required) {
        test(`prints ${key}`, () => {
            expect(echoed(key), `${key} output is missing`).toBeDefined();
        });
    }
});

describe("preamble output value domains", () => {
    test("prints a non-empty filename-safe SLUG", () => {
        const slug = echoed("SLUG");
        expect(slug).toBeDefined();
        expect(slug).toBe("repo");
        expect(slug!).not.toContain("/");
        expect(slug!).toMatch(/^[A-Za-z0-9._-]+$/);
    });

    test("prints one supported SESSION_KIND", () => {
        expect(["spawned", "interactive"])
            .toContain(echoed("SESSION_KIND") ?? "<missing>");
    });

    test("prints true or false for ROUTING_DECLINED", () => {
        expect(["true", "false"]).toContain(echoed("ROUTING_DECLINED") ?? "<missing>");
    });

    test("prints yes or no for HAS_ROUTING", () => {
        expect(["yes", "no"]).toContain(echoed("HAS_ROUTING") ?? "<missing>");
    });

    test("uses the real Git root for project routing without printing REPO_ROOT", () => {
        expect(echoed("REPO_ROOT")).toBeUndefined();
        expect(JSON.parse(echoed("ROUTING_STATUS")!).project.path).toBe(join(repo, "CLAUDE.md"));
    });

    test("prints the real branch name", () => {
        const branch = Bun.spawnSync(["git", "branch", "--show-current"], {cwd: repo});
        expect(branch.exitCode, branch.stderr.toString()).toBe(0);
        expect(echoed("BRANCH")).toBe(branch.stdout.toString().trim());
    });

    test("runs from a runtime path that contains a space", () => {
        const spaced = mkdtempSync(join(tmpdir(), "parax preamble space-"));
        try {
            const runtime = join(spaced, "parax runtime");
            mkdirSync(runtime);
            symlinkSync(join(ROOT, "bin"), join(runtime, "bin"), process.platform === "win32" ? "junction" : "dir");
            const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
                cwd: repo,
                env: {...baseEnv, HOME: home, PARAX_ROOT: runtime, PARAX_STATE_ROOT: join(home, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(child.exitCode, child.stdout.toString()).toBe(0);
            expect(child.stdout.toString()).toMatch(/^SLUG: \S+$/m);
        } finally {
            rmSync(spaced, {recursive: true, force: true});
        }
    });

    test("prints unknown as the branch on a detached HEAD", () => {
        const detached = mkdtempSync(join(tmpdir(), "parax-preamble-detached-"));
        try {
            prepareGit(detached, "init", "-q");
            prepareGit(detached, "commit", "-q", "--allow-empty", "-m", "init");
            prepareGit(detached, "checkout", "-q", "--detach", "HEAD");
            const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
                cwd: detached,
                env: {...baseEnv, HOME: home, TMPDIR: home, PARAX_ROOT: ROOT, PARAX_STATE_ROOT: join(home, ".parax")},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(child.exitCode, child.stderr.toString()).toBe(0);
            expect(child.stdout.toString()).toContain("BRANCH: unknown\n");
        } finally {
            rmSync(detached, {recursive: true, force: true});
        }
    });
});

describe("upgrade check delegation", () => {
    test("does not offer an upgrade when the published version equals the local version", () => {
        withTemp(stateHome => {
            const site = releaseServer(stateHome);
            try {
                const local = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
                writeFileSync(join(stateHome, "VERSION"), local + "\n");
                const result = runPreamble(ROOT, stateHome, {PARAX_SESSION_KIND: "interactive", PARAX_RELEASE_BASE_URL: site.baseUrl});
                expect(result.status, result.stderr).toBe(0);
                expect(result.stdout).not.toContain("UPGRADE_AVAILABLE");
                expect(readFileSync(join(stateHome, "requests"), "utf8")).toBe("/latest/download/VERSION\n");
                const cache = JSON.parse(readFileSync(join(stateHome, ".parax", "last-update-check"), "utf8"));
                expect(cache).toMatchObject({token: "UP_TO_DATE", baseUrl: site.baseUrl, local});
            } finally {
                site.stop();
            }
        });
    });
});

/**
 * 用指定运行时和状态目录执行一次生成的启动脚本
 * @param runtime 运行时目录
 * @param stateHome 作为 HOME 的临时目录
 * @param extra 额外的环境变量
 * @returns 退出码、标准输出和标准错误
 */
function runPreamble(runtime: string, stateHome: string, extra: Record<string, string> = {}): {status: number; stdout: string; stderr: string} {
    const script = bashBlock(genPreambleBash("${PARAX_ROOT}/bin/"), "genPreambleBash");
    const child = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: {
            ...baseEnv,
            PARAX_RELEASE_BASE_URL: "http://127.0.0.1:1",
            HOME: stateHome,
            PARAX_ROOT: runtime,
            CLAUDE_CONFIG_DIR: join(stateHome, ".claude"),
            PARAX_STATE_ROOT: join(stateHome, ".parax"),
            ...extra,
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {status: child.exitCode ?? -1, stdout: child.stdout.toString(), stderr: child.stderr.toString()};
}

/**
 * 在临时 HOME 中运行启动测试
 * @param run 需要隔离状态的测试步骤
 */
function withTemp(run: (stateHome: string) => void): void {
    const stateHome = mkdtempSync(join(tmpdir(), "parax-preamble-state-"));
    try {
        run(stateHome);
    } finally {
        rmSync(stateHome, {recursive: true, force: true});
    }
}

describe("preamble state directory", () => {
    for (const projectSlug of ["", "fixed-project"]) {
        test(`rejects a relative state root before writing with ${projectSlug ? "an explicit" : "a derived"} slug`, () => {
            withTemp((stateHome) => {
                const result = runPreamble(ROOT, stateHome, {
                    PARAX_STATE_ROOT: "relative",
                    PARAX_PROJECT_SLUG: projectSlug,
                });
                expect({status: result.status, stateDirectoryCreated: existsSync(join(repo, "relative"))})
                    .toEqual({status: 1, stateDirectoryCreated: false});
                expect(result.stderr).toBe("ParaX state root must be absolute\n");
                expect(result.stdout).toBe("ERROR: unable to derive the ParaX project slug.\n");
                expect(existsSync(join(stateHome, ".parax"))).toBe(false);
            });
        });
    }
});

describe("startup session boundaries", () => {
    test("leaves the upgrade marker for the next interactive session and never prefetches learnings", () => {
        withTemp((stateHome) => {
            const state = join(stateHome, ".parax");
            mkdirSync(state);
            const marker = join(state, "just-upgraded-from");
            writeFileSync(marker, "0.1.0\n");
            const local = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
            writeFileSync(join(state, "last-update-check"), JSON.stringify({token: "UPGRADE_AVAILABLE", baseUrl: "http://127.0.0.1:1", local, remote: "9.9.9", ts: Date.now()}) + "\n");
            mkdirSync(join(stateHome, ".claude"));
            const instructions = join(stateHome, ".claude", "CLAUDE.md");
            writeFileSync(instructions, Buffer.from([0xff]));
            writeFileSync(join(state, "parax.db"), "broken");
            const snooze = join(state, "update-snoozed");
            writeFileSync(snooze, "9.9.9 1 1\n");
            const spawned = runPreamble(ROOT, stateHome, {PARAX_SESSION_KIND: "spawned"});
            expect(spawned.status).toBe(0);
            expect(spawned.stderr).toBe("");
            expect(spawned.stdout).toMatch(/^SLUG: \S+\nBRANCH: .+\nSESSION_KIND: spawned\n$/);
            expect(readFileSync(marker, "utf8")).toBe("0.1.0\n");
            expect(readFileSync(snooze, "utf8")).toBe("9.9.9 1 1\n");
            rmSync(join(state, "parax.db"));
            const interactive = runPreamble(ROOT, stateHome, {PARAX_SESSION_KIND: "other"});
            expect(interactive.status).toBe(0);
            expect(interactive.stdout).toContain("SESSION_KIND: interactive\n");
            expect(interactive.stdout).toEndWith(`JUST_UPGRADED 0.1.0 ${local}\nUPGRADE_AVAILABLE ${local} 9.9.9\n`);
            expect(interactive.stderr).toContain(`routing instructions are not valid UTF-8 at ${instructions}`);
            expect(interactive.stdout).not.toContain("LEARNINGS:");
            expect(existsSync(marker)).toBe(false);
        });
    });
});
