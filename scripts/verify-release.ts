#!/usr/bin/env bun
/**
 * @fileoverview 通过发布下载路径核验归档身份和包内命令
 */
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {parseArgs} from "node:util";
import {HOST_HOOKS, packRelease, readReleaseManifest} from "./pack-release";

/**
 * 下载指定附件并报告 HTTP 错误
 * @param url 发布附件地址
 */
async function download(url: string): Promise<Response> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Download failed: ${url} (HTTP ${response.status})`);
    }
    return response;
}

/**
 * 通过本地或指定发布站点实跑包内命令
 * @param dist 发布附件目录
 * @param baseUrl 可选的发布站点基址
 */
async function verifyRelease(dist = "dist", baseUrl?: string): Promise<void> {
    const repo = join(import.meta.dir, "..");
    const {name, version} = readReleaseManifest(repo);
    const archive = `parax-${version}.tar.gz`;
    const root = mkdtempSync(join(tmpdir(), "parax-verify-"));
    const home = join(root, "home");
    const tmp = join(root, "tmp");
    const unpacked = join(root, "unpacked");
    const env = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
        HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    };
    let server: Bun.Server<undefined> | undefined;
    try {
        for (const dir of [home, tmp, unpacked]) {
            mkdirSync(dir);
        }
        if (baseUrl === undefined) {
            if (!existsSync(dist)) {
                dist = join(root, "dist");
                packRelease(dist, repo, env);
            }
            const assets = new Map(["VERSION", "install.sh", "install.ps1"].map(file => [`/latest/download/${file}`, file]));
            assets.set(`/download/v${version}/${archive}`, archive);
            server = Bun.serve({
                hostname: "127.0.0.1", port: 0,
                /**
                 * 按发布路径返回对应的本地附件
                 * @param request 附件请求
                 */
                fetch(request) {
                    const file = assets.get(new URL(request.url).pathname);
                    return file ? new Response(Bun.file(join(dist, file))) : new Response(null, {status: 404});
                },
            });
            baseUrl = server.url.href;
        }
        const base = baseUrl.replace(/\/$/, "");
        const remoteVersion = await download(`${base}/latest/download/VERSION`);
        if (await remoteVersion.text() !== `${version}\n`) {
            throw new Error(`Downloaded VERSION does not match ${version}`);
        }
        const tarball = join(root, archive);
        await Bun.write(tarball, await download(`${base}/download/v${version}/${archive}`));
        execFileSync("tar", ["-xzf", tarball, "-C", unpacked], {cwd: root, env});
        const installed: {name?: unknown; version?: unknown} = await Bun.file(join(unpacked, "package.json")).json();
        if (installed.name !== name || installed.version !== version) {
            throw new Error(`Downloaded package does not match ${name} ${version}`);
        }
        for (const [host, names] of Object.entries(HOST_HOOKS)) {
            for (const hook of names) {
                const wrapper = join(unpacked, "hooks", host, `${hook}-hook.cmd`);
                if (!statSync(wrapper).isFile()) {
                    throw new Error(`Invalid Windows hook wrapper: ${wrapper}`);
                }
            }
        }
        const help = execFileSync(process.execPath, ["--no-install", join(unpacked, "bin/parax.ts"), "--help"], {cwd: root, env, encoding: "utf8"});
        if (!help.includes("Usage: parax")) {
            throw new Error("Unexpected ParaX help output");
        }
        execFileSync(process.execPath, ["--no-install", join(unpacked, "node_modules/playwright/cli.js"), "--version"], {cwd: root, env});
        console.log(`RELEASE_PACKAGE_OK ${name} ${version}`);
    } finally {
        server?.stop(true);
        rmSync(root, {recursive: true, force: true});
    }
}

if (import.meta.main) {
    const {values} = parseArgs({options: {dist: {type: "string"}, "base-url": {type: "string"}}});
    await verifyRelease(values.dist, values["base-url"]);
}
