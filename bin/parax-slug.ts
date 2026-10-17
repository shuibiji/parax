/**
 * @fileoverview 生成项目代号和项目状态目录
 */

import {basename, join} from "node:path";

// ParaX 默认数据根目录
export const DATA_ROOT = "~/.parax";

/**
 * 将仓库地址或目录路径转换为项目代号
 *
 * 仓库地址保留所有者和仓库名，普通路径使用最后一级目录名
 * @param input 仓库地址或目录路径
 * @returns 清理后的项目代号或 unknown
 */
export function slugify(input: string): string {
    if (!input || input.trim().length === 0) {
        return "unknown";
    }
    let s = input.trim().replace(/\.git$/, "");

    // 优先识别 HTTPS URL 避免其中的冒号命中 SCP 规则
    const url = s.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i);
    // SCP 主机名至少保留两个字符避免误判 Windows 盘符
    const scp = s.match(/^(?:[^/@]+@)?[^/:]{2,}:(.+)$/);
    if (url) {
        s = url[1]!;
    } else if (scp) {
        s = scp[1]!;
    } else {
        s = basename(s);
    }

    s = s
        .replace(/\//g, "-")
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
    // 拒绝会逃出项目目录的纯点号结果
    if (/^\.+$/.test(s)) {
        return "unknown";
    }
    return s.length > 0 ? s : "unknown";
}

/**
 * 生成项目专属状态目录
 *
 * 代号会再次清理以防命令行输入逃出项目目录
 * @param slug 项目代号
 * @returns 状态根目录下的项目路径
 */
export function projectDir(slug: string): string {
    return join(process.env.PARAX_STATE_ROOT || DATA_ROOT, "projects", slugify(slug));
}

/**
 * 将 Git 分支名转换为安全文件名片段
 * @param raw 原始分支名
 * @returns 清理后的分支名或 unknown
 */
export function sanitizeBranch(raw: string): string {
    const cleaned = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned.length ? cleaned : "unknown";
}

/**
 * 按 origin、仓库根目录、当前目录的顺序推导项目代号
 * @param cwd 推导所在的目录
 * @returns 当前项目代号
 */
export function deriveSlug(cwd: string = process.cwd()): string {
    const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    const url = remote.stdout?.toString().trim() || "";
    if (url) {
        return slugify(url);
    }
    const root = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    return slugify(root.stdout?.toString().trim() || cwd);
}

/**
 * 解析命令行参数并输出项目或分支代号
 */
function main(): void {
    const cmd = process.argv[2] ?? "";
    // branch 子命令只清理分支名
    if (cmd === "branch") {
        const name = process.argv[3] ?? "";
        process.stdout.write(sanitizeBranch(name));
        return;
    }
    // 无参数时从当前仓库推导项目代号
    process.stdout.write(cmd ? slugify(cmd) : deriveSlug());
}

if (import.meta.main) {
    main();
}
