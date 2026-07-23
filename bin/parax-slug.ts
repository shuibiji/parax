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

    // git HTTPS: https://host/owner/repo —— 先判它,免得 "https:" 里的冒号被下面的
    // scp 规则当成主机名分隔符。
    const url = s.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i);
    // git SSH(scp 写法): host:owner/repo,user@ 可有可无——git 两种都认,
    // 少了这个"可选"就会把 github.com:owner/repo 掉进 basename 只取到 repo,
    // 结果不同 owner 的同名仓库共用一个台账桶。
    // 主机名至少两个字符:不然 Windows 盘符路径 C:/Users/x/proj 会被当成 scp 地址吞掉。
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
    // 纯点号(. / ..)当目录名会指到上级目录,产物就写出项目桶外面去了——一律打成 unknown
    if (/^\.+$/.test(s)) {
        return "unknown";
    }
    return s.length > 0 ? s : "unknown";
}

/**
 * 某个项目的专属目录。代号在这里再过一遍 slugify 才拼进路径——
 * 调用方多数是 bin 的命令行参数,那是外部输入,不能假定它已经洗过。少了这一道,
 * 一个 `../../../etc` 就能让台账写到项目桶外面去。
 * slugify 是幂等的(洗过的再洗一遍还是它自己),所以对正常代号毫无影响:
 * 写方读方仍然永远算出同一个路径。
 * @returns 目录路径(含 ~,真正用时由 jsonl-store.ts 展开成主目录)
 */
export function projectDir(slug: string): string {
    return `${DATA_ROOT}/projects/${slugify(slug)}`;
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

/**
 * 无参数调用时自己推导项目代号:先问 git remote,没有 remote 就拿当前目录名兜底。
 * 散文里 `SLUG=$(parax-slug.ts)` 是最常见的写法,这条路必须能算出真代号——
 * 从前不传参会算出空串,台账就写进了一个叫空的桶里,读的人再也找不回来。
 * 导出供 parax-review-log.ts / parax-learning.ts 内部自算 slug:工具自己算、
 * 调用方不传。import 无副作用(main 走 import.meta.main 门)。
 */
export function deriveSlug(): string {
    const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const url = remote.stdout?.toString().trim() || "";
    return slugify(url || process.cwd());
}

function main(): void {
    const cmd = process.argv[2] ?? "";
    // branch 子命令:清洗分支名(把这份清洗逻辑暴露成命令行给外面用)。
    if (cmd === "branch") {
        const name = process.argv[3] ?? "";
        process.stdout.write(sanitizeBranch(name));
        return;
    }
    // 给了字符串就 slugify 它;什么都没给就自行推导,绝不返回空串。
    process.stdout.write(cmd ? slugify(cmd) : deriveSlug());
}

if (import.meta.main) {
    main();
}
