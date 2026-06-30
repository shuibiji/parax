/**
 * @fileoverview 项目身份:从 git remote / 目录路径算出 slug,以及数据根和项目文件夹路径。
 * 用法: bun parax-slug.ts <input>  stdout=slug
 */
import {basename} from "node:path";

/** 规范数据根。波浪号形式;I/O 边界由 jsonl-store.ts 展开为 $HOME。 */
export const DATA_ROOT = "~/.parax";

/**
 * 把 git remote URL 或目录路径规整成项目 slug。
 * git URL → 抽 owner/repo;路径 → 取末段目录名。输出只含 [a-zA-Z0-9._-]。
 * @param input git remote URL 或目录路径;空→"unknown"
 * 空/全非安全(含纯中文仓库名)→ "unknown"(多仓库碰撞时需手动区分)。 */
export function slugify(input: string): string {
    if (!input || input.trim().length === 0) {
        return "unknown";
    }
    let s = input.trim().replace(/\.git$/, "");

    // git SSH: user@host:owner/repo
    const scp = s.match(/^[^/@]+@[^:]+:(.+)$/);
    // git HTTPS: https://host/owner/repo
    const url = s.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i);
    if (scp) {
        s = scp[1]!;
    } else if (url) {
        s = url[1]!;
    } else {
        s = basename(s);
    }

    s = s
        .replace(/\//g, "-")
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
    return s.length > 0 ? s : "unknown";
}

/**
 * 某项目的规范目录路径。slug 先进消毒:非安全字符→-、连续点→--、剥首尾点/横线。
 * @returns 规范路径(含 ~,使用时由 jsonl-store.ts 展开)
 */
export function projectDir(slug: string): string {
    const cleaned = slug
        .replace(/[^a-zA-Z0-9._-]/g, "-")
        .replace(/\.\./g, "--")
        .replace(/^[-.]+|[-.]+$/g, "");
    const safe = cleaned.length ? cleaned : "unknown";
    return `${DATA_ROOT}/projects/${safe}`;
}

/**
 * git 分支名 → 小写 kebab。feature/Auth → feature-auth,空/全非安全 → "unknown"。
 * 消费方:CLI `branch` 子命令(如 implement 的 locate 消毒分支名)。
 */
export function sanitizeBranch(raw: string): string {
    const cleaned = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned.length ? cleaned : "unknown";
}

function main(): void {
    const cmd = process.argv[2] ?? "";
    // 子命令:消毒分支名(等效 bash 的 tr -cd 硬消毒,这里暴露为 CLI)
    if (cmd === "branch") {
        const name = process.argv[3] ?? "";
        process.stdout.write(sanitizeBranch(name));
        return;
    }
    // 默认:slugify
    process.stdout.write(slugify(cmd));
}

if (import.meta.main) {
    main();
}
