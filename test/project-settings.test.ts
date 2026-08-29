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
    symlinkSync,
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
            branch_naming: {mode: "smart", pattern: " {ticket}-{slug} "},
            base_branch: " trunk ",
            protected_branches: ["production", " production ", "main", "production"],
        }, env);
        const second = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: " {ticket}-{slug} "},
            base_branch: " trunk ",
            protected_branches: ["production", " production ", "main", "production"],
        }, env);

        expect(first.changed).toBe(true);
        expect(second.changed).toBe(false);
        expect(readFileSync(first.path, "utf8")).toBe(`{
  "version": 1,
  "branch_naming": {
    "mode": "smart",
    "pattern": "{ticket}-{slug}"
  },
  "base_branch": "trunk",
  "protected_branches": [
    "production",
    "main"
  ]
}\n`);
        expect(statSync(first.path).mode & 0o777).toBe(0o600);
    });

    test("merges omitted fields and removes only explicitly undefined fields", () => {
        const first = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "trunk",
            protected_branches: ["release/*"],
        }, env);
        writeProjectSettings("owner-repo", {base_branch: "develop"}, env);
        expect(readProjectSettings(first.path)).toEqual({
            version: 1,
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "develop",
            protected_branches: ["release/*"],
        });

        writeProjectSettings("owner-repo", {
            branch_naming: undefined,
            base_branch: undefined,
        }, env);
        expect(readProjectSettings(first.path)).toEqual({
            version: 1,
            protected_branches: ["release/*"],
        });
    });

    test("rejects non-canonical config bytes without rewriting them", () => {
        const path = writeProjectSettings("owner-repo", {
            branch_naming: {mode: "smart", pattern: "{type}/{slug}"},
            base_branch: "trunk",
            protected_branches: ["release/*"],
        }, env).path;
        const canonical = readFileSync(path, "utf8");
        const value = JSON.parse(canonical) as Record<string, unknown>;
        const mutations: Array<[string, string | Buffer]> = [
            ["compact", JSON.stringify(value)],
            ["missing final newline", canonical.slice(0, -1)],
            ["extra final newline", `${canonical}\n`],
            ["CRLF", canonical.replaceAll("\n", "\r\n")],
            ["NUL", canonical.replace("trunk", "trunk\0")],
            ["invalid UTF-8", Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d, 0x0a])],
            ["top-level field order", `${JSON.stringify({
                base_branch: value.base_branch,
                version: value.version,
                branch_naming: value.branch_naming,
                protected_branches: value.protected_branches,
            }, null, 2)}\n`],
            ["nested field order", `${JSON.stringify({
                version: value.version,
                branch_naming: {pattern: "{type}/{slug}", mode: "smart"},
                base_branch: value.base_branch,
                protected_branches: value.protected_branches,
            }, null, 2)}\n`],
        ];
        for (const [label, content] of mutations) {
            writeFileSync(path, content);
            expect(() => readProjectSettings(path), label).toThrow("invalid project settings");
            expect(readFileSync(path).equals(Buffer.isBuffer(content) ? content : Buffer.from(content))).toBe(true);
        }
    });

    test("rejects config symlinks and fixed-name paths outside a slug directory", () => {
        const path = projectConfigPath("owner-repo", env);
        const target = join(sandbox, "foreign.json");
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(target, '{"foreign":true}\n');
        symlinkSync(target, path);
        expect(() => readProjectSettings(path)).toThrow(/regular file|symlink/i);
        expect(() => writeProjectSettings("owner-repo", {base_branch: "trunk"}, env))
            .toThrow(/regular file|symlink/i);
        expect(readFileSync(target, "utf8")).toBe('{"foreign":true}\n');

        rmSync(path);
        symlinkSync(join(sandbox, "missing.json"), path);
        expect(() => readProjectSettings(path)).toThrow(/regular file|symlink/i);
        expect(() => readProjectSettings(join(sandbox, "config.json"))).toThrow("invalid project settings path");
    });

    test("preserves malformed state and cleans only recognized interrupted temp files", () => {
        const path = projectConfigPath("owner-repo", env);
        mkdirSync(join(path, ".."), {recursive: true});
        writeFileSync(path, "{broken\n");
        expect(() => writeProjectSettings("owner-repo", {base_branch: "trunk"}, env))
            .toThrow("invalid project settings");
        expect(readFileSync(path, "utf8")).toBe("{broken\n");

        writeFileSync(path, '{\n  "version": 1\n}\n');
        const interrupted = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
        const unrelated = `${path}.backup`;
        writeFileSync(interrupted, "partial\n");
        writeFileSync(unrelated, "backup\n");
        writeProjectSettings("owner-repo", {base_branch: "trunk"}, env);
        expect(existsSync(interrupted)).toBe(false);
        expect(readFileSync(unrelated, "utf8")).toBe("backup\n");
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
        expect(readProjectSettings(projectConfigPath("owner-repo", env))).toEqual({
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
            {version: 1, branch_naming: {mode: "smart", unexpected: true}},
            {version: 1, branch_naming: {mode: "smart", pattern: ""}},
            {version: 1, branch_naming: {mode: "smart", pattern: " {ticket} "}},
            {version: 1, base_branch: ""},
            {version: 1, base_branch: " trunk "},
            {version: 1, protected_branches: [""]},
            {version: 1, protected_branches: ["main", "main"]},
        ]) {
            writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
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
