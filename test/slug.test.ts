/**
 * @fileoverview 验证项目标识和分支名称清洗的命令行行为
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";
import {projectDir, sanitizeBranch, slugify} from "../bin/parax-slug.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-slug.ts");

/**
 * 执行项目标识命令
 * @param args 命令行参数
 * @returns 标准输出
 */
function cli(...args: string[]): string {
    const process = Bun.spawnSync(["bun", BIN, ...args], {
        cwd: ROOT,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(process.exitCode).toBe(0);
    return process.stdout.toString();
}

describe("project slug", () => {
    test("derives a non-empty slug without arguments", () => {
        const output = cli();
        expect(output.length).toBeGreaterThan(0);
        expect(output).not.toBe("unknown");
    });

    test("matches the slug derived from the Git remote", () => {
        const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
            cwd: ROOT,
            stdout: "pipe",
            stderr: "pipe",
        });
        const url = remote.stdout.toString().trim();
        expect(cli()).toBe(cli(url));
    });

    test("removes path traversal segments", () => {
        expect(slugify("../../../etc")).toBe("etc");
        expect(slugify("../../../etc")).not.toContain("/");
        expect(slugify("../../../etc")).not.toContain("..");
    });

    test("blocks path traversal when building the project directory", () => {
        expect(projectDir("../../../etc")).toBe("~/.parax/projects/etc");
        expect(projectDir("../../../etc")).not.toContain("..");
    });

    test("keeps valid project slugs idempotent", () => {
        for (const slug of ["skills-parax", "owner-repo", "a.b_c-d", "unknown"]) {
            expect(slugify(slug)).toBe(slug);
            expect(projectDir(slug)).toBe(`~/.parax/projects/${slug}`);
        }
    });

    test("extracts owner and repository from common Git URL forms", () => {
        expect(slugify("git@github.com:owner/repo.git")).toBe("owner-repo");
        expect(slugify("https://github.com/owner/repo.git")).toBe("owner-repo");
        expect(slugify("ssh://git@host.com/owner/repo")).toBe("owner-repo");
        expect(slugify("github.com:owner/repo.git")).toBe("owner-repo");
    });

    test("does not parse Windows drive paths as SCP addresses", () => {
        expect(slugify("C:/Users/x/proj")).toBe("proj");
    });

    test("uses the final segment of an ordinary directory path", () => {
        expect(slugify("/home/user/myproject")).toBe("myproject");
    });

    test("emits only safe slug characters", () => {
        const dirty = slugify("a/b\\c;d`e$f'g\"h i");
        expect(dirty).toMatch(/^[a-zA-Z0-9._-]*$/);
    });
});

describe("branch name sanitization", () => {
    test("converts slashes and uppercase letters to lowercase hyphens", () => {
        expect(sanitizeBranch("feature/Auth")).toBe("feature-auth");
    });

    test("returns unknown for empty or invalid input", () => {
        expect(sanitizeBranch("")).toBe("unknown");
        expect(sanitizeBranch("///")).toBe("unknown");
    });

    test("uses the same sanitizer in the branch subcommand", () => {
        expect(cli("branch", "feature/Auth")).toBe("feature-auth");
    });
});
