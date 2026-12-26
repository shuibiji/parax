/**
 * @fileoverview 验证项目设置和固定产物目录合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";

import {ensureProject, findProject, withParaxDb, withParaxDbReadOnly, withTransaction, type ProjectConfigRow} from "../lib/db";
import {
    collaborationPaths,
    mergeProjectSettings,
    readProjectSnapshot,
    readProjectCarefulPatterns,
    writeProjectCarefulPatterns,
    readProjectNoTestBootstrap,
    setProjectNoTestBootstrap,
    paraxStateRoot,
    projectSettingsPath,
    type ProjectSettings,
    resolveBranchSettings,
    writeProjectSettings,
} from "../lib/config/settings.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

let sandbox = UNINITIALIZED_DIR;
let projectRoot = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-config-settings-"));
    projectRoot = join(sandbox, "project");
    mkdirSync(projectRoot, {recursive: true});
    env = {
        HOME: join(sandbox, "home"),
        PARAX_STATE_ROOT: join(sandbox, "state"),
    };
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 读取本次测试写入的项目配置行
 */
function stored() {
    return withParaxDbReadOnly(paraxStateRoot(env), (db) => db.query<ProjectConfigRow, []>(
        "SELECT * FROM parax_project_configs",
    ).get());
}

/**
 * 通过正式入口设置继承值
 * @param key 全局键名
 * @param value 显式值
 */
function setGlobal(key: string, value: string) {
    const set = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/parax-config.ts"), "set", key, value], {env});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
}

describe("config settings storage", () => {
    test("an empty HOME uses the system home for the state root", () => {
        expect(paraxStateRoot({HOME: ""})).toBe(join(homedir(), ".parax"));
    });

    test("uses the single database for project config receipts", () => {
        expect(paraxStateRoot(env)).toBe(env.PARAX_STATE_ROOT!);
        expect(projectSettingsPath("owner-repo", env)).toBe(
            join(env.PARAX_STATE_ROOT!, "parax.db"),
        );
    });

    test("reads without registering a project and fills its missing path only on an authorized write", () => {
        const root = paraxStateRoot(env);
        const slug = "owner-repo";
        const init = Bun.spawnSync(["git", "init", "-q", projectRoot]);
        expect(init.exitCode, init.stderr.toString()).toBe(0);
        withParaxDb(root, (db) => ensureProject(db, {slug}));
        expect(resolveBranchSettings(slug, env).naming).toEqual({mode: "ask"});
        expect(readProjectCarefulPatterns("absent", env)).toBe("");
        expect(stored()).toBeNull();
        expect(withParaxDbReadOnly(root, (db) => findProject(db, "absent"))).toBeNull();
        expect(withParaxDbReadOnly(root, (db) => findProject(db, slug))!.local_path).toBeNull();
        expect(() => writeProjectSettings(slug, {base_branch: "bad name"}, env, projectRoot)).toThrow("invalid base_branch");
        expect(withParaxDbReadOnly(root, (db) => findProject(db, slug))!.local_path).toBeNull();
        writeProjectCarefulPatterns(slug, "rule", env, projectRoot);
        expect(withParaxDbReadOnly(root, (db) => findProject(db, slug))!.local_path).toBe(realpathSync(projectRoot));
        const clone = join(sandbox, "clone");
        expect(Bun.spawnSync(["git", "init", "-q", clone]).exitCode).toBe(0);
        writeProjectSettings(slug, {base_branch: "main"}, env, clone);
        expect(withParaxDbReadOnly(root, (db) => findProject(db, slug))!.local_path).toBe(realpathSync(projectRoot));
        expect(stored()).toMatchObject({careful_patterns: "rule", base_branch: "main"});
    });

    test("writes canonical settings atomically and leaves identical reruns unchanged", () => {
        const first = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: " {ticket}-{slug} "},
            base_branch: "trunk",
            protected_branches: ["production", " production ", "main", "production"],
        }, env);
        const second = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: " {ticket}-{slug} "},
            base_branch: "trunk",
            protected_branches: ["production", " production ", "main", "production"],
        }, env);

        const settings: ProjectSettings = {version: 1, branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk", protected_branches: ["production"]};
        expect(first).toEqual({changed: true, path: projectSettingsPath("owner-repo", env), settings});
        expect(second).toEqual({...first, changed: false});
        expect(stored()).toMatchObject({base_branch: "trunk", branch_naming_mode: "smart",
            branch_naming_pattern: "{ticket}-{slug}", protected_branches_json: '["production"]'});
        expect(statSync(first.path).mode & 0o777).toBe(0o600);
    });

    test("merges omitted fields and removes only explicitly undefined fields", () => {
        writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "trunk",
            protected_branches: ["release/*"],
        }, env);
        writeProjectSettings("owner-repo", {base_branch: "develop"}, env);
        expect(stored()).toMatchObject({branch_naming_mode: "smart", branch_naming_pattern: "{type}/{slug}",
            base_branch: "develop", protected_branches_json: '["release/*"]'});
        writeProjectSettings("owner-repo", {branch_naming: {mode: "ask"}}, env);
        expect(stored()).toMatchObject({branch_naming_mode: "ask", branch_naming_pattern: null});
        writeProjectSettings("owner-repo", {branch_naming: undefined, base_branch: undefined}, env);
        expect(stored()).toMatchObject({branch_naming_mode: null, branch_naming_pattern: null,
            base_branch: null, protected_branches_json: '["release/*"]'});
    });

    test("a snapshot distinguishes overrides from inherited naming and merges only selected fields", () => {
        setGlobal("branch_naming_default", "smart");
        const slug = "owner-repo";
        expect(readProjectSnapshot(slug, env)).toMatchObject({settings: {version: 1}, naming: {mode: "smart"},
            noTestBootstrap: false, carefulPatterns: ""});
        expect(stored()).toBeNull();
        writeProjectSettings(slug, {base_branch: "trunk", protected_branches: ["ship/*"]}, env);
        withParaxDb(paraxStateRoot(env), db => withTransaction(db, () => mergeProjectSettings(db, {
            slug, cwd: projectRoot, branch: {branch_naming: {mode: "smart", pattern: "test/{slug}"}},
            carefulPatterns: "# group\nrule\n", noTestBootstrap: true,
        }, env)));
        const snapshot = readProjectSnapshot(slug, env);
        expect(snapshot.settings).toEqual({version: 1, base_branch: "trunk", protected_branches: ["ship/*"],
            branch_naming: {mode: "smart", pattern: "test/{slug}"}});
        expect(snapshot.protectedBranches).toEqual(["main", "master", "develop", "developer", "uat", "test", "ship/*"]);
        expect(snapshot.carefulPatterns).toBe("# group\nrule\n");
        expect(snapshot.noTestBootstrap).toBe(true);
        writeProjectSettings(slug, {branch_naming: undefined}, env);
        expect(readProjectSnapshot(slug, env).settings.branch_naming).toBeUndefined();
        expect(stored()).toMatchObject({no_test_bootstrap: 1, careful_patterns: "# group\nrule\n", base_branch: "trunk"});
    });

    test("normalizes empty protections and leaves equivalent patches untouched", () => {
        const first = writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        const before = stored();
        expect(resolveBranchSettings("owner-repo", env).baseBranch).toBe("trunk");
        expect(writeProjectSettings("owner-repo", {base_branch: "trunk", protected_branches: []}, env))
            .toEqual({...first, changed: false});
        expect(writeProjectSettings("owner-repo", {protected_branches: [" main ", "master", "develop", "developer", "uat", "test"]}, env))
            .toEqual({...first, changed: false});
        expect(stored()).toEqual(before);
    });

    test("sets and clears the bootstrap choice and patterns independently of branch fields", () => {
        expect(readProjectNoTestBootstrap("owner-repo", env)).toBe(false);
        expect(readProjectCarefulPatterns("owner-repo", env)).toBe("");
        expect(existsSync(paraxStateRoot(env))).toBe(false);
        setProjectNoTestBootstrap("owner-repo", true, env, projectRoot);
        writeProjectCarefulPatterns("owner-repo", "first\nsecond\n", env);
        const branch = writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        expect(branch.settings).toEqual({version: 1, base_branch: "trunk"});
        expect(readProjectNoTestBootstrap("owner-repo", env)).toBe(true);
        expect(readProjectCarefulPatterns("owner-repo", env)).toBe("first\nsecond\n");
        const before = stored();
        setProjectNoTestBootstrap("owner-repo", true, env, projectRoot);
        expect(stored()).toEqual(before);
        setProjectNoTestBootstrap("owner-repo", false, env, projectRoot);
        expect(stored()).toMatchObject({no_test_bootstrap: 0, careful_patterns: "first\nsecond\n", base_branch: "trunk"});
        writeProjectCarefulPatterns("owner-repo", "", env);
        expect(stored()).toMatchObject({no_test_bootstrap: 0, careful_patterns: "", base_branch: "trunk"});
    });

    test("merges concurrent writes without losing distinct fields", async () => {
        const worker = join(sandbox, "settings-worker.ts");
        writeFileSync(worker, `
import {writeProjectSettings} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "config", "settings.ts"))};
const patch = JSON.parse(process.argv[2] ?? "null");
writeProjectSettings("owner-repo", patch, process.env);
`);
        const patches = [
            {branch_naming: {mode: "smart", pattern: "{type}/{slug}"}},
            {base_branch: "trunk"},
            {protected_branches: ["release/*"]},
        ];
        const children = patches.map((patch) => Bun.spawn([
            process.execPath,
            worker,
            JSON.stringify(patch),
        ], {
            cwd: projectRoot,
            env: {...process.env, ...env},
            stdout: "pipe",
            stderr: "pipe",
        }));
        const exits = await Promise.all(children.map((child) => child.exited));
        expect(exits).toEqual([0, 0, 0]);
        expect(stored()).toMatchObject({branch_naming_mode: "smart", branch_naming_pattern: "{type}/{slug}",
            base_branch: "trunk", protected_branches_json: '["release/*"]'});
    });

    test("an invalid explicit slug is rejected before opening the project database", () => {
        expect(() => writeProjectSettings("../other", {base_branch: "main"}, env, projectRoot)).toThrow("invalid project slug");
        expect(existsSync(paraxStateRoot(env))).toBe(false);
    });

    test("rejects an invalid first base before registering the project or creating the database", () => {
        expect(() => writeProjectSettings("owner-repo", {base_branch: "bad name"}, env, projectRoot))
            .toThrow("invalid base_branch");
        expect(existsSync(projectSettingsPath("owner-repo", env))).toBe(false);
    });

    test.each([
        {other: true}, {branch_naming: "smart"}, {branch_naming: {mode: "automatic"}},
        {branch_naming: {mode: "smart", unexpected: true}}, {branch_naming: {mode: "smart", pattern: ""}},
        {branch_naming: {mode: "smart", pattern: 42}}, {base_branch: ""}, {base_branch: " trunk "},
        {protected_branches: [""]}, {protected_branches: "main"},
    ])("rejects invalid patch %j without changing the stored row", (patch) => {
        writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        const before = stored();
        const message = "other" in patch ? "unknown field other" : "invalid project settings";
        expect(() => writeProjectSettings("owner-repo", patch as ProjectSettings, env)).toThrow(message);
        expect(stored()).toEqual(before);
    });

    test.each([
        ["protected_branches_json = 'null'", "invalid protected_branches"],
        ["protected_branches_json = '{'", "JSON Parse error: Expected '}'"],
        ["branch_naming_mode = 'unknown'", "invalid branch naming mode"],
    ] as const)("rejects malformed persisted settings: %s", (values, message) => {
        writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        withParaxDb(paraxStateRoot(env), (db) => db.run(`UPDATE parax_project_configs SET ${values}`));
        const before = stored();
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow(message);
        expect(() => writeProjectSettings("owner-repo", {base_branch: "main"}, env)).toThrow(message);
        expect(stored()).toEqual(before);
    });

    test("rejects a damaged database on read and write", () => {
        const {path} = writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        writeFileSync(path, "broken");
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow("file is not a database");
        expect(() => writeProjectSettings("owner-repo", {base_branch: "main"}, env)).toThrow("file is not a database");
        expect(readFileSync(path, "utf8")).toBe("broken");
    });

    test("uses the default policy without creating an absent project config", () => {
        const path = projectSettingsPath("owner-repo", env);
        expect(existsSync(path)).toBe(false);
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "ask"});
        expect(existsSync(path)).toBe(false);
    });

    test("rejects unsafe project slugs", () => {
        expect(() => projectSettingsPath("../other", env)).toThrow("invalid project slug");
    });
});

describe("branch setting resolution", () => {
    test("uses global defaults when project settings are absent", () => {
        setGlobal("branch_naming_default", "smart");
        expect(resolveBranchSettings("owner-repo", env)).toEqual({
            naming: {mode: "smart"},
            protectedBranches: ["main", "master", "develop", "developer", "uat", "test"],
        });
    });

    test("uses ask when only update checks were set", () => {
        setGlobal("update_check", "false");
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "ask"});
    });

    test("reports invalid inherited settings but uses an explicit project mode", () => {
        setGlobal("branch_naming_default", "ask");
        withParaxDb(paraxStateRoot(env), (db) => {
            db.run("PRAGMA ignore_check_constraints = ON");
            db.run("UPDATE parax_user_configs SET branch_naming_default = 'invalid'");
        });
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow("branch_naming_default");
        writeProjectSettings("owner-repo", {branch_naming: {mode: "smart"}}, env);
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "smart"});
        writeProjectSettings("owner-repo", {branch_naming: undefined}, env);
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow("branch_naming_default");
    });

    test("uses slug settings and merges protected branch names once", () => {
        writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk",
            protected_branches: ["production", "main", "production"],
        }, env);

        expect(resolveBranchSettings("owner-repo", env)).toEqual({
            naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            baseBranch: "trunk",
            protectedBranches: [
                "main",
                "master",
                "develop",
                "developer",
                "uat",
                "test",
                "production",
            ],
        });
    });
});

describe("project artifact paths", () => {
    test("keeps collaboration files at the project root and state artifacts below the slug", () => {
        const paths = collaborationPaths(projectRoot, "owner-repo", env);
        const stateRoot = join(env.PARAX_STATE_ROOT!, "projects", "owner-repo");

        expect(paths).toEqual({
            root: stateRoot,
            todos: join(projectRoot, "TODOS.md"),
            designSystem: join(projectRoot, "DESIGN.md"),
        });
    });

    test("rejects an unsafe slug before returning any artifact path", () => {
        expect(() => collaborationPaths(projectRoot, "../other", env))
            .toThrow("invalid project slug");
    });
});
