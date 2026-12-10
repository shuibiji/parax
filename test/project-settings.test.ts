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

import {
    collaborationPaths,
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

describe("project settings storage", () => {
    test("stores the only project config below the slug state directory", () => {
        expect(paraxStateRoot(env)).toBe(env.PARAX_STATE_ROOT!);
        expect(projectConfigPath("owner-repo", env)).toBe(
            join(env.PARAX_STATE_ROOT!, "projects", "owner-repo", "config.json"),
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
        expect(JSON.parse(readFileSync(first.path, "utf8"))).toEqual(settings);
        expect(statSync(first.path).mode & 0o777).toBe(0o600);
    });

    test("merges omitted fields and removes only explicitly undefined fields", () => {
        const first = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "trunk",
            protected_branches: ["release/*"],
        }, env);
        writeProjectSettings("owner-repo", {base_branch: "develop"}, env);
        expect(JSON.parse(readFileSync(first.path, "utf8"))).toEqual({
            version: 1,
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "develop",
            protected_branches: ["release/*"],
        });

        writeProjectSettings("owner-repo", {
            branch_naming: undefined,
            base_branch: undefined,
        }, env);
        expect(JSON.parse(readFileSync(first.path, "utf8"))).toEqual({
            version: 1,
            protected_branches: ["release/*"],
        });
    });

    test.each([
        '{"base_branch":"trunk","version":1}',
        '{\r\n  "base_branch": "trunk",\r\n  "version": 1\r\n}\r\n',
    ])("accepts equivalent JSON without rewriting it: %s", (content) => {
        const path = projectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, content);
        expect(resolveBranchSettings("owner-repo", env).baseBranch).toBe("trunk");
        expect(writeProjectSettings("owner-repo", {base_branch: "trunk"}, env)).toEqual({
            changed: false, path, settings: {version: 1, base_branch: "trunk"},
        });
        expect(readFileSync(path, "utf8")).toBe(content);
        const merged = writeProjectSettings("owner-repo", {protected_branches: ["release/*"]}, env);
        expect(merged.settings).toEqual({version: 1, base_branch: "trunk", protected_branches: ["release/*"]});
        expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(merged.settings);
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
        expect(JSON.parse(readFileSync(projectConfigPath("owner-repo", env), "utf8"))).toEqual({
            version: 1,
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "trunk",
            protected_branches: ["release/*"],
        });
    });

    test("rejects unknown fields", () => {
        const path = projectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, `${JSON.stringify({version: 1, other: true}, null, 2)}\n`);
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow("unknown field");
    });

    test("rejects malformed JSON and invalid setting values", () => {
        const path = projectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, "{broken\n");
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow("invalid project settings");

        expect(() => writeProjectSettings("owner-repo", {base_branch: "trunk"}, env)).toThrow("invalid project settings");
        expect(readFileSync(path, "utf8")).toBe("{broken\n");

        for (const value of [
            null,
            {version: 2},
            {version: 1, branch_naming: "smart"},
            {version: 1, branch_naming: {mode: "automatic"}},
            {version: 1, branch_naming: {mode: "smart", unexpected: true}},
            {version: 1, branch_naming: {mode: "smart", pattern: ""}},
            {version: 1, branch_naming: {mode: "smart", pattern: 42}},
            {version: 1, base_branch: ""},
            {version: 1, base_branch: " trunk "},
            {version: 1, protected_branches: [""]},
            {version: 1, protected_branches: "main"},
        ]) {
            writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
            expect(() => resolveBranchSettings("owner-repo", env)).toThrow("invalid project settings");
        }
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
        const globalPath = join(env.PARAX_STATE_ROOT!, "config.json");
        mkdirSync(join(globalPath, ".."), {recursive: true});
        writeFileSync(globalPath, JSON.stringify({branch_naming_default: "smart"}));

        expect(resolveBranchSettings("owner-repo", env)).toEqual({
            naming: {mode: "smart"},
            protectedBranches: ["main", "master", "develop", "developer", "uat", "test"],
        });
    });

    test("uses ask when the global file omits the naming key", () => {
        const path = join(env.PARAX_STATE_ROOT!, "config.json");
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, '{"update_check":"false"}');
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "ask"});
    });

    test.each([
        ["{broken", "global config"], ["[]", "object"],
        ['{"branch_naming_default":"invalid"}', "branch_naming_default"],
        ['{"branch_naming_default":null}', "branch_naming_default"],
    ])("reports invalid inherited settings but uses an explicit project mode: %s", (content, message) => {
        const path = join(env.PARAX_STATE_ROOT!, "config.json");
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, content);
        expect(() => resolveBranchSettings("owner-repo", env)).toThrow(message);
        writeProjectSettings("owner-repo", {branch_naming: {mode: "smart"}}, env);
        expect(resolveBranchSettings("owner-repo", env).naming).toEqual({mode: "smart"});
        expect(readFileSync(path, "utf8")).toBe(content);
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
