/**
 * @fileoverview 验证 Implement 安装 Pretext 依赖及对应锁文件
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-pretext-install.ts");
const roots: string[] = [];

/**
 * 构造含目标包与另一版本相同的依赖的锁文件
 * @param manager 包管理器
 * @param version 目标包的锁定版本
 */
function lockText(manager: "bun" | "pnpm" | "yarn" | "npm", version = "0.0.8"): string {
    const dependencies = {"@chenglou/pretext": "0.0.8"};
    switch (manager) {
        case "bun":
            return JSON.stringify({workspaces: {"": {dependencies}}, packages: {
                "@chenglou/pretext": [`@chenglou/pretext@${version}`], other: ["other@0.0.8"],
            }});
        case "pnpm":
            return `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      '@chenglou/pretext':\n        specifier: 0.0.8\n        version: ${version}\npackages:\n  '@chenglou/pretext@${version}': {}\n  other@0.0.8: {}\n`;
        case "yarn":
            return `"@chenglou/pretext@0.0.8", "@chenglou/pretext@^0.0.8":\n  version "${version}"\n\nother@0.0.8:\n  version "0.0.8"\n`;
        case "npm":
            return JSON.stringify({name: "fixture", lockfileVersion: 3, packages: {"": {name: "fixture", dependencies},
                "node_modules/@chenglou/pretext": {version, resolved: `https://registry.npmjs.org/@chenglou/pretext/-/pretext-${version}.tgz`}}});
    }
}

/**
 * 在夹具目录写入当前平台可执行的包管理器替身
 * @param bin 替身目录
 * @param name 命令名
 * @param body Node 脚本正文
 */
function writeManager(bin: string, name: string, body: string): void {
    const stub = join(bin, name);
    if (process.platform === "win32") {
        writeFileSync(`${stub}.cjs`, body);
        writeFileSync(`${stub}.cmd`, `@node "%~dp0${name}.cjs" %*\r\n`);
    } else {
        writeFileSync(stub, `#!/usr/bin/env node\n${body}\n`, {mode: 0o755});
    }
}

/**
 * 创建包管理器安装夹具
 * @param manager 包管理器
 * @returns 项目和命令替身路径
 */
function fixture(manager: "bun" | "pnpm" | "yarn" | "npm") {
    const root = mkdtempSync(join(tmpdir(), "parax-pretext-install-"));
    roots.push(root);
    const project = join(root, "project");
    const source = join(project, "src", "page.tsx");
    const bin = join(root, "bin");
    const log = join(root, "manager.json");
    mkdirSync(join(project, "src"), {recursive: true});
    mkdirSync(bin);
    writeFileSync(source, "export default null;\n");
    writeFileSync(join(project, "package.json"), JSON.stringify({name: "fixture", private: true}, null, 2) + "\n");
    const lockName = {bun: "bun.lock", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock", npm: "package-lock.json"}[manager];
    writeFileSync(join(project, lockName), `${manager} lock before\n`);
    writeManager(bin, manager, [
        "const fs = require('fs'); const path = require('path');",
        "const pkgPath = path.join(process.cwd(), 'package.json');",
        "const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));",
        "pkg.dependencies = {...pkg.dependencies, '@chenglou/pretext': '0.0.8'};",
        "fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\\n');",
        "fs.mkdirSync('node_modules/@chenglou/pretext', {recursive: true});",
        "fs.writeFileSync('node_modules/@chenglou/pretext/package.json', JSON.stringify({name: '@chenglou/pretext', version: '0.0.8'}));",
        "fs.writeFileSync('node_modules/@chenglou/pretext/index.js', 'exports.ready = true;\\n');",
        `fs.writeFileSync(${JSON.stringify(lockName)}, ${JSON.stringify(lockText(manager))});`,
        "fs.writeFileSync(process.env.STUB_LOG, JSON.stringify(process.argv.slice(2)));",
    ].join("\n"));
    return {root, project, source, bin, log, manager, lockName};
}

/**
 * 执行 Pretext 安装命令
 * @param fx 安装夹具
 * @returns 命令结果
 */
function run(fx: ReturnType<typeof fixture>) {
    const child = Bun.spawnSync([process.execPath, CLI, "install", fx.source], {
        cwd: fx.project,
        env: {...process.env, PATH: `${fx.bin}${delimiter}${process.env.PATH}`, STUB_LOG: fx.log},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Implement Pretext dependency handoff", () => {
    for (const [manager, expected] of [
        ["bun", ["add", "--exact", "@chenglou/pretext@0.0.8"]],
        ["pnpm", ["add", "--save-exact", "@chenglou/pretext@0.0.8"]],
        ["yarn", ["add", "--exact", "@chenglou/pretext@0.0.8"]],
        ["npm", ["install", "--save-exact", "@chenglou/pretext@0.0.8"]],
    ] as const) {
        test(`${manager} installs the exact direct dependency and updates its lock`, () => {
            const fx = fixture(manager);
            const result = run(fx);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(JSON.parse(readFileSync(fx.log, "utf8"))).toEqual(expected);
            const pkg = JSON.parse(readFileSync(join(fx.project, "package.json"), "utf8"));
            expect(pkg.dependencies["@chenglou/pretext"]).toBe("0.0.8");
            expect(JSON.parse(result.stdout)).toMatchObject({changed: true, manager, version: "0.0.8"});
            const again = run(fx);
            expect(again.exitCode, again.stderr).toBe(0);
            expect(JSON.parse(again.stdout).changed).toBe(false);
        });
        if (manager !== "npm") {
            test(`${manager} repairs the target entry despite another package at the pinned version`, () => {
                const fx = fixture(manager);
                expect(run(fx).exitCode).toBe(0);
                writeFileSync(join(fx.project, fx.lockName), lockText(manager, "0.0.7"));
                rmSync(fx.log);
                const repaired = run(fx);
                expect(repaired.exitCode, repaired.stderr).toBe(0);
                expect(JSON.parse(readFileSync(fx.log, "utf8"))).toEqual(expected);
                expect(JSON.parse(repaired.stdout).changed).toBe(true);
            });
        }
    }

    test("Yarn reads the selected workspace when another workspace uses the exact version", () => {
        const fx = fixture("yarn");
        expect(run(fx).exitCode).toBe(0);
        const path = join(fx.project, fx.lockName);
        const lock = `__metadata:\n  version: 8\n"fixture@workspace:.":\n  resolution: "fixture@workspace:."\n  dependencies:\n    "@chenglou/pretext": "npm:0.0.7"\n"other@workspace:packages/other":\n  resolution: "other@workspace:packages/other"\n  dependencies:\n    "@chenglou/pretext": "npm:0.0.8"\n"@chenglou/pretext@npm:0.0.8":\n  version: 0.0.8\n`;
        writeFileSync(path, lock.replace("npm:0.0.7", "npm:0.0.8"));
        const exact = run(fx);
        expect(exact.exitCode, exact.stderr).toBe(0);
        expect(JSON.parse(exact.stdout).changed).toBe(false);
        writeFileSync(path, lock);
        const repair = run(fx);
        expect(repair.exitCode, repair.stderr).toBe(0);
        expect(JSON.parse(repair.stdout).changed).toBe(true);
    });

    test("checks the installed version and import through the Yarn project runtime", () => {
        const fx = fixture("yarn");
        expect(run(fx).exitCode).toBe(0);
        const runtime = join(fx.root, "yarn-runtime");
        mkdirSync(runtime);
        renameSync(join(fx.project, "node_modules"), join(runtime, "node_modules"));
        writeFileSync(join(fx.project, ".pnp.cjs"), "");
        writeManager(fx.bin, "yarn", `
if (process.argv[2] !== "node") {
    process.exit(42);
}
const result = require("node:child_process").spawnSync(process.execPath,
    ["--unhandled-rejections=warn", ...process.argv.slice(3)], {cwd: ${JSON.stringify(runtime)}});
process.exit(result.status ?? 1);`);
        const exact = run(fx);
        expect(exact.exitCode, exact.stderr).toBe(0);
        expect(JSON.parse(exact.stdout).changed).toBe(false);
        rmSync(join(runtime, "node_modules/@chenglou/pretext/index.js"));
        const broken = run(fx);
        expect(broken.exitCode).toBe(2);
        expect(broken.stderr).toContain("exit 42");
    });

    test("checks the package named by a pnpm workspace link", () => {
        const fx = fixture("pnpm");
        expect(run(fx).exitCode).toBe(0);
        const path = join(fx.project, fx.lockName);
        const lock = `importers:\n  .:\n    dependencies:\n      '@chenglou/pretext':\n        specifier: 0.0.8\n        version: link:../pretext\n`;
        writeFileSync(path, lock);
        const linked = join(fx.root, "pretext");
        const installed = join(fx.project, "node_modules/@chenglou/pretext");
        renameSync(installed, linked);
        symlinkSync(linked, installed, process.platform === "win32" ? "junction" : "dir");
        const exact = run(fx);
        expect(exact.exitCode, exact.stderr).toBe(0);
        expect(JSON.parse(exact.stdout).changed).toBe(false);
        const other = join(fx.root, "other");
        mkdirSync(other);
        writeFileSync(join(other, "package.json"), JSON.stringify({name: "unrelated", version: "0.0.8"}));
        writeFileSync(path, lock.replace("link:../pretext", "link:../other"));
        const wrong = run(fx);
        expect(wrong.exitCode, wrong.stderr).toBe(0);
        expect(JSON.parse(wrong.stdout).changed).toBe(true);
    });

    test.each(["absent", "outdated", "no lock", "unpinned manifest"])("installs from a real offline npm workspace: %s", (state) => {
        const fx = fixture("npm");
        const local = join(fx.project, "packages", "pretext");
        mkdirSync(local, {recursive: true});
        writeFileSync(join(local, "package.json"), JSON.stringify({name: "@chenglou/pretext", version: "0.0.8", main: "index.js"}));
        writeFileSync(join(local, "index.js"), "exports.ready = true;\n");
        writeFileSync(join(fx.project, "package.json"), JSON.stringify({name: "fixture", private: true, workspaces: ["packages/*"], dependencies: {"@chenglou/pretext": "0.0.8"}}));
        rmSync(join(fx.project, fx.lockName));
        const env = {
            ...process.env,
            HOME: fx.root,
            npm_config_cache: join(fx.root, "npm-cache"),
            npm_config_userconfig: join(fx.root, "npmrc"),
            npm_config_update_notifier: "false",
            npm_config_offline: "true",
            npm_config_audit: "false",
            npm_config_fund: "false",
        };
        const options = {cwd: fx.project, env, stdout: "pipe", stderr: "pipe"} as const;
        const path = join(fx.project, fx.lockName);
        let lock: string | undefined;
        if (state !== "no lock") {
            const prepare = Bun.spawnSync(["npm", "install", "--package-lock-only", "--ignore-scripts"], options);
            expect(prepare.exitCode, prepare.stderr.toString()).toBe(0);
            lock = readFileSync(path, "utf8");
        }
        if (state === "unpinned manifest") {
            writeFileSync(join(fx.project, "package.json"), JSON.stringify({name: "fixture", private: true, workspaces: ["packages/*"]}));
        }
        const resolve = ["node", "-e", 'console.log(require("@chenglou/pretext").ready)'];
        if (state === "outdated") {
            const old = join(fx.project, "node_modules/@chenglou/pretext");
            mkdirSync(old, {recursive: true});
            writeFileSync(join(old, "package.json"), JSON.stringify({name: "@chenglou/pretext", version: "0.0.7"}));
            writeFileSync(join(old, "index.js"), "exports.ready = false;\n");
            const before = Bun.spawnSync(resolve, options);
            expect(before.exitCode, before.stderr.toString()).toBe(0);
            expect(before.stdout.toString().trim()).toBe("false");
        } else {
            expect(Bun.spawnSync(resolve, options).exitCode).not.toBe(0);
        }
        const install = Bun.spawnSync([process.execPath, CLI, "install", fx.source], options);
        expect(install.exitCode, install.stderr.toString()).toBe(0);
        const loaded = Bun.spawnSync(resolve, options);
        expect(loaded.exitCode, loaded.stderr.toString()).toBe(0);
        expect(loaded.stdout.toString().trim()).toBe("true");
        expect(JSON.parse(install.stdout.toString())).toMatchObject({changed: true, manager: "npm"});
        const saved = readFileSync(path, "utf8");
        expect(JSON.parse(saved).packages[""].dependencies["@chenglou/pretext"]).toBe("0.0.8");
        if (lock !== undefined) {
            expect(saved).toBe(lock);
        }
    });

    test("npm repairs the Pretext lock entry when another package has the required version", () => {
        const fx = fixture("npm");
        const local = join(fx.project, "pretext");
        const unrelated = join(fx.project, "unrelated");
        mkdirSync(local);
        mkdirSync(unrelated);
        const localManifest = {name: "@chenglou/pretext", version: "0.0.7"};
        const owner = {name: "fixture", private: true, workspaces: ["pretext", "unrelated"], dependencies: {"@chenglou/pretext": "0.0.7"}};
        writeFileSync(join(local, "package.json"), JSON.stringify(localManifest));
        writeFileSync(join(local, "index.js"), "exports.ready = true;\n");
        writeFileSync(join(unrelated, "package.json"), JSON.stringify({name: "unrelated", version: "0.0.8"}));
        writeFileSync(join(fx.project, "package.json"), JSON.stringify(owner));
        const lockPath = join(fx.project, fx.lockName);
        rmSync(lockPath);
        const env = {
            ...process.env,
            HOME: fx.root,
            npm_config_cache: join(fx.root, "npm-cache"),
            npm_config_userconfig: join(fx.root, "npmrc"),
            npm_config_update_notifier: "false",
            npm_config_offline: "true",
            npm_config_audit: "false",
            npm_config_fund: "false",
        };
        const options = {cwd: fx.project, env, stdout: "pipe", stderr: "pipe"} as const;
        const prepare = Bun.spawnSync(["npm", "install", "--ignore-scripts"], options);
        expect(prepare.exitCode, prepare.stderr.toString()).toBe(0);
        expect(JSON.parse(readFileSync(lockPath, "utf8")).packages.pretext.version).toBe("0.0.7");
        localManifest.version = "0.0.8";
        owner.dependencies["@chenglou/pretext"] = "0.0.8";
        writeFileSync(join(local, "package.json"), JSON.stringify(localManifest));
        writeFileSync(join(fx.project, "package.json"), JSON.stringify(owner));
        const install = Bun.spawnSync([process.execPath, CLI, "install", fx.source], options);
        expect(install.exitCode, install.stderr.toString()).toBe(0);
        expect(JSON.parse(readFileSync(lockPath, "utf8")).packages.pretext.version).toBe("0.0.8");
        expect(JSON.parse(install.stdout.toString()).changed).toBe(true);
    });

    test.each([
        ["5.4", "specifiers:\n  '@chenglou/pretext': 0.0.8\ndependencies:\n  '@chenglou/pretext': 0.0.8", "/@chenglou/pretext/0.0.8"],
        ["6.0", "dependencies:\n  '@chenglou/pretext':\n    specifier: 0.0.8\n    version: 0.0.8", "/@chenglou/pretext@0.0.8"],
    ])("reads a pnpm %s standalone lock from the package root", (format, dependencies, key) => {
        const fx = fixture("pnpm");
        expect(run(fx).exitCode).toBe(0);
        const path = join(fx.project, fx.lockName);
        const lock = `lockfileVersion: '${format}'\n${dependencies}\npackages:\n  '${key}': {}\n`;
        writeFileSync(path, lock);
        const exact = run(fx);
        expect(exact.exitCode, exact.stderr).toBe(0);
        expect(JSON.parse(exact.stdout).changed).toBe(false);
        writeFileSync(path, lock.replace(key!, key!.replace("0.0.8", "0.0.7")));
        const repaired = run(fx);
        expect(repaired.exitCode, repaired.stderr).toBe(0);
        expect(JSON.parse(repaired.stdout).changed).toBe(true);
    });

    test("distinguishes an unnamed root dependency from its sibling in a binary lock", () => {
        const fx = fixture("npm");
        expect(run(fx).exitCode).toBe(0);
        const app = join(fx.project, "app");
        mkdirSync(app);
        const dependencies = {"@chenglou/pretext": "0.0.8"};
        const pkg = join(fx.project, "package.json");
        writeFileSync(pkg, JSON.stringify({workspaces: ["app"]}));
        writeFileSync(join(app, "package.json"), JSON.stringify({name: "app", dependencies}));
        const packages = {"": {workspaces: ["app"]}, app: {name: "app", dependencies},
            "node_modules/app": {link: true, resolved: "app"},
            "node_modules/@chenglou/pretext": {version: "0.0.8", resolved: "https://registry.npmjs.org/@chenglou/pretext/-/pretext-0.0.8.tgz"},
        };
        const npmLock = join(fx.project, fx.lockName);
        writeFileSync(npmLock, JSON.stringify({lockfileVersion: 3, packages}));
        writeFileSync(join(fx.project, "bunfig.toml"), "[install]\nsaveTextLockfile = false\n");
        const options = {cwd: fx.project, stdout: "pipe", stderr: "pipe"} as const;
        const migrated = Bun.spawnSync([process.execPath, "install", "--offline", "--lockfile-only"], options);
        expect(migrated.exitCode, migrated.stderr.toString()).toBe(0);
        rmSync(join(fx.project, fx.lockName));
        writeFileSync(pkg, JSON.stringify({workspaces: ["app"], dependencies}));
        writeManager(fx.bin, "bun", "process.exit(42);");
        const repair = run(fx);
        expect(repair.exitCode).toBe(2);
        expect(repair.stderr).toContain("bun failed to install Pretext: exit 42");
        rmSync(join(fx.project, "bun.lockb"));
        writeFileSync(npmLock, JSON.stringify({lockfileVersion: 3, packages: {...packages, "": {workspaces: ["app"], dependencies}}}));
        const updated = Bun.spawnSync([process.execPath, "install", "--offline", "--lockfile-only"], options);
        expect(updated.exitCode, updated.stderr.toString()).toBe(0);
        rmSync(npmLock);
        const exact = run(fx);
        expect(exact.exitCode, exact.stderr).toBe(0);
        expect(JSON.parse(exact.stdout).changed).toBe(false);
    });

    test("checks a binary lock workspace target even when the installed copy still imports", () => {
        const fx = fixture("npm");
        expect(run(fx).exitCode).toBe(0);
        rmSync(join(fx.project, fx.lockName));
        const local = join(fx.project, "local");
        mkdirSync(local);
        const path = join(local, "package.json");
        writeFileSync(path, JSON.stringify({name: "@chenglou/pretext", version: "0.0.8"}));
        writeFileSync(join(fx.project, "package.json"), JSON.stringify({name: "fixture", workspaces: ["local"], dependencies: {"@chenglou/pretext": "0.0.8"}}));
        writeFileSync(join(fx.project, "bunfig.toml"), "[install]\nsaveTextLockfile = false\n");
        const locked = Bun.spawnSync([process.execPath, "install", "--offline", "--lockfile-only"], {cwd: fx.project});
        expect(locked.exitCode, locked.stderr.toString()).toBe(0);
        writeManager(fx.bin, "bun", "process.exit(42);");
        const ready = run(fx);
        expect(ready.exitCode, ready.stderr).toBe(0);
        expect(JSON.parse(ready.stdout).changed).toBe(false);
        writeFileSync(path, JSON.stringify({name: "@chenglou/pretext", version: "0.0.7"}));
        const stale = run(fx);
        expect(stale.exitCode).toBe(2);
        expect(stale.stderr).toContain("bun failed to install Pretext: exit 42");
    });

    test.each(["lock target", "installed package"])("repairs a same-version npm dependency with a renamed %s", (renamed) => {
        const fx = fixture("npm");
        expect(run(fx).exitCode).toBe(0);
        const path = join(fx.project, fx.lockName);
        const lock = JSON.parse(readFileSync(path, "utf8"));
        const installed = "node_modules/@chenglou/pretext";
        lock.packages[installed] = {link: true, resolved: "local"};
        lock.packages.local = {name: renamed === "lock target" ? "unrelated" : "@chenglou/pretext", version: "0.0.8"};
        writeFileSync(path, JSON.stringify(lock));
        if (renamed === "installed package") {
            writeFileSync(join(fx.project, installed, "package.json"), JSON.stringify({name: "unrelated", version: "0.0.8"}));
        }
        const repaired = run(fx);
        expect(repaired.exitCode, repaired.stderr).toBe(0);
        expect(JSON.parse(repaired.stdout).changed).toBe(true);
    });

    test("reads a real binary Bun lock and reuses the installed dependency", () => {
        const fx = fixture("npm");
        expect(run(fx).exitCode).toBe(0);
        writeFileSync(join(fx.project, "bunfig.toml"), "[install]\nsaveTextLockfile = false\n");
        const migrated = Bun.spawnSync([process.execPath, "install", "--offline", "--lockfile-only"], {
            cwd: fx.project, stdout: "pipe", stderr: "pipe",
        });
        expect(migrated.exitCode, migrated.stderr.toString()).toBe(0);
        expect(existsSync(join(fx.project, "bun.lockb"))).toBe(true);
        rmSync(join(fx.project, fx.lockName));
        const result = run(fx);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({changed: false, manager: "bun"});
    });
});
