/**
 * @fileoverview 用本地发布归档验证安装、换版和启动器，并核对 Windows 脚本合同
 */
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";

const root = join(import.meta.dir, "..");
const latest = "/latest/download/VERSION";
const asset = "/download/v1.0.0/parax-1.0.0.tar.gz";
const requests: string[] = [];
let server: ReturnType<typeof Bun.serve>;
let base: string;
let suite: string, box: string, home: string, bin: string, tmp: string, pointer: string, launcher: string;
let env: Record<string, string>;
let versionText: string, archive: string;

/**
 * 在隔离的命令目录放置可执行脚本
 * @param path 命令路径
 * @param body 脚本内容
 */
function executable(path: string, body: string) {
    writeFileSync(path, `#!/bin/sh\n${body}\n`, {mode: 0o755});
}

/**
 * 运行隔离进程，同时让本地服务处理下载请求
 * @param args 命令及参数
 */
async function run(...args: string[]) {
    const child = Bun.spawn(args, {env, cwd: home, stdout: "pipe", stderr: "pipe"});
    const [status, out, err] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    return {status, out, err};
}

/**
 * 从隔离 HOME 启动安装
 * @param args 安装参数
 */
function install(...args: string[]) {
    return run(join(root, "install.sh"), ...args);
}

/**
 * 读取归档中的 Setup 实际收到的参数与来源
 */
function setupCall() {
    return JSON.parse(readFileSync(join(home, "setup.json"), "utf8"));
}

describe.if(process.platform !== "win32")("POSIX release installer", () => {
beforeAll(() => {
    suite = mkdtempSync(join(tmpdir(), "parax-installer-"));
    const pkg = join(suite, "package");
    mkdirSync(join(pkg, "bin"), {recursive: true});
    writeFileSync(join(pkg, "package.json"), JSON.stringify({name: "parax-skills", version: "1.0.0"}));
    writeFileSync(join(pkg, "setup.ts"), `await Bun.write(process.env.HOME + '/setup.json', JSON.stringify({
        args: process.argv.slice(2), method: process.env.PARAX_INSTALL_METHOD, source: process.env.PARAX_INSTALL_SOURCE
    })); process.exit(Number(process.env.SETUP_STATUS || 0));`);
    writeFileSync(join(pkg, "bin/parax.ts"), `if (process.argv[2] !== '--version') { process.exit(2); } console.log('1.0.0');`);
    archive = join(suite, "release.tar.gz");
    const tar = Bun.spawnSync(["tar", "-czf", archive, "-C", pkg, "."]);
    expect(tar.exitCode, tar.stderr.toString()).toBe(0);
    server = Bun.serve({
        hostname: "127.0.0.1", port: 0,
        fetch(request) {
            const path = new URL(request.url).pathname;
            requests.push(path);
            if (path === latest) {
                return new Response(versionText);
            }
            if (path === asset) {
                return new Response(Bun.file(archive));
            }
            if (path === "/bun-install") {
                return new Response('set -eu\nmkdir -p "$BUN_INSTALL/bin"\nln -sf "$REAL_BUN" "$BUN_INSTALL/bin/bun"\n');
            }
            return new Response(null, {status: 404});
        },
    });
    base = server.url.origin;
});

beforeEach(() => {
    requests.length = 0;
    archive = join(suite, "release.tar.gz");
    versionText = " 1.0.0\r\n";
    box = mkdtempSync(join(suite, "case-"));
    home = join(box, "user's home");
    bin = join(box, "commands");
    tmp = join(box, "tmp");
    for (const dir of [home, bin, tmp]) {
        mkdirSync(dir);
    }
    pointer = join(home, ".parax/install/current-version");
    launcher = join(home, ".local/bin/parax");
    // 仅开放系统工具，避免本机装过的宿主或 Bun 掩盖缺失场景
    for (const name of ["awk", "bash", "cat", "chmod", "grep", "gzip", "id", "ln", "mkdir", "mktemp", "mv", "rm", "sed", "tar"]) {
        symlinkSync(Bun.which(name)!, join(bin, name));
    }
    symlinkSync(process.execPath, join(bin, "bun"));
    executable(join(bin, "curl"), 'case "$2" in https://bun.sh/install) exec "$REAL_CURL" "$1" "$BASE/bun-install" ;; "$BASE"/*) exec "$REAL_CURL" "$@" ;; *) exit 98 ;; esac');
    env = {
        HOME: home, TMPDIR: tmp, PATH: bin, BASE: base, REAL_CURL: Bun.which("curl")!, REAL_BUN: process.execPath,
        BUN_INSTALL: join(home, ".bun"), PARAX_RELEASE_BASE_URL: base,
    };
});

afterEach(() => rmSync(box, {recursive: true, force: true}));
afterAll(() => {
    server.stop(true);
    rmSync(suite, {recursive: true, force: true});
});

test("bare install without a native host exits before writes or downloads", async () => {
    rmSync(join(bin, "bun"));
    const result = await install();
    expect(result.status).toBe(1);
    expect(result.err).toContain("No native Claude Code, Codex or AGY CLI found. Install one or pass --host explicitly.");
    expect(readdirSync(home)).toEqual([]);
    expect(readdirSync(tmp)).toEqual([]);
    expect(requests).toEqual([]);
});

test("bare install accepts AGY as the only native host", async () => {
    executable(join(bin, "agy"), "exit 0");
    const result = await install();
    expect(result.status, result.err).toBe(0);
    expect(setupCall()).toEqual({method: "release", source: base, args: []});
});

test("bare install fetches latest and launches the version selected by Setup", async () => {
    executable(join(bin, "claude"), "exit 0");
    env.PARAX_RELEASE_BASE_URL = `${base}/unused`;
    const result = await install("--base-url", `${base}/`);
    expect(result.status, result.err).toBe(0);
    expect(result.out).toContain(join(home, ".local/bin"));
    expect(requests).toEqual([latest, asset]);
    expect(setupCall()).toEqual({method: "release", source: base, args: []});
    expect(readFileSync(pointer, "utf8")).toBe("1.0.0\n");
    const lines = readFileSync(launcher, "utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe("# parax-managed-launcher");
    expect(await run(launcher, "--version")).toEqual({status: 0, out: "1.0.0\n", err: ""});
});

test("the launcher keeps Bun from a relative PATH across working directories", async () => {
    symlinkSync(bin, join(home, "rel bin"));
    env.PATH = "./rel bin";
    const result = await install("--host", "claude", "--version", "1.0.0");
    expect(result.status, result.err).toBe(0);
    env.PATH = tmp;
    for (const cwd of [home, box]) {
        const child = Bun.spawnSync([launcher, "--version"], {cwd, env});
        expect(child.exitCode, child.stderr.toString()).toBe(0);
        expect(child.stdout.toString()).toBe("1.0.0\n");
        expect(child.stderr.toString()).toBe("");
    }
});

test("pinned installs preserve Setup arguments and reuse a matching release offline", async () => {
    const args = ["--host", "codex", "--version", "1.0.0", "--model", "model * name", "--quiet"];
    for (const expected of [[asset], []]) {
        requests.length = 0;
        const result = await install(...args);
        expect(result.status, result.err).toBe(0);
        expect(requests).toEqual(expected);
        expect(setupCall().args).toEqual(["--host", "codex", "--model", "model * name", "--quiet", "--allow-downgrade"]);
    }
});

test("Setup failure preserves the previous pointer and launcher", async () => {
    mkdirSync(join(home, ".local/bin"), {recursive: true});
    mkdirSync(join(home, ".parax/install"), {recursive: true});
    writeFileSync(pointer, "0.9.0\n");
    const previous = "#!/bin/sh\n# parax-managed-launcher\necho old\n";
    writeFileSync(launcher, previous);
    env.SETUP_STATUS = "23";
    expect((await install("--host=claude", "--quiet")).status).toBe(23);
    expect(setupCall().args).toEqual(["--host=claude", "--quiet"]);
    expect(readFileSync(pointer, "utf8")).toBe("0.9.0\n");
    expect(readFileSync(launcher, "utf8")).toBe(previous);
});

test("repair bypasses host detection without a synthetic host argument", async () => {
    const result = await install("--repair", "--quiet");
    expect(result.status, result.err).toBe(0);
    expect(setupCall().args).toEqual(["--repair", "--quiet"]);
});

test("WSL skips a Windows host and keeps searching for a native host", async () => {
    const win = join(box, "windows");
    mkdirSync(win);
    env.PATH = `${win}:${bin}`;
    executable(join(win, "claude"), "exit 0");
    executable(join(bin, "wslpath"), 'case "$1:$2" in -w:*/windows/*) printf "%s\\n" \'C:\\bin\\claude.exe\' ;; *) printf "%s\\n" "$2" ;; esac');
    expect((await install()).status).toBe(1);
    expect(requests).toEqual([]);
    executable(join(bin, "claude"), "exit 0");
    const result = await install();
    expect(result.status, result.err).toBe(0);
    expect(setupCall().args).toEqual([]);
});

test("an unmanaged launcher is left untouched", async () => {
    mkdirSync(join(home, ".local/bin"), {recursive: true});
    writeFileSync(launcher, "third party\n");
    const result = await install("--repair");
    expect(result.status).toBe(1);
    expect(result.err).toContain("unmanaged");
    expect(readFileSync(launcher, "utf8")).toBe("third party\n");
    expect(existsSync(pointer)).toBe(false);
});

for (const runtime of ["missing", "1.3.7"]) {
    test(`bootstraps ${runtime} Bun and starts the launcher without Bun on PATH`, async () => {
        rmSync(join(bin, "bun"));
        if (runtime !== "missing") {
            executable(join(bin, "bun"), `echo ${runtime}`);
        }
        env.PARAX_BIN_DIR = join(home, ".bun/bin");
        const result = await install("--host", "claude");
        expect(result.status, result.err).toBe(0);
        expect(requests).toEqual(["/bun-install", latest, asset]);
        expect(result.out).toContain(`Add ${env.PARAX_BIN_DIR} to your PATH`);
        expect(await run(join(env.PARAX_BIN_DIR, "parax"), "--version")).toEqual({status: 0, out: "1.0.0\n", err: ""});
    });
}

test("rejects invalid explicit and latest versions before requesting an archive", async () => {
    expect((await install("--repair", "--version", "01.0.0")).status).toBe(1);
    expect(requests).toEqual([]);
    versionText = "1.0.0\n2.0.0";
    expect((await install("--repair")).status).toBe(1);
    expect(requests).toEqual([latest]);
    expect(existsSync(pointer)).toBe(false);
});

test("rejects the wrong package identity and cleans staging and temporary files", async () => {
    archive = join(box, "bad.tar.gz");
    writeFileSync(join(box, "package.json"), JSON.stringify({name: "other", version: "1.0.0"}));
    const tar = Bun.spawnSync(["tar", "-czf", archive, "-C", box, "package.json"]);
    expect(tar.exitCode, tar.stderr.toString()).toBe(0);
    const result = await install("--repair", "--version", "1.0.0");
    expect(result.status).toBe(1);
    expect(result.err).toContain("package name or version");
    expect(readdirSync(join(home, ".parax/install/releases"))).toEqual([]);
    expect(readdirSync(tmp)).toEqual([]);
    expect(existsSync(pointer)).toBe(false);
});

});

test.each(["constructor", "toString"])("the public CLI rejects inherited command %s", (command) => {
    const result = Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), command]);
    expect(result.exitCode).toBe(2);
    expect(result.stdout.toString()).toStartWith("Usage: parax ");
});

if (process.platform === "win32") {
    test("the emitted Windows launcher forwards spaced arguments and returns the runtime exit code", () => {
        const home = mkdtempSync(join(tmpdir(), "parax user "));
        const bin = join(home, "Local AppData", "parax", "bin");
        const install = join(home, ".parax", "install");
        const runtime = join(install, "releases", "1.0.0", "bin");
        const launcher = join(bin, "parax.cmd");
        try {
            mkdirSync(runtime, {recursive: true});
            writeFileSync(join(runtime, "parax.ts"), 'console.log(JSON.stringify(process.argv.slice(2))); process.exit(37);');
            const env = {...process.env, USERPROFILE: home, TEST_BIN: bin, TEST_INSTALL: install, TEST_BUN: process.execPath};
            // 使用安装器实际写入口和版本指针的代码，不改用户注册表
            const ps = readFileSync(join(root, "install.ps1"), "utf8");
            const activation = ps.slice(ps.indexOf("[IO.Directory]::CreateDirectory($BinDir)"), ps.indexOf("$userPath ="));
            const setup = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
                '$ErrorActionPreference="Stop"; $Version="1.0.0"; $BinDir=$env:TEST_BIN; $InstallRoot=$env:TEST_INSTALL; $BunExe=$env:TEST_BUN; $Launcher=Join-Path $BinDir "parax.cmd"; ' + activation], {env, encoding: "utf8"});
            expect(setup.status, setup.stderr).toBe(0);
            expect(readFileSync(join(install, "current-version"))).toEqual(Buffer.from("1.0.0\n", "ascii"));
            const result = spawnSync("cmd.exe", ["/d", "/s", "/c", `""${launcher}" "two words" plain"`], {env, encoding: "utf8", windowsVerbatimArguments: true});
            expect(result.status, result.stderr).toBe(37);
            expect(JSON.parse(result.stdout.trim())).toEqual(["two words", "plain"]);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
}

test("PowerShell binds named switches, gates activation and emits the Windows launcher", () => {
    const ps = readFileSync(join(root, "install.ps1"), "utf8");
    expect(ps).toContain("Get-Command agy -ErrorAction SilentlyContinue");
    const params = ps.match(/^\[CmdletBinding\(\)\]\r?\nparam\(([\s\S]*?)\n\)/m)?.[1];
    expect(params?.match(/\[\w+\]\$\w+/g)).toEqual([
        "[string]$TargetHost", "[string]$Version", "[string]$BaseUrl",
        "[string]$Model", "[switch]$Quiet", "[switch]$Repair", "[switch]$Help",
    ]);
    expect(ps).not.toMatch(/\$Host\b|Add-Type|SHA-?256/i);
    expect(ps).toContain('& "$env:SystemRoot\\System32\\tar.exe" -xzf');
    const setup = ps.indexOf('& $BunExe "$ReleaseDir\\setup.ts" @SetupArgs');
    expect(setup).toBeGreaterThan(0);
    expect(ps.slice(setup)).toMatch(/@SetupArgs\s+\$SetupExit = \$LASTEXITCODE\s+\} finally \{/);
    expect(ps).toMatch(/if \(\$SetupExit -ne 0\) \{\s+exit \$SetupExit\s+\}/);
    const gate = ps.indexOf("exit $SetupExit");
    for (const [name, saved] of [["METHOD", "$PreviousMethod"], ["SOURCE", "$PreviousSource"]]) {
        const variable = `$env:PARAX_INSTALL_${name}`;
        const save = ps.indexOf(`${saved} = ${variable}`);
        expect(save).toBeGreaterThan(0);
        expect(ps.indexOf(`${variable} = `)).toBeGreaterThan(save);
        expect(ps.slice(setup, gate)).toContain(`${variable} = ${saved}`);
    }
    expect(ps.indexOf("[IO.File]::WriteAllText(")).toBeGreaterThan(gate);
    expect(ps).toContain('"$Version`n", [Text.Encoding]::ASCII)');
    expect(ps).toContain('[IO.File]::Replace("$Pointer.$PID", $Pointer,');
    expect(ps.indexOf("Set-Content -LiteralPath $Launcher")).toBeGreaterThan(gate);
    expect(ps.match(/-Value @\(\r?\n([\s\S]*?)\r?\n\)/)?.[1]?.split(/\r?\n/).map(line => line.trim())).toEqual([
        "'@rem parax-managed-launcher'", "'@set /p \"v=\"<\"%USERPROFILE%\\.parax\\install\\current-version\"'",
        '"@`"$BunExe`" `"%USERPROFILE%\\.parax\\install\\releases\\%v%\\bin\\parax.ts`" %*"',
    ]);
    const shell = Bun.which("pwsh") ?? Bun.which("powershell");
    if (shell) {
        const parse = Bun.spawnSync([shell, "-NoProfile", "-NonInteractive", "-Command",
            "$tokens=$null; $errors=$null; [void][Management.Automation.Language.Parser]::ParseFile((Resolve-Path install.ps1),[ref]$tokens,[ref]$errors); if ($errors) { $errors; exit 1 }"], {cwd: root});
        expect(parse.exitCode, parse.stdout.toString() + parse.stderr.toString()).toBe(0);
    }
});
