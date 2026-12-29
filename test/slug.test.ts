/**
 * @fileoverview 验证项目代号的推导顺序、代号记录的读写，以及各命令共用同一个项目目录
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {ensureProject, findProject, projectStateDir, withParaxDb, withParaxDbReadOnly, withProjectRead} from "../lib/db";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {deriveSlug, paraxStateRoot, slugCacheKey, slugify} from "../lib/config/settings.ts";
import {sanitizeBranch} from "../lib/git-repo.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-slug.ts");
const SETTINGS = join(ROOT, "lib/config/settings.ts");
const dirs: string[] = [];

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

/**
 * 建一组隔离的测试仓库目录、家目录和状态目录
 * @returns 测试仓库目录、家目录和状态目录
 */
function sandbox(): {fixtures: string; home: string; state: string} {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "parax-slug-")));
    dirs.push(root);
    mkdirSync(join(root, "home"));
    mkdirSync(join(root, "fx"));
    return {fixtures: join(root, "fx"), home: join(root, "home"), state: join(root, "state")};
}

/**
 * 在隔离环境里运行命令
 * @param cwd 工作目录
 * @param fx 隔离目录
 * @param args 命令和参数
 * @param extra 额外的环境变量
 * @param stdin 标准输入正文
 * @returns 退出码、标准输出和标准错误
 */
function run(
    cwd: string,
    fx: {home: string; state: string},
    args: string[],
    extra: Record<string, string> = {},
    stdin?: string,
): {code: number; out: string; err: string} {
    const env = {PATH: process.env.PATH, HOME: fx.home, TMPDIR: fx.home, PARAX_STATE_ROOT: fx.state, ...extra};
    const result = Bun.spawnSync(args, {
        cwd,
        env,
        stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString()};
}

/**
 * 在指定目录算出项目代号
 * @param cwd 工作目录
 * @param fx 隔离目录
 * @param extra 额外的环境变量
 * @returns 打印出的项目代号
 */
function slugIn(cwd: string, fx: {home: string; state: string}, extra: Record<string, string> = {}): string {
    const result = run(cwd, fx, ["bun", BIN], extra);
    expect(result.code, result.err).toBe(0);
    return result.out;
}

/**
 * 运行 git 命令，失败就让测试失败
 * @param args git 参数
 */
function git(args: string[]): void {
    const result = Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...args], {
        env: {PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null"},
        stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 建一个 Git 仓库，可选加上 origin
 * @param dir 仓库目录
 * @param origin origin 地址
 * @returns 仓库目录
 */
function makeRepo(dir: string, origin?: string): string {
    mkdirSync(dir, {recursive: true});
    git(["init", "-q", "-b", "main", dir]);
    if (origin !== undefined) {
        git(["-C", dir, "remote", "add", "origin", origin]);
    }
    return dir;
}

/**
 * 返回某个目录的代号记录文件
 * @param state 状态目录
 * @param dir 当前目录
 * @returns 记录文件路径
 */
function cacheFile(state: string, dir: string): string {
    return join(state, "slug-cache", slugCacheKey(dir));
}

/**
 * 预先写入某个目录的代号记录
 * @param state 状态目录
 * @param dir 当前目录
 * @param slug 记录的代号
 */
function seedCache(state: string, dir: string, slug: string): void {
    mkdirSync(join(state, "slug-cache"), {recursive: true});
    writeFileSync(cacheFile(state, dir), slug);
}

describe("project slug from the Git remote", () => {
    test("cold reads recognize the primary remote and mirrors without persisting a cache", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "clone"), "git@EXAMPLE.com:team/Core.git");
        const read = [process.execPath, "-e", `import {deriveSlug} from ${JSON.stringify(SETTINGS)}; process.stdout.write(deriveSlug())`];
        expect(run(repo, fx, read)).toEqual({code: 0, out: "team-Core", err: ""});
        expect(existsSync(fx.state)).toBe(false);
        withParaxDb(fx.state, (db) => ensureProject(db, {
            slug: "custom", gitRemote: "https://example.com/team/Core", mirrorRemotes: ["git@mirror.test:alias/project.git"],
        }));
        expect(run(repo, fx, read)).toEqual({code: 0, out: "custom", err: ""});
        git(["-C", repo, "remote", "set-url", "origin", "https://mirror.test/alias/project.git"]);
        expect(run(repo, fx, read)).toEqual({code: 0, out: "custom", err: ""});
        expect(existsSync(join(fx.state, "slug-cache"))).toBe(false);
        writeFileSync(join(fx.state, "parax.db"), "broken");
        expect(run(repo, fx, read)).toEqual({code: 0, out: "alias-project", err: ""});
        expect(readFileSync(join(fx.state, "parax.db"), "utf8")).toBe("broken");
    });

    test.each([false, true])("a different origin requires an explicit slug even with a matching name (cached: %s)", cached => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "clone"), "https://example.test/b/team/app.git");
        withParaxDb(fx.state, db => ensureProject(db, {
            slug: "team-app", gitRemote: "https://example.test/a/team/app.git", mirrorRemotes: ["git@mirror.test:team/app.git"],
        }));
        if (cached) {
            seedCache(fx.state, repo, "team-app");
        }
        const rejected = run(repo, fx, [process.execPath, BIN]);
        expect(rejected).toMatchObject({code: 1, out: "", err: expect.stringContaining("PARAX_PROJECT_SLUG")});
        expect(existsSync(cacheFile(fx.state, repo))).toBe(cached);
        if (cached) {
            expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("team-app");
        }
        expect(slugIn(repo, fx, {PARAX_PROJECT_SLUG: "team-app"})).toBe("team-app");
        git(["-C", repo, "remote", "set-url", "origin", "https://mirror.test/team/app"]);
        expect(slugIn(repo, fx)).toBe("team-app");
    });

    test("decision writes register the full remote and reject a namesake repository", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "clone"), "ssh://git@EXAMPLE.test:2222/group/team/app.git");
        const write = [process.execPath, join(ROOT, "bin/parax-decision.ts"), "write"];
        const result = run(repo, fx, write, {}, JSON.stringify({decision: "Use the project index"}));
        expect(result.code, result.err).toBe(0);
        expect(withParaxDbReadOnly(fx.state, db => findProject(db, "team-app")?.git_remote)).toBe("example.test:2222/group/team/app");
        git(["-C", repo, "remote", "set-url", "origin", "https://other.test/team/app.git"]);
        expect(run(repo, fx, [process.execPath, BIN])).toMatchObject({code: 1, err: expect.stringContaining("different Git remote")});
    });

    test("learning writes keep explicit slugs unbound and reuse registered mirrors without changing the primary", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "clone"), "git@mirror.test:alias/project.git");
        const log = [process.execPath, join(ROOT, "bin/parax-learning.ts"), "log"];
        const input = JSON.stringify({type: "pattern", key: "remote", insight: "Shared repository", confidence: 8});
        expect(run(repo, fx, log, {PARAX_PROJECT_SLUG: "manual"}, input).code).toBe(0);
        expect(withParaxDbReadOnly(fx.state, db => findProject(db, "manual"))).toMatchObject({git_remote: null});
        const project = withParaxDb(fx.state, db => ensureProject(db, {
            slug: "custom", gitRemote: "https://primary.test/team/app.git", mirrorRemotes: ["https://mirror.test/alias/project"],
        }));
        const logged = run(repo, fx, log, {}, input);
        expect(logged.code, logged.err).toBe(0);
        expect(withProjectRead(fx.state, "custom", (db, id) => db.query("SELECT topic_key FROM parax_learnings WHERE project_id = ?").values(id)))
            .toEqual([["remote"]]);
        expect(withParaxDbReadOnly(fx.state, db => findProject(db, "custom"))).toEqual(project);
    });

    test("https and ssh remotes with or without .git give owner-repo", () => {
        const fx = sandbox();
        for (const [name, origin] of [
            ["a", "https://github.com/acme/widgets.git"],
            ["b", "https://github.com/acme/widgets"],
            ["c", "git@github.com:acme/widgets.git"],
        ] as const) {
            expect(slugIn(makeRepo(join(fx.fixtures, name), origin), fx)).toBe("acme-widgets");
        }
    });

    test("a git worktree of a clone resolves to the clone's owner-repo", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "clone"), "https://github.com/acme/widgets.git");
        git(["-C", repo, "commit", "-q", "--allow-empty", "-m", "init"]);
        const worktree = join(fx.fixtures, "worktree");
        git(["-C", repo, "worktree", "add", "-q", "-b", "wt", worktree]);
        expect(slugIn(worktree, fx)).toBe("acme-widgets");
    });

    test("a nested inner repo, with or without its own remote, resolves to the outer repo", () => {
        const fx = sandbox();
        const outer = makeRepo(join(fx.fixtures, "outer"), "https://github.com/acme/outer.git");
        expect(slugIn(makeRepo(join(outer, "vendor", "plain")), fx)).toBe("acme-outer");
        expect(slugIn(makeRepo(join(outer, "vendor", "own"), "https://github.com/other/inner.git"), fx)).toBe("acme-outer");
    });

    test("a stray empty .git above a real clone does not replace its remote", () => {
        const fx = sandbox();
        const strayHome = join(fx.fixtures, "strayhome");
        mkdirSync(join(strayHome, ".git"), {recursive: true});
        expect(slugIn(makeRepo(join(strayHome, "git", "proj"), "https://github.com/acme/widgets"), fx)).toBe("acme-widgets");
    });

    test.each(["..", "..."])("an origin of %s falls back to the directory name", (origin) => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "dotty"), origin);
        expect(slugIn(repo, fx)).toBe("dotty");
        expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("dotty");
    });
});

describe("project slug without a remote", () => {
    test("a subdirectory with only build output resolves to the outermost project root", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "loadout"));
        mkdirSync(join(repo, "site", ".vercel"), {recursive: true});
        expect(slugIn(join(repo, "site"), fx)).toBe("loadout");
        const wrapper = join(fx.fixtures, "wrapper");
        mkdirSync(join(wrapper, "pkg", "node_modules"), {recursive: true});
        writeFileSync(join(wrapper, "package.json"), "{}\n");
        expect(slugIn(join(wrapper, "pkg"), fx)).toBe("wrapper");
    });

    test("a README marks the root only when no stronger marker exists on the way up", () => {
        const fx = sandbox();
        const weak = join(fx.fixtures, "docs-root");
        mkdirSync(join(weak, "app", ".vercel"), {recursive: true});
        writeFileSync(join(weak, "README.md"), "# docs\n");
        expect(slugIn(join(weak, "app"), fx)).toBe("docs-root");
        const parent = join(fx.fixtures, "readme-parent");
        mkdirSync(parent, {recursive: true});
        writeFileSync(join(parent, "README.md"), "# parent\n");
        expect(slugIn(makeRepo(join(parent, "vendored")), fx)).toBe("vendored");
    });

    test("with no marker anywhere the current directory name is used", () => {
        const fx = sandbox();
        const plain = join(fx.fixtures, "plain-folder");
        mkdirSync(plain);
        expect(slugIn(plain, fx)).toBe("plain-folder");
    });

    test("a project root whose name has no allowed characters falls back to the current directory name", () => {
        const fx = sandbox();
        const web = join(makeRepo(join(fx.fixtures, "项目")), "web");
        mkdirSync(web);
        expect(slugIn(web, fx)).toBe("web");
        expect(readFileSync(cacheFile(fx.state, web), "utf8")).toBe("web");
    });

    test("a directory name with no allowed characters gives unknown and writes no record", () => {
        const fx = sandbox();
        const named = join(fx.fixtures, "项目");
        mkdirSync(named);
        expect(slugIn(named, fx)).toBe("unknown");
        expect(existsSync(cacheFile(fx.state, named))).toBe(false);
    });
});

describe("project slug records", () => {
    test.each([".", "..", "..."])("rejects a dot-only override %s without writing a record", (value) => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        expect(run(repo, fx, ["bun", BIN], {PARAX_PROJECT_SLUG: value}))
            .toEqual({code: 1, out: "", err: "Invalid project slug\n"});
        expect(existsSync(cacheFile(fx.state, repo))).toBe(false);
    });

    test.each(["", " ", "!!!"])("falls back without writing a record when override %s cleans to empty", (value) => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        expect(slugIn(repo, fx, {PARAX_PROJECT_SLUG: value})).toBe("acme-widgets");
        expect(existsSync(cacheFile(fx.state, repo))).toBe(false);
    });

    test("replaces a dot-only record with the remote slug", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        seedCache(fx.state, repo, "..");
        expect(slugIn(repo, fx)).toBe("acme-widgets");
        expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("acme-widgets");
    });

    test("skips dot-only project and current directory names after cleaning", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "...!"));
        const web = join(repo, "web");
        mkdirSync(web);
        expect(slugIn(web, fx)).toBe("web");
        expect(slugIn(repo, fx)).toBe("unknown");
        expect(existsSync(cacheFile(fx.state, repo))).toBe(false);
    });

    test("underscores and directory separators keep distinct slug records", () => {
        const fx = sandbox();
        const first = makeRepo(join(fx.fixtures, "a_b", "c"), "https://example.com/team/first.git");
        const second = makeRepo(join(fx.fixtures, "a", "b_c"), "https://example.com/team/second.git");
        expect(slugIn(first, fx)).toBe("team-first");
        expect(slugIn(second, fx)).toBe("team-second");
        expect(readdirSync(join(fx.state, "slug-cache"))).toHaveLength(2);
    });

    test("Windows drive and UNC aliases share one flat cache entry per directory", () => {
        const fx = sandbox();
        const code = `import {deriveSlug} from ${JSON.stringify(SETTINGS)}; process.stdout.write(deriveSlug(process.argv[1], true))`;
        for (const [dir, alias] of [["C:\\Work\\Repo", "c:/work/REPO/"], ["\\\\Server\\Share\\Repo", "//server/share/repo"]] as const) {
            const first = run(fx.fixtures, fx, [process.execPath, "-e", code, dir]);
            expect(first.code, first.err).toBe(0);
            expect(run(fx.fixtures, fx, [process.execPath, "-e", code, alias])).toEqual(first);
        }
        for (const dir of ["C:\\a_b\\repo", "C:\\a\\b_repo"]) {
            expect(run(fx.fixtures, fx, [process.execPath, "-e", code, dir]).code).toBe(0);
        }
        const files = readdirSync(join(fx.state, "slug-cache"), {withFileTypes: true});
        expect(files).toHaveLength(4);
        expect(files.every((file) => file.isFile() && !/[\\/:]/.test(file.name))).toBe(true);
    });

    test("PARAX_PROJECT_SLUG wins over every other source and writes no record", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        expect(slugIn(repo, fx, {PARAX_PROJECT_SLUG: "forced;name"})).toBe("forcedname");
        expect(existsSync(cacheFile(fx.state, repo))).toBe(false);
    });

    test("a record that cannot be written still prints the slug", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        mkdirSync(fx.state, {recursive: true});
        writeFileSync(join(fx.state, "slug-cache"), "not a directory");
        expect(slugIn(repo, fx)).toBe("acme-widgets");
    });

    test("a fresh slug is recorded under the state directory", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        expect(slugIn(repo, fx)).toBe("acme-widgets");
        expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("acme-widgets");
    });

    test("a repo that adopted a remote after first use keeps its recorded slug", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "stickyproj"), "https://github.com/x/y.git");
        seedCache(fx.state, repo, "stickyproj");
        expect(slugIn(repo, fx)).toBe("stickyproj");
        expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("stickyproj");
    });

    test("a subdirectory recorded under its own name is recomputed to the project root", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "loadout"));
        const site = join(repo, "site");
        mkdirSync(site);
        seedCache(fx.state, site, "site");
        expect(slugIn(site, fx)).toBe("loadout");
        expect(readFileSync(cacheFile(fx.state, site), "utf8")).toBe("loadout");
    });

    test("a record left by a stray .git ancestor is recomputed to owner-repo", () => {
        const fx = sandbox();
        const strayHome = join(fx.fixtures, "strayhome");
        mkdirSync(join(strayHome, ".git"), {recursive: true});
        const repo = makeRepo(join(strayHome, "git", "proj"), "https://github.com/acme/widgets");
        seedCache(fx.state, repo, "strayhome");
        expect(slugIn(repo, fx)).toBe("acme-widgets");
        expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("acme-widgets");
    });

    test("a record of a package.json wrapper root is kept", () => {
        const fx = sandbox();
        const wrapper = join(fx.fixtures, "wrapperproj");
        mkdirSync(wrapper);
        writeFileSync(join(wrapper, "package.json"), "{}\n");
        const inner = makeRepo(join(wrapper, "apps", "web"), "https://github.com/acme/web.git");
        seedCache(fx.state, inner, "wrapperproj");
        expect(slugIn(inner, fx)).toBe("wrapperproj");
    });

    test("a record is reduced to allowed characters before use", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"));
        seedCache(fx.state, repo, "evil;$(rm -rf x)`name`");
        expect(slugIn(repo, fx)).toBe("evilrm-rfxname");
        expect(readFileSync(cacheFile(fx.state, repo), "utf8")).toBe("evilrm-rfxname");
    });
});

describe("project directories", () => {
    test("project directories use valid slugs and reject path separators and dot segments", () => {
        const {home} = sandbox();
        const root = paraxStateRoot({HOME: home});
        for (const slug of ["skills-parax", "owner-repo", "my--repo", "a.b_c-d", "unknown"]) {
            expect(projectStateDir(root, slug)).toBe(join(home, ".parax", "projects", slug));
        }
        const slug = deriveSlug(home, false, {HOME: home, PARAX_PROJECT_SLUG: "../../../etc"});
        expect(projectStateDir(root, slug)).toBe(join(home, ".parax", "projects", "......etc"));
        expect(() => projectStateDir(root, "../../../etc")).toThrow("Invalid project slug");
        expect(() => projectStateDir(root, "..")).toThrow("Invalid project slug");
    });

    test("project directories follow the current state root", () => {
        const {home, state} = sandbox();
        const custom = paraxStateRoot({HOME: home, PARAX_STATE_ROOT: state});
        expect(projectStateDir(custom, "owner-repo")).toBe(join(state, "projects", "owner-repo"));
        const fallback = paraxStateRoot({HOME: home, PARAX_STATE_ROOT: ""});
        expect(projectStateDir(fallback, "owner-repo")).toBe(join(home, ".parax", "projects", "owner-repo"));
    });

    test("startup accepts registered hosts and rejects an unknown host", () => {
        const fx = sandbox();
        const cli = [process.execPath, join(ROOT, "bin/parax-preamble-start.ts"), "--host"];
        const env = {PARAX_SESSION_KIND: "spawned"};
        for (const host of ["claude", "codex", "agy"]) {
            const result = run(fx.fixtures, fx, [...cli, host], env);
            expect(result.code, result.err).toBe(0);
            expect(result.out).toContain("SESSION_KIND: spawned");
        }
        expect(run(fx.fixtures, fx, [...cli, "other"], env)).toEqual({
            code: 1, out: "", err: "Usage: parax-preamble-start.ts --host claude|codex|agy\n",
        });
    });

    test("every command that writes project state lands in the directory the startup script prints", async () => {
        const fx = sandbox();
        const outer = makeRepo(join(fx.fixtures, "outer"), "https://github.com/acme/outer.git");
        const inner = makeRepo(join(outer, "vendor", "own"), "https://github.com/other/inner.git");
        git(["-C", inner, "commit", "-q", "--allow-empty", "-m", "init"]);
        const subdir = join(inner, "packages", "web");
        mkdirSync(subdir, {recursive: true});
        const fakeBin = join(fx.home, "bin");
        mkdirSync(fakeBin);
        const script = join(fakeBin, process.platform === "win32" ? "codex.ts" : "codex");
        writeFileSync(script, [
            `#!${process.execPath}`,
            "if (process.argv[2] === \"--version\") {",
            "    console.log(\"codex-cli 1.0.0\");",
            "    process.exit(0);",
            "}",
            "console.log(JSON.stringify({type: \"thread.started\", thread_id: process.env.FAKE_SESSION_ID}));",
            "console.log(JSON.stringify({type: \"item.completed\", item: {type: \"agent_message\", text: \"done\"}}));",
            "console.log(JSON.stringify({type: \"turn.completed\", usage: {input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0}}));",
            "",
        ].join("\n"), {mode: 0o755});
        if (process.platform === "win32") {
            await Bun.build({entrypoints: [script], compile: {outfile: join(fakeBin, "codex.exe")}});
        }
        mkdirSync(join(fx.home, ".codex"));
        writeFileSync(join(fx.home, ".codex", "auth.json"), "{}\n");
        const startup = run(subdir, fx, [process.execPath, join(ROOT, "bin/parax-preamble-start.ts"), "--host", "claude"], {PARAX_SESSION_KIND: "spawned"});
        expect(startup.code, startup.err).toBe(0);
        const slug = startup.out.match(/^SLUG: (.+)$/m)![1]!;
        expect(slug).toBe("acme-outer");
        const project = join(fx.state, "projects", slug);

        const env = {PATH: process.env.PATH, HOME: fx.home, TMPDIR: fx.home, PARAX_STATE_ROOT: fx.state};
        const plan = publishCasePlan(ROOT, subdir, env,
            "Publish from a subdirectory.", "Every writer uses the printed project directory.");
        expect(withParaxDbReadOnly(fx.state, db => findProject(db, slug)?.git_remote)).toBe("github.com/acme/outer");
        const cli = join(ROOT, "bin/parax-plan.ts");
        const revision = run(subdir, fx, ["bun", cli, "prepare-revision", plan]);
        expect(revision.code, revision.err).toBe(0);
        const staged = revision.out.match(/^PLAN_TEMP=(.+)$/m)![1]!;
        const input = join(fx.home, "tasks.json");
        writeFileSync(input, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-review."}));
        const replaced = run(subdir, fx, ["bun", cli, "replace-tasks", staged, input]);
        expect(replaced.code, replaced.err).toBe(0);
        const tasks = run(subdir, fx, ["bun", join(ROOT, "bin/parax-phase-tasks.ts"), "publish", "plan-review", plan, staged]);
        expect(tasks.code, tasks.err).toBe(0);
        const restore = run(subdir, fx, ["bun", join(ROOT, "bin/parax-plan-restore.ts"), "capture", plan]);
        expect(restore.code, restore.err).toBe(0);
        const codex = run(subdir, fx, ["bun", join(ROOT, "bin/parax-agent.ts"), "--host", "claude", "--agent", "codex", "run", "consult", "low"], {
            PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
            CODEX_HOME: join(fx.home, ".codex"),
            REPO_ROOT: inner,
            PARAX_CODEX_EXPLICIT: "1",
            CODEX_SAVE_SESSION: "1",
            FAKE_SESSION_ID: "019f27c7-1181-7fe3-9bc8-fb2f7b9bb90c",
        }, "Review this.");
        expect(codex.code, codex.err).toBe(0);
        const decided = run(subdir, fx, ["bun", join(ROOT, "bin/parax-decision.ts"), "write"], {}, JSON.stringify({
            decision: "Keep one project directory",
            rationale: "Every command derives the project the same way",
            scope: "repo",
            source: "user",
            confidence: 8,
        }));
        expect(decided.code, decided.err).toBe(0);

        expect(readdirSync(join(fx.state, "projects"))).toEqual([slug]);
        expect(readdirSync(project)).toContain("codex-session.json");
        const runId = tasks.out.match(/^PHASE_TASKS_PUBLISHED=(.+)$/m)![1]!;
        const restoreId = restore.out.match(/^RESTORE_FILE=(.+)$/m)![1]!;
        const decisionId = JSON.parse(decided.out).id;
        expect(withProjectRead(fx.state, slug, (db, projectId) => db.query(`
            SELECT t.phase, r.branch, d.decision FROM parax_phase_tasks t
            JOIN parax_plan_restores r ON r.project_id = t.project_id AND r.plan_id = t.plan_id
            JOIN parax_decisions d ON d.project_id = t.project_id
            WHERE t.project_id = ? AND t.run_id = ? AND r.id = ? AND d.id = ?`)
            .get(projectId, runId, restoreId, decisionId)))
            .toEqual({phase: "plan-review", branch: "main", decision: "Keep one project directory"});
    });
});

describe("command line", () => {
    test("rejects a remote URL as a positional argument", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        const rejected = run(repo, fx, ["bun", BIN, "https://github.com/other/name.git"]);
        expect(rejected.code).toBe(1);
        expect(rejected.err).toContain("usage: parax-slug.ts [branch <name>]");
    });

    test("rejects a relative state root before writing a slug record", () => {
        const fx = sandbox();
        const repo = makeRepo(join(fx.fixtures, "repo"), "https://github.com/acme/widgets.git");
        const result = run(repo, fx, ["bun", BIN], {PARAX_STATE_ROOT: "relative"});
        expect({code: result.code, stateDirectoryCreated: existsSync(join(repo, "relative"))})
            .toEqual({code: 1, stateDirectoryCreated: false});
        expect(result.out).toBe("");
        expect(result.err).toContain("ParaX state root must be absolute");
        expect(existsSync(fx.state)).toBe(false);
    });

    test("the branch subcommand uses the branch sanitizer", () => {
        const fx = sandbox();
        const result = run(fx.fixtures, fx, ["bun", BIN, "branch", "feature/Auth"], {PARAX_STATE_ROOT: "relative"});
        expect(result.code, result.err).toBe(0);
        expect(result.out).toBe("feature-auth");
    });
});

describe("name sanitization", () => {
    test("branch names become lowercase hyphenated segments, or unknown", () => {
        expect(sanitizeBranch("feature/Auth")).toBe("feature-auth");
        expect(sanitizeBranch("")).toBe("unknown");
        expect(sanitizeBranch("///")).toBe("unknown");
    });

    test("user names keep only safe file name characters", () => {
        expect(slugify("john.doe")).toBe("john.doe");
        expect(slugify("a/b\\c;d`e$f'g\"h i")).toBe("a-bcdefghi");
        expect(slugify("../../../etc")).toBe("..-..-..-etc");
        expect(slugify("..")).toBe("unknown");
        expect(slugify("")).toBe("unknown");
    });
});
