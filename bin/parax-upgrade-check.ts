/**
 * @fileoverview 版本更新检测:对比本地 package.json 与 npm registry 最新版本。
 * 输出 UPGRADE_AVAILABLE <installed> <latest> 或空(无更新/检测失败)。
 * 用法: bun parax-upgrade-check.ts   stdout=UPGRADE_AVAILABLE 行或空
 */
import {execFileSync} from "node:child_process";
import {readFileSync, existsSync} from "node:fs";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_PATH = join(SCRIPT_DIR, "..", "package.json");

function main(): void {
    if (!existsSync(PKG_PATH)) {
        process.exit(0);
    }

    let installed: string;
    try {
        installed = JSON.parse(readFileSync(PKG_PATH, "utf8")).version;
        if (!installed) {
            process.exit(0);
        }
    } catch {
        process.exit(0);
    }

    let latest: string;
    try {
        latest = execFileSync("npm", ["view", "parax", "version"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 10000,
        }).trim();
    } catch {
        // npm view 失败(未发布/无网络/超时)→ 静默退出,不阻塞 preamble
        process.exit(0);
    }

    if (latest && installed !== latest) {
        process.stdout.write(`UPGRADE_AVAILABLE ${installed} ${latest}\n`);
    }
    process.exit(0);
}

if (import.meta.main) {
    main();
}
