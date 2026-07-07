/**
 * @fileoverview 算项目的"代号"和它的专属目录。代号(slug)从仓库地址或目录路径推出来,
 * 用来在 ~/.parax 下给每个项目分一个专属文件夹。
 * 用法: bun parax-slug.ts <输入> | branch <分支名>  stdout=对应字符串
 */
import {basename} from "node:path";

/** 数据总目录。这里先用 ~ 写,真正读写文件时由 jsonl-store.ts 把 ~ 展开成主目录。 */
export const DATA_ROOT = "~/.parax";

/**
 * 把仓库地址或目录路径,整理成一个项目代号。
 * 仓库地址取 owner/repo 部分;普通路径取最后一段目录名。结果只保留字母数字和 . _ - 这几种字符。
 * @param input 仓库地址或目录路径;空的、或整理后没剩合法字符(比如纯中文仓库名)都返回 "unknown"
 *              (这种情况多个项目会撞车,得手动区分)。 */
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
    // 纯点号(. / ..)当目录名会指到上级目录,产物就写出项目桶外面去了——一律打成 unknown
    if (/^\.+$/.test(s)) {
        return "unknown";
    }
    return s.length > 0 ? s : "unknown";
}

/**
 * 某个项目的专属目录。代号直接作文件夹名,不做二次清洗——
 * 全系统(散文 SLUG / 提问系 bin / 钩子 / 本函数的消费方)只有 slugify 这一套算法,
 * 写方和读方永远算出同一个路径。
 * @returns 目录路径(含 ~,真正用时由 jsonl-store.ts 展开成主目录)
 */
export function projectDir(slug: string): string {
    return `${DATA_ROOT}/projects/${slug}`;
}

/**
 * 把 git 分支名清洗成小写、用连字符连接的安全形式。feature/Auth → feature-auth;
 * 空的或没有合法字符 → "unknown"。用处:branch 子命令(比如清洗分支名后拿去定位文件)。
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
    // branch 子命令:清洗分支名(把这份清洗逻辑暴露成命令行给外面用)。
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
