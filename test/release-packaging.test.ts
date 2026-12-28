/**
 * @fileoverview 用离线依赖实测发布归档、包内命令和本地下载核验
 */
import {expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import manifest from "../package.json";
import {HOST_HOOKS, packRelease} from "../scripts/pack-release";

const repo = join(import.meta.dir, "..");

/**
 * 用工作树中已安装的生产依赖填充隔离的 Bun 缓存
 * @param name 依赖包名
 * @param cache 测试缓存目录
 */
function seedCache(name: string, cache: string): void {
    const src = join(repo, "node_modules", name);
    const pkg = JSON.parse(readFileSync(join(src, "package.json"), "utf8")) as {
        version: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>;
    };
    const dest = join(cache, `${name}@${pkg.version}@@@1`);
    if (existsSync(dest)) {
        return;
    }
    cpSync(src, dest, {recursive: true, dereference: true});
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
        seedCache(dep, cache);
    }
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) {
        if (existsSync(join(repo, "node_modules", dep))) {
            seedCache(dep, cache);
        }
    }
}

test("packs one offline runtime and verifies its GitHub release download locally", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-release-test-"));
    const fixture = join(root, "repo");
    const dist = join(root, "dist");
    const unpacked = join(root, "unpacked");
    const generated = join(root, "generated");
    const home = join(root, "home");
    const tmp = join(root, "tmp");
    const env = {HOME: home, USERPROFILE: home, TMPDIR: tmp, TEMP: tmp, TMP: tmp,
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, BUN_INSTALL_CACHE_DIR: join(root, "cache"),
        HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", NO_PROXY: "127.0.0.1"};
    const opts = {cwd: root, env, encoding: "utf8" as const};
    try {
        for (const dir of [fixture, unpacked, home, tmp]) {
            mkdirSync(dir);
        }
        for (const file of ["package.json", "bun.lock", ...manifest.files]) {
            const src = join(repo, file);
            if (statSync(src).isDirectory()) {
                symlinkSync(src, resolve(fixture, file), "junction");
            } else {
                copyFileSync(src, join(fixture, file));
            }
        }
        for (const file of ["install.sh", "install.ps1"]) {
            writeFileSync(join(fixture, file), `# ${file}\n`);
        }
        for (const name of Object.keys(manifest.dependencies)) {
            seedCache(name, env.BUN_INSTALL_CACHE_DIR);
        }
        packRelease(dist, fixture, env);
        const archive = `parax-${manifest.version}.tar.gz`;
        expect(readdirSync(dist).sort()).toEqual(["VERSION", "install.ps1", "install.sh", archive].sort());
        expect(readFileSync(join(dist, "VERSION"), "utf8")).toBe(`${manifest.version}\n`);
        for (const file of ["install.sh", "install.ps1"]) {
            expect(readFileSync(join(dist, file), "utf8")).toBe(`# ${file}\n`);
        }
        const tarball = join(dist, archive);
        const entries = execFileSync("tar", ["-tzf", tarball], opts).trimEnd().split(/\r?\n/);
        for (const path of ["package.json", "setup.ts", "skills/", "bin/", "lib/", "hosts/", "hooks/", "assets/pretext/pretext.js",
            "node_modules/playwright/cli.js", "node_modules/@clack/prompts/package.json"]) {
            expect(entries).toContain(path);
        }
        for (const path of ["setup", "setup.ps1", "eslint.config.mjs", ".git", "test", "dist", "node_modules/.bin", "node_modules/fsevents",
            ...Object.keys(manifest.devDependencies).map(name => `node_modules/${name}`)]) {
            expect(entries.filter(entry => entry === path || entry.startsWith(`${path}/`))).toEqual([]);
        }
        expect(entries.filter(entry => entry.endsWith(".node"))).toEqual([]);
        execFileSync("tar", ["-xzf", tarball, "-C", unpacked], opts);
        const packed = JSON.parse(readFileSync(join(unpacked, "package.json"), "utf8"));
        expect(packed).not.toHaveProperty("devDependencies");
        for (const key of ["eval:compare", "eval:list", "eval:summary", "test:select"] as const) {
            expect(entries).not.toContain(manifest.scripts[key].slice("bun ".length));
        }
        expect(packed.scripts).toEqual({build: manifest.scripts.build});
        expect(entries).toContain("scripts/pack-release.ts");
        expect(lstatSync(join(unpacked, "skills")).isDirectory()).toBe(true);
        for (const file of ["bin/parax.ts",
            "hooks/agy/careful-hook", "hooks/agy/freeze-hook", "hooks/agy/question-fallback-hook", "hooks/agy/recovery-hook",
            "hooks/claude/auq-error-fallback-hook", "hooks/claude/careful-hook", "hooks/claude/freeze-hook", "hooks/claude/recovery-hook",
            "hooks/codex/question-fallback-hook", "hooks/codex/recovery-hook", "hooks/codex/safety-hook"]) {
            expect(statSync(join(unpacked, file)).mode & 0o111).not.toBe(0);
            if (file.startsWith("hooks/")) {
                const entry = file.replace(/agy\/(careful|freeze)-hook$/, "agy/safety-hook");
                expect(entries).toContain(`${entry}.ts`);
                const cmd = readFileSync(join(unpacked, `${file}.cmd`), "utf8");
                expect(cmd).toContain(`bun "%~dp0${entry.split("/").at(-1)}.ts"`);
                expect(cmd).toContain("%USERPROFILE%\\.bun\\bin\\bun.exe");
                expect(cmd).toContain("%BUN_INSTALL%\\bin\\bun.exe");
                if (file === "hooks/codex/safety-hook") {
                    expect(cmd).toMatch(/"%SystemRoot%\\System32\\findstr\.exe" .*2>nul/);
                }
                expect(cmd).not.toMatch(/\bbash\b/i);
            }
        }
        expect(execFileSync(process.execPath, ["--no-install", join(unpacked, "node_modules/playwright/cli.js"), "--version"], opts)).toContain("Version");
        expect(execFileSync(process.execPath, ["--no-install", join(unpacked, "bin/parax.ts"), "--help"], opts)).toContain("Usage: parax");
        execFileSync(process.execPath, ["--no-install", join(unpacked, "scripts/gen-skill-docs.ts"), "--model", "gpt"], {
            ...opts, env: {...env, PARAX_GENERATED_ROOT: generated, PARAX_HOST: "codex"},
        });
        expect(existsSync(join(generated, ".agents/skills/parax-plan/SKILL.md"))).toBe(true);
        expect(execFileSync(process.execPath, [join(repo, "scripts/verify-release.ts"), "--dist", dist], opts).trim())
            .toBe(`RELEASE_PACKAGE_OK ${manifest.name} ${manifest.version}`);
        rmSync(join(fixture, "install.ps1"));
        expect(() => packRelease(dist, fixture, env)).toThrow("install.ps1");
        expect(readdirSync(tmp)).toEqual([]);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
}, 30_000);

test("rejects a foreign package, malformed version or mismatched VERSION before installing", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-release-identity-"));
    try {
        for (const change of [{name: "other"}, {version: "1.0"}, {version: "01.0.0"}]) {
            writeFileSync(join(root, "package.json"), JSON.stringify({...manifest, ...change}));
            expect(() => packRelease(root, root)).toThrow("Invalid release package identity");
        }
        copyFileSync(join(repo, "package.json"), join(root, "package.json"));
        writeFileSync(join(root, "VERSION"), manifest.version);
        expect(() => packRelease(root, root)).toThrow("VERSION does not match package.json");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test.each(process.platform === "win32" ? ["profile", "path", "install"] : ["profile"])("all hook launchers find Bun via %s", source => {
    const home = mkdtempSync(join(tmpdir(), "hook home-"));
    try {
        const windows = process.platform === "win32";
        const bin = join(home, source === "profile" ? ".bun/bin" : "custom (Bun)/bin");
        const env = {...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home, PARAX_STATE_ROOT: join(home, "state"),
            BUN_INSTALL: source === "install" ? join(home, "custom (Bun)") : "",
            PATH: windows ? `${process.env.SystemRoot}\\System32` : home};
        if (source === "path") {
            env.PATH = bin;
        }
        mkdirSync(bin, {recursive: true});
        if (windows) {
            copyFileSync(process.execPath, join(bin, "bun.exe"));
        } else {
            symlinkSync(Bun.which("bash")!, join(home, "bash"));
            symlinkSync(process.execPath, join(bin, "bun"));
        }
        writeFileSync(join(home, "probe.ts"), 'await Bun.write("started", process.argv[1]);');
        for (const [host, names] of Object.entries(HOST_HOOKS)) {
            for (const name of names) {
                const entry = join(repo, "hooks", host, `${name}-hook`);
                const args = windows ? [process.env.ComSpec!, "/d", "/s", "/c", `""${entry}.cmd""`] : [entry];
                const result = Bun.spawnSync(args, {cwd: home, windowsVerbatimArguments: windows, stdin: Buffer.from("{}"),
                    env: {...env, BUN_OPTIONS: "--preload=./probe.ts"}});
                const started = join(home, "started");
                expect(existsSync(started), `${entry}: ${result.stderr}`).toBe(true);
                const target = host === "agy" && ["careful", "freeze"].includes(name) ? "safety" : name;
                expect(readFileSync(started, "utf8")).toBe(join(repo, "hooks", host, `${target}-hook.ts`));
                rmSync(started);
            }
        }
    } finally {
        rmSync(home, {recursive: true, force: true});
    }
});
