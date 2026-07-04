/**
 * @fileoverview 算项目的"代号"和它的专属目录。代号(slug)从仓库地址或目录路径推出来,
 * 用来在 ~/.parax 下给每个项目分一个专属文件夹。
 * 用法: bun parax-slug.ts <输入> | branch <分支名> | dir <输入>  stdout=对应字符串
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
    return s.length > 0 ? s : "unknown";
}

/**
 * 把项目代号清洗成安全的文件夹名(不认识的字符换成 -、连续的点换成 --、去掉开头结尾的点和横线),
 * 清洗后为空就用 "unknown"。代号里可能留着点号(比如没有仓库地址、目录名是 .dotfiles 这种),
 * 这里统一清掉;存对话档案的一方(适配器)和读它的一方(skill 说明经 dir 子命令)必须都走这个函数,
 * 两边算出的路径才对得上。
 */
export function projectSegment(slug: string): string {
    const cleaned = slug
        .replace(/[^a-zA-Z0-9._-]/g, "-")
        .replace(/\.\./g, "--")
        .replace(/^[-.]+|[-.]+$/g, "");
    return cleaned.length ? cleaned : "unknown";
}

/**
 * 某个项目的专属目录。
 * @returns 目录路径(含 ~,真正用时由 jsonl-store.ts 展开成主目录)
 */
export function projectDir(slug: string): string {
    return `${DATA_ROOT}/projects/${projectSegment(slug)}`;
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
    // dir 子命令:算出项目的文件夹名(先推代号,再清洗)。给 skill 说明用——它读适配器写下的档案时,靠这个对齐路径。
    if (cmd === "dir") {
        process.stdout.write(projectSegment(slugify(process.argv[3] ?? "")));
        return;
    }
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
