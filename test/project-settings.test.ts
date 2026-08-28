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
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    collaborationPaths,
    normalizeBranchNamingMode,
    paraxStateRoot,
    projectConfigPath,
    readProjectSettings,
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
            branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk",
            protected_branches: ["production"],
        }, env);
        const second = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk",
            protected_branches: ["production"],
        }, env);

        expect(first.changed).toBe(true);
        expect(second.changed).toBe(false);
        expect(JSON.parse(readFileSync(first.path, "utf8"))).toEqual({
            version: 1,
            branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk",
            protected_branches: ["production"],
        });
    });

    test("rejects unknown fields", () => {
        const path = projectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, JSON.stringify({version: 1, other: true}));
        expect(() => readProjectSettings(path)).toThrow("unknown field");
    });

    test("rejects malformed JSON and invalid setting values", () => {
        const path = projectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, "{broken\n");
        expect(() => readProjectSettings(path)).toThrow("invalid project settings");

        for (const value of [
            null,
            {version: 2},
            {version: 1, branch_naming: "smart"},
            {version: 1, branch_naming: {mode: "automatic"}},
            {version: 1, branch_naming: {mode: "smart", pattern: ""}},
            {version: 1, base_branch: ""},
            {version: 1, protected_branches: [""]},
        ]) {
            writeFileSync(path, JSON.stringify(value));
            expect(() => readProjectSettings(path)).toThrow("invalid project settings");
        }
    });

    test("returns empty settings when the project config is absent", () => {
        const path = projectConfigPath("owner-repo", env);
        expect(existsSync(path)).toBe(false);
        expect(readProjectSettings(path)).toEqual({});
    });

    test("rejects unsafe project slugs", () => {
        expect(() => projectConfigPath("../other", env)).toThrow("invalid project slug");
    });
});

describe("branch setting resolution", () => {
    test("accepts only the current branch naming modes", () => {
        expect(normalizeBranchNamingMode("ask")).toBe("ask");
        expect(normalizeBranchNamingMode("smart")).toBe("smart");
        expect(normalizeBranchNamingMode("conventional")).toBeUndefined();
        expect(normalizeBranchNamingMode("project")).toBeUndefined();
    });

    test("uses global defaults when project settings are absent", () => {
        const globalPath = join(env.PARAX_STATE_ROOT!, "config.json");
        mkdirSync(join(globalPath, ".."), {recursive: true});
        writeFileSync(globalPath, JSON.stringify({branch_naming_default: "smart"}));

        expect(resolveBranchSettings("owner-repo", env)).toEqual({
            naming: {mode: "smart"},
            protectedBranches: ["main", "master", "develop", "developer", "uat", "test"],
        });
    });

    test("falls back to ask when the global settings file is corrupt", () => {
        const globalPath = join(env.PARAX_STATE_ROOT!, "config.json");
        mkdirSync(join(globalPath, ".."), {recursive: true});
        writeFileSync(globalPath, "{broken\n");

        expect(resolveBranchSettings("owner-repo", env)).toEqual({
            naming: {mode: "ask"},
            protectedBranches: ["main", "master", "develop", "developer", "uat", "test"],
        });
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
