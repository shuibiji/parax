/**
 * @fileoverview 执行生成 Skill 的前言脚本并验证状态输出和升级隔离
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {npmStub, type NpmStub} from "./helpers/npm-stub.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 取出生成器产出的启动脚本
 * @returns 可执行 Bash 正文
 */
function generatedPreambleBash(): string {
    return bashBlock(genPreambleBash("${PARAX_ROOT}", "${PARAX_ROOT}/bin/"), "genPreambleBash");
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
let npm: NpmStub;

beforeAll(() => {
    npm = npmStub(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
    home = mkdtempSync(join(tmpdir(), "parax-preamble-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-preamble-repo-"));
    Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "init"], {
        cwd: repo,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@t",
        },
    });
    const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
        cwd: repo,
        env: npm.env({
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
        }),
        stdout: "pipe",
        stderr: "pipe",
    });
    output = new TextDecoder().decode(child.stdout);
    status = child.exitCode ?? -1;
});

afterAll(() => {
    npm.dispose();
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

    test("uses the same script in every Skill's preamble", () => {
        for (const [skill, tier] of [["review", 2], ["plan", 2], ["learn", 1]] as const) {
            const preamble = genPreamble(tier, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", skill, "default", "claude", "claude");
            expect(bashBlock(preamble, skill), `${skill} preamble differs`).toBe(generatedPreambleBash());
        }
    });

    test("leaves formal project-directory creation to TypeScript writers", () => {
        const slug = echoed("SLUG");
        expect(slug).toBeDefined();
        expect(generatedPreambleBash()).not.toContain("mkdir -p ~/.parax/projects");
        expect(existsSync(join(home, ".parax", "projects", slug!))).toBe(false);
    });

    test("degrades and continues when the ParaX runtime is missing", () => {
        const isolatedHome = mkdtempSync(join(tmpdir(), "parax-preamble-missing-runtime-"));
        try {
            const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
                cwd: repo,
                env: {
                    ...process.env,
                    HOME: isolatedHome,
                    PARAX_ROOT: join(isolatedHome, "missing-runtime"),
                    PARAX_STATE_ROOT: join(isolatedHome, ".parax"),
                },
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(child.exitCode).toBe(0);
            const statusLines = child.stdout.toString().split("\n").filter((line) => /^[A-Z_]+: /.test(line));
            expect(statusLines).toHaveLength(1);
            expect(statusLines[0]).toStartWith("PARAX_RUNTIME: unavailable");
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
        "ROUTING_DECLINED",
        "EXPLAIN_LEVEL",
        "EXPLAIN_PROMPTED",
        "EXPLAIN_LEVEL_SET",
        "QUESTION_TUNING",
        "REPO_ROOT",
        "BRANCH",
        "SESSION_KIND",
        "ACTIVATED",
        "FIRST_LOOP_SHOWN",
        "FIRST_TASK",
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
        expect(slug!.length).toBeGreaterThan(0);
        expect(slug!).not.toContain("/");
        expect(slug!).toMatch(/^[A-Za-z0-9._-]+$/);
    });

    test("prints one supported SESSION_KIND", () => {
        expect(["spawned", "interactive"])
            .toContain(echoed("SESSION_KIND") ?? "<missing>");
    });

    test("prints true or false for boolean preferences", () => {
        for (const key of ["ROUTING_DECLINED", "EXPLAIN_LEVEL_SET", "QUESTION_TUNING"]) {
            expect(["true", "false"], `${key} is not true or false`)
                .toContain(echoed(key) ?? "<missing>");
        }
    });

    test("prints yes or no for marker states", () => {
        for (const key of ["HAS_ROUTING", "EXPLAIN_PROMPTED", "ACTIVATED", "FIRST_LOOP_SHOWN"]) {
            const value = echoed(key);
            expect(value, `${key} output is missing`).toBeDefined();
            expect(["yes", "no"], `${key} is not yes or no: ${value}`).toContain(value!);
        }
    });

    test("prints one supported EXPLAIN_LEVEL", () => {
        expect(["default", "terse"]).toContain(echoed("EXPLAIN_LEVEL") ?? "<missing>");
    });

    test("prints the real Git root as REPO_ROOT", () => {
        expect(echoed("REPO_ROOT")).toBe(repo);
    });

    test("prints the real branch name", () => {
        expect(echoed("BRANCH")).toBe(Bun.spawnSync(["git", "branch", "--show-current"], {cwd: repo}).stdout.toString().trim());
    });

    test("runs from a runtime path that contains a space", () => {
        const spaced = mkdtempSync(join(tmpdir(), "parax preamble space-"));
        try {
            const runtime = join(spaced, "parax runtime");
            mkdirSync(runtime);
            symlinkSync(join(ROOT, "bin"), join(runtime, "bin"));
            const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
                cwd: repo,
                env: npm.env({...process.env, HOME: home, PARAX_ROOT: runtime, PARAX_STATE_ROOT: join(home, ".parax")}),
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
            const gitEnv = {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"};
            Bun.spawnSync(["git", "init", "-q"], {cwd: detached});
            Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "init"], {cwd: detached, env: gitEnv});
            Bun.spawnSync(["git", "checkout", "-q", "--detach", "HEAD"], {cwd: detached});
            const child = Bun.spawnSync(["bash", "-c", generatedPreambleBash()], {
                cwd: detached,
                env: npm.env({...process.env, HOME: home, PARAX_ROOT: ROOT, PARAX_STATE_ROOT: join(home, ".parax")}),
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
        expect(output).not.toContain("UPGRADE_AVAILABLE");
    });

    test("delegates installation checks to the production upgrader and preserves failure", () => {
        const text = readFileSync(join(ROOT, "skills/upgrade/SKILL.md"), "utf8");
        expect(text).toContain("Missing/invalid ownership or conflicting sources stop the operation.");
        expect(text).toContain('bun "${PARAX_ROOT}/bin/parax-upgrade.ts"');
        expect(text).toContain("Nonzero, missing, or conflicting results: report the actual failure/state.");
    });
});

/**
 * 建一个运行时目录：bin 下默认链接到真实命令，指定的文件换成模拟脚本
 * @param overrides 要替换的命令文件名和模拟脚本内容
 * @returns 运行时目录
 */
function runtimeWith(overrides: Record<string, string>): string {
    const runtime = mkdtempSync(join(tmpdir(), "parax-preamble-runtime-"));
    mkdirSync(join(runtime, "bin"));
    for (const name of readdirSync(join(ROOT, "bin"))) {
        const target = join(runtime, "bin", name);
        if (name in overrides) {
            writeFileSync(target, overrides[name]!);
        } else {
            symlinkSync(join(ROOT, "bin", name), target);
        }
    }
    return runtime;
}

/**
 * 用指定运行时和状态目录执行一次生成的启动脚本
 * @param runtime 运行时目录
 * @param stateHome 作为 HOME 的临时目录
 * @param extra 额外的环境变量
 * @returns 退出码和标准输出
 */
function runPreamble(runtime: string, stateHome: string, extra: Record<string, string> = {}): {status: number; stdout: string} {
    const script = bashBlock(genPreambleBash("${PARAX_ROOT}", "${PARAX_ROOT}/bin/"), "genPreambleBash");
    const child = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: npm.env({
            ...process.env,
            HOME: stateHome,
            PARAX_ROOT: runtime,
            PARAX_STATE_ROOT: join(stateHome, ".parax"),
            ...extra,
        }),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {status: child.exitCode ?? -1, stdout: child.stdout.toString()};
}

/**
 * 在一组临时目录里运行回调，结束后全部删除
 * @param run 拿到运行时创建函数和 HOME 目录的回调
 */
function withTemp(run: (makeRuntime: (overrides: Record<string, string>) => string, stateHome: string) => void): void {
    const created: string[] = [];
    const stateHome = mkdtempSync(join(tmpdir(), "parax-preamble-state-"));
    created.push(stateHome);
    try {
        run((overrides) => {
            const runtime = runtimeWith(overrides);
            created.push(runtime);
            return runtime;
        }, stateHome);
    } finally {
        for (const directory of created) {
            rmSync(directory, {recursive: true, force: true});
        }
    }
}

describe("preamble stops on a missing project slug", () => {
    test("a failing slug command prints ERROR and exits 1", () => {
        withTemp((makeRuntime, stateHome) => {
            const result = runPreamble(makeRuntime({"parax-slug.ts": "process.exit(1);\n"}), stateHome);
            expect(result.status).toBe(1);
            expect(result.stdout).toContain("ERROR: unable to derive the ParaX project slug.");
            expect(result.stdout).not.toContain("SLUG:");
        });
    });

    test("an empty slug prints ERROR and exits 1", () => {
        withTemp((makeRuntime, stateHome) => {
            const result = runPreamble(makeRuntime({"parax-slug.ts": "process.stdout.write(\"\");\n"}), stateHome);
            expect(result.status).toBe(1);
            expect(result.stdout).toContain("ERROR: ParaX returned an empty project slug.");
        });
    });
});

describe("preamble state directory", () => {
    for (const projectSlug of ["", "fixed-project"]) {
        test(`rejects a relative state root before writing with ${projectSlug ? "an explicit" : "a derived"} slug`, () => {
            withTemp((makeRuntime, stateHome) => {
                const result = runPreamble(makeRuntime({}), stateHome, {
                    PARAX_STATE_ROOT: "relative",
                    PARAX_PROJECT_SLUG: projectSlug,
                });
                expect({status: result.status, stateDirectoryCreated: existsSync(join(repo, "relative"))})
                    .toEqual({status: 1, stateDirectoryCreated: false});
                expect(result.stdout).toContain("ERROR: unable to derive the ParaX project slug.");
                expect(result.stdout).not.toContain("SLUG:");
                expect(existsSync(join(stateHome, ".parax"))).toBe(false);
            });
        });
    }
});

describe("preamble first-run markers", () => {
    test("first run prints no and writes .activated, second run prints yes and writes the loop-tip marker", () => {
        withTemp((makeRuntime, stateHome) => {
            const runtime = makeRuntime({});
            const state = join(stateHome, ".parax");
            const first = runPreamble(runtime, stateHome);
            expect(first.status).toBe(0);
            expect(first.stdout).toContain("ACTIVATED: no");
            expect(existsSync(join(state, ".activated"))).toBe(true);
            expect(existsSync(join(state, ".first-loop-tip-shown"))).toBe(false);
            const second = runPreamble(runtime, stateHome);
            expect(second.stdout).toContain("ACTIVATED: yes");
            expect(second.stdout).toContain("FIRST_LOOP_SHOWN: no");
            expect(existsSync(join(state, ".first-loop-tip-shown"))).toBe(true);
            expect(runPreamble(runtime, stateHome).stdout).toContain("FIRST_LOOP_SHOWN: yes");
        });
    });

    test("a failing first-task detector leaves FIRST_TASK empty and still writes the marker", () => {
        withTemp((makeRuntime, stateHome) => {
            const result = runPreamble(makeRuntime({"parax-first-task-detect.ts": "process.exit(1);\n"}), stateHome);
            expect(result.status).toBe(0);
            expect(result.stdout).toMatch(/^FIRST_TASK: $/m);
            expect(existsSync(join(stateHome, ".parax", ".activated"))).toBe(true);
        });
    });
});

describe("preamble project learnings", () => {
    /**
     * 生成模拟的经验命令：stats 返回指定条数，search 打印收到的参数
     * @param rawCount stats 返回的历史记录条数
     */
    function learningStub(rawCount: number): string {
        return `if (process.argv[2] === "stats") {
    process.stdout.write('{"rawCount":${rawCount}}');
} else {
    process.stdout.write(JSON.stringify(process.argv.slice(2)));
}
`;
    }

    test("zero learnings prints the count and runs no search", () => {
        withTemp((makeRuntime, stateHome) => {
            const result = runPreamble(makeRuntime({"parax-learning.ts": learningStub(0)}), stateHome);
            expect(result.stdout).toMatch(/^LEARNINGS: 0$/m);
            expect(result.stdout).not.toContain("\"search\"");
        });
    });

    test("more than five learnings prints the count and the top three search results", () => {
        withTemp((makeRuntime, stateHome) => {
            const result = runPreamble(makeRuntime({"parax-learning.ts": learningStub(6)}), stateHome);
            expect(result.stdout).toMatch(/^LEARNINGS: 6\n\["search","--limit","3"\]$/m);
        });
    });

    test("a stats failure prints the reason, is not counted as zero and skips the search", () => {
        withTemp((makeRuntime, stateHome) => {
            const stub = `if (process.argv[2] === "stats") {
    process.stderr.write("ledger broken");
    process.exit(1);
}
process.stdout.write("SEARCHED");
`;
            const result = runPreamble(makeRuntime({"parax-learning.ts": stub}), stateHome);
            expect(result.status).toBe(0);
            expect(result.stdout).toContain("LEARNINGS: error ledger broken");
            expect(result.stdout).not.toMatch(/^LEARNINGS: 0$/m);
            expect(result.stdout).not.toContain("SEARCHED");
        });
    });

    test("a search failure prints the reason without listing results and the preamble continues", () => {
        withTemp((makeRuntime, stateHome) => {
            const stub = `if (process.argv[2] === "stats") {
    process.stdout.write('{"rawCount":6}');
} else {
    process.stderr.write("search broke");
    process.exit(1);
}
`;
            const result = runPreamble(makeRuntime({"parax-learning.ts": stub}), stateHome);
            expect(result.status).toBe(0);
            expect(result.stdout).toMatch(/^LEARNINGS: 6\nLEARNINGS: search error search broke$/m);
        });
    });
});
