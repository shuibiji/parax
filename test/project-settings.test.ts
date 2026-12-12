/**
 * @fileoverview 验证项目设置和固定产物目录合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {withAccountDb, withProjectDb, withProjectDbReadOnly, type ProjectConfigRow} from "../lib/db";
import {
    collaborationPaths,
    readProjectCarefulPatterns,
    writeProjectCarefulPatterns,
    readProjectNoTestBootstrap,
    setProjectNoTestBootstrap,
    paraxStateRoot,
    projectConfigPath,
    type ProjectSettings,
    resolveBranchSettings,
    writeProjectSettings,
} from "../lib/project-settings.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

let sandbox = UNINITIALIZED_DIR;
let projectRoot = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-project-settings-"));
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
    return withProjectDbReadOnly(paraxStateRoot(env), "owner-repo", (db) => db.query<ProjectConfigRow, []>(
        "SELECT * FROM parax_project_configs WHERE deleted_at IS NULL",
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

describe("project settings storage", () => {
    test("stores the only project config below the slug state directory", () => {
        expect(paraxStateRoot(env)).toBe(env.PARAX_STATE_ROOT!);
        expect(projectConfigPath("owner-repo", env)).toBe(
            join(env.PARAX_STATE_ROOT!, "projects", "owner-repo", "index.db"),
        );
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
            base_branch: "trunk", protected_branches: ["production", "main"]};
        expect(first).toEqual({changed: true, path: projectConfigPath("owner-repo", env), settings});
        expect(second).toEqual({...first, changed: false});
        expect(stored()).toMatchObject({base_branch: "trunk", branch_naming_mode: "smart",
            branch_naming_pattern: "{ticket}-{slug}", protected_branches_json: '["production","main"]'});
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

    test("normalizes empty protections and leaves equivalent patches untouched", () => {
        const first = writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        const before = stored();
        expect(resolveBranchSettings("owner-repo", env).baseBranch).toBe("trunk");
        expect(writeProjectSettings("owner-repo", {base_branch: "trunk", protected_branches: []}, env))
            .toEqual({...first, changed: false});
        expect(stored()).toEqual(before);
    });

    test("sets and clears the bootstrap choice and patterns independently of branch fields", () => {
        expect(readProjectNoTestBootstrap("owner-repo", env)).toBe(false);
        expect(readProjectCarefulPatterns("owner-repo", env)).toBe("");
        expect(existsSync(paraxStateRoot(env))).toBe(false);
        setProjectNoTestBootstrap("owner-repo", true, env);
        writeProjectCarefulPatterns("owner-repo", "first\nsecond\n", env);
        const branch = writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        expect(branch.settings).toEqual({version: 1, base_branch: "trunk"});
        expect(readProjectNoTestBootstrap("owner-repo", env)).toBe(true);
        expect(readProjectCarefulPatterns("owner-repo", env)).toBe("first\nsecond\n");
        const before = stored();
        setProjectNoTestBootstrap("owner-repo", true, env);
        expect(stored()).toEqual(before);
        setProjectNoTestBootstrap("owner-repo", false, env);
        expect(stored()).toMatchObject({no_test_bootstrap: 0, careful_patterns: "first\nsecond\n", base_branch: "trunk"});
        writeProjectCarefulPatterns("owner-repo", "", env);
        expect(stored()).toMatchObject({no_test_bootstrap: 0, careful_patterns: "", base_branch: "trunk"});
    });

    test("merges concurrent writes without losing distinct fields", async () => {
        const worker = join(sandbox, "settings-worker.ts");
        writeFileSync(worker, `
import {writeProjectSettings} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "project-settings.ts"))};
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

    test("rejects an invalid first base before registering the project or creating either database", () => {
        expect(() => writeProjectSettings("owner-repo", {base_branch: "bad name"}, env, projectRoot))
            .toThrow("invalid base_branch");
        expect(existsSync(join(paraxStateRoot(env), "account.db"))).toBe(false);
        expect(existsSync(projectConfigPath("owner-repo", env))).toBe(false);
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
        withProjectDb(paraxStateRoot(env), "owner-repo", (db) => db.exec(`UPDATE parax_project_configs SET ${values}`));
        const before = stored();
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow(message);
        expect(() => writeProjectSettings("owner-repo", {base_branch: "main"}, env)).toThrow(message);
        expect(stored()).toEqual(before);
    });

    test("rejects damaged project databases on read and write", () => {
        const {path} = writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        writeFileSync(path, "broken");
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow("file is not a database");
        expect(() => writeProjectSettings("owner-repo", {base_branch: "main"}, env)).toThrow("file is not a database");
        expect(readFileSync(path, "utf8")).toBe("broken");
    });

    test("uses the default policy without creating an absent project config", () => {
        const path = projectConfigPath("owner-repo", env);
        expect(existsSync(path)).toBe(false);
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "ask"});
        expect(existsSync(path)).toBe(false);
    });

    test("rejects unsafe project slugs", () => {
        expect(() => projectConfigPath("../other", env)).toThrow("invalid project slug");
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

    test("uses ask when the global naming column is NULL", () => {
        setGlobal("update_check", "false");
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "ask"});
    });

    test("reports invalid inherited settings but uses an explicit project mode", () => {
        setGlobal("branch_naming_default", "ask");
        withAccountDb(paraxStateRoot(env), (db) => db.exec("UPDATE parax_user_configs SET branch_naming_default = 'invalid'"));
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
            planDir: stateRoot,
            reviewDir: stateRoot,
        });
    });

    test("rejects an unsafe slug before returning any artifact path", () => {
        expect(() => collaborationPaths(projectRoot, "../other", env))
            .toThrow("invalid project slug");
    });
});
