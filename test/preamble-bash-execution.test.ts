/**
 * @fileoverview 执行生成 Skill 的前言脚本并验证状态输出和升级隔离
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {npmStub, FOREIGN_NPM_PACKAGE, type NpmStub} from "./helpers/npm-stub.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 提取指定 Skill 的前言脚本
 * @param skill Skill 名称
 * @returns 可执行 Bash 正文
 */
function extractPreambleBash(skill: string): string {
    const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    const match = /## Preamble \(run first\)\n\n```bash\n([\s\S]*?)```/.exec(text);
    if (!match) {
        throw new Error(`${skill}/SKILL.md has no preamble Bash block`);
    }
    return match[1]!;
}

let home = "";
let repo = UNINITIALIZED_DIR;
let output = "";
let status = 0;
let npm: NpmStub;

beforeAll(() => {
    npm = npmStub(FOREIGN_NPM_PACKAGE.version);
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
    const child = Bun.spawnSync(["bash", "-c", extractPreambleBash("review")], {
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

    test("uses the same script across generated Skills", () => {
        const base = extractPreambleBash("review");
        for (const skill of ["plan", "implement", "ship", "codex", "learn", "plan-tune", "upgrade"]) {
            expect(extractPreambleBash(skill), `${skill} preamble differs from review`)
                .toBe(base);
        }
    });

    test("leaves formal project-directory creation to TypeScript writers", () => {
        const slug = echoed("SLUG");
        expect(slug).toBeDefined();
        expect(extractPreambleBash("review")).not.toContain("mkdir -p ~/.parax/projects");
        expect(existsSync(join(home, ".parax", "projects", slug!))).toBe(false);
    });

    test("stops when the ParaX runtime is missing", () => {
        const isolatedHome = mkdtempSync(join(tmpdir(), "parax-preamble-missing-runtime-"));
        try {
            const child = Bun.spawnSync(["bash", "-c", extractPreambleBash("review")], {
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
            expect(child.exitCode).not.toBe(0);
            expect(child.stdout.toString()).toContain("ERROR: parax runtime not installed");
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
        "PARAX_PLAN_MODE",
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
        expect(["spawned", "headless", "interactive"])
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

    test("prints one supported PARAX_PLAN_MODE", () => {
        expect(["active", "inactive"]).toContain(echoed("PARAX_PLAN_MODE") ?? "<missing>");
    });

    test("prints the real Git root as REPO_ROOT", () => {
        expect(echoed("REPO_ROOT")).toBe(repo);
    });

    test("prints the real branch name", () => {
        expect(echoed("BRANCH")).toMatch(/^(main|master)$/);
    });
});

describe("upgrade identity isolation", () => {
    test("does not report an unrelated package as UPGRADE_AVAILABLE", () => {
        expect(output, "Preamble reported a foreign package as an upgrade")
            .not.toContain("UPGRADE_AVAILABLE");
    });

    test("returns immediately when the remote package description differs", () => {
        const source = readFileSync(join(ROOT, "bin/parax-upgrade-check.ts"), "utf8");
        expect(source).toMatch(/gotDesc !== wantDesc/);
        expect(source, "Identity mismatch does not return immediately").toMatch(
            /gotDesc !== wantDesc\) \{\s*return \{kind: "identity-mismatch"\};\s*\}/,
        );
    });

    test("delegates identity checks to the production upgrader and stops on failure", () => {
        const text = readFileSync(join(ROOT, "skills/upgrade/SKILL.md"), "utf8");
        expect(text).toContain(
            "Every mode verifies package/source identity before changing anything",
        );
        expect(text).toContain("bun ${PARAX_ROOT}/bin/parax-upgrade.ts");
        expect(text).toMatch(/Exit non-zero → \*\*STOP\. Do not claim success/);
    });
});
