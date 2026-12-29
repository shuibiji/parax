/**
 * @fileoverview 准备隔离的发布归档与本地下载站点
 */
import {cpSync, existsSync, mkdirSync, readFileSync, rmSync} from "node:fs";
import {packRelease} from "../../scripts/pack-release.ts";
import manifest from "../../package.json";
import {tmpdir} from "node:os";
import {join} from "node:path";

// 初始化失败时使用的不可用目录
export const UNINITIALIZED_DIR = join(tmpdir(), "parax-fixture-dir-not-initialized");

// 真实打包和安装夹具的超时上限
export const PACK_INSTALL_TIMEOUT_MS = 120_000;

/**
 * 用已安装的依赖填充离线缓存并打出真实归档
 * @param dist 附件输出目录
 * @param env 隔离环境
 */
export function packFixture(dist: string, env: NodeJS.ProcessEnv): string {
    const repo = join(import.meta.dir, "../..");
    const queue = Object.keys(manifest.dependencies);
    for (const name of queue) {
        const src = join(repo, "node_modules", name);
        const pkg = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));
        const cached = join(env.BUN_INSTALL_CACHE_DIR!, `${name}@${pkg.version}@@@1`);
        if (!existsSync(cached)) {
            cpSync(src, cached, {recursive: true, dereference: true});
            queue.push(...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {}).filter(dep => existsSync(join(repo, "node_modules", dep))));
        }
    }
    packRelease(dist, repo, {...process.env, ...env});
    return join(dist, `parax-${manifest.version}.tar.gz`);
}

/**
 * 在独立进程提供本地附件，让同步 CLI 测试也能读取响应
 * @param root 测试附件目录
 */
export function releaseServer(root: string) {
    mkdirSync(root, {recursive: true});
    const ready = join(root, "server-url");
    rmSync(ready, {force: true});
    const child = Bun.spawn([process.execPath, "-e", `
        import {appendFileSync, renameSync, writeFileSync} from "node:fs";
        import {join, basename} from "node:path";
        const server = Bun.serve({hostname: "127.0.0.1", port: 0, async fetch(request) {
            const path = new URL(request.url).pathname;
            appendFileSync(join(process.cwd(), "requests"), path + "\\n");
            const file = Bun.file(join(process.cwd(), basename(path)));
            return await file.exists() ? new Response(file) : new Response(null, {status: 404});
        }});
        writeFileSync("server-url.tmp", server.url.origin);
        renameSync("server-url.tmp", "server-url");
    `], {cwd: root, stderr: "inherit"});
    const deadline = Date.now() + 5000;
    while (!existsSync(ready) && Date.now() < deadline) {
        Bun.sleepSync(5);
    }
    if (!existsSync(ready)) {
        child.kill();
        throw new Error("Local release server did not start within 5 seconds");
    }
    return {
        baseUrl: readFileSync(ready, "utf8"),
        /**
         * 停止本地服务并等待子进程退出
         */
        stop() {
            child.kill();
            return child.exited;
        },
    };
}
