/**
 * @fileoverview 项目设置与协作产物路径必须保持配置优先级和本机共享边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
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
    localProjectConfigPath,
    resolveArtifactScope,
    resolveBranchSettings,
    sharedProjectConfigPath,
    writeLocalProjectSettings,
    writeSharedProjectSettings,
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

describe("project setting precedence", () => {
    test("defaults artifacts to local storage", () => {
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
    });

    test("shared project policy overrides the local project preference", () => {
        writeLocalProjectSettings("owner-repo", {artifact_scope: "local"}, env);
        writeSharedProjectSettings(projectRoot, {artifact_scope: "shared"});

        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("shared");
    });

    test("repeating the same setting leaves the file unchanged", () => {
        expect(writeLocalProjectSettings(
            "owner-repo",
            {artifact_scope: "local"},
            env,
        ).changed).toBe(true);
        expect(writeLocalProjectSettings(
            "owner-repo",
            {artifact_scope: "local"},
            env,
        ).changed).toBe(false);
    });

    test("rejects malformed project configuration instead of replacing it", () => {
        const target = localProjectConfigPath("owner-repo", env);
        mkdirSync(join(target, ".."), {recursive: true});
        writeFileSync(target, "{broken\n", "utf8");

        expect(() => resolveArtifactScope(projectRoot, "owner-repo", env))
            .toThrow("invalid project settings");
    });
});

describe("branch setting resolution", () => {
    test("defaults to ask and always includes the exact protected defaults", () => {
        expect(resolveBranchSettings(projectRoot, "owner-repo", env)).toEqual({
            naming: {mode: "ask"},
            protectedBranches: [
                "main",
                "master",
                "develop",
                "developer",
                "uat",
                "test",
            ],
        });
    });

    test("unions shared and local protection while shared naming remains authoritative", () => {
        writeLocalProjectSettings("owner-repo", {
            branch_naming: {mode: "ask"},
            base_branch: "develop",
            protected_branches: ["staging", "release/*"],
        }, env);
        writeSharedProjectSettings(projectRoot, {
            branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk",
            protected_branches: ["production", "release/*"],
        });

        expect(resolveBranchSettings(projectRoot, "owner-repo", env)).toEqual({
            naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            baseBranch: "trunk",
            protectedBranches: [
                "main",
                "master",
                "develop",
                "developer",
                "uat",
                "test",
                "staging",
                "release/*",
                "production",
            ],
        });
    });

    test("normalizes legacy automatic modes without rewriting the project file", () => {
        const path = localProjectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        const conventional = JSON.stringify({
            version: 1,
            branch_naming: {mode: "conventional"},
        });
        writeFileSync(path, conventional);
        expect(resolveBranchSettings(projectRoot, "owner-repo", env).naming)
            .toEqual({mode: "smart"});
        expect(readFileSync(path, "utf8")).toBe(conventional);

        writeFileSync(path, JSON.stringify({
            version: 1,
            branch_naming: {mode: "project", pattern: "{ticket}-{slug}"},
        }));
        expect(resolveBranchSettings(projectRoot, "owner-repo", env).naming)
            .toEqual({mode: "smart", pattern: "{ticket}-{slug}"});
    });
});

describe("collaboration artifact paths", () => {
    test("keeps local artifacts below the project slug", () => {
        const paths = collaborationPaths(projectRoot, "owner-repo", "local", env);
        const root = join(env.PARAX_STATE_ROOT!, "projects", "owner-repo");

        expect(paths.todos).toBe(join(root, "TODOS.md"));
        expect(paths.designSystem).toBe(join(root, "DESIGN.md"));
        expect(paths.planDir).toBe(root);
        expect(paths.reviewDir).toBe(root);
    });

    test("places shared artifacts in the repository contract paths", () => {
        const paths = collaborationPaths(projectRoot, "owner-repo", "shared", env);

        expect(paths.todos).toBe(join(projectRoot, "TODOS.md"));
        expect(paths.designSystem).toBe(join(projectRoot, "DESIGN.md"));
        expect(paths.planDir).toBe(join(projectRoot, ".parax", "plans"));
        expect(paths.reviewDir).toBe(join(projectRoot, ".parax", "reviews"));
        expect(sharedProjectConfigPath(projectRoot))
            .toBe(join(projectRoot, ".parax", "config.json"));
    });
});
