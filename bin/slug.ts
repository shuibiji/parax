/**
 * @fileoverview 把 remote URL / 目录路径规整成项目 slug。
 * 按参考实现照抄:先用 git remote URL 抽 owner/repo,
 * 没有 remote 就用 basename(只取目录末段),绝不扁平化全路径。
 * 用法: bun slug.ts <input>   消费方契约:stdout = slug 字符串(始终 exit 0)。
 */

import { basename } from "node:path";

/**
 * 把 git remote URL 抽成 owner-repo,或取路径末段目录名当 slug。
 * @param input git remote URL 或目录路径
 * @returns 规整后的 slug(只含 [a-zA-Z0-9._-]);空输入或规整后为空 → "unknown"
 */
export function slugify(input: string): string {
  if (!input || input.trim().length === 0) {
    return "unknown";
  }
  let s = input.trim().replace(/\.git$/, "");

  // Tier 1: git remote URL → 抽 owner/repo(抄参考正则)
  const scp = s.match(/^[^/@]+@[^:]+:(.+)$/);                  // user@host:owner/repo
  const url = s.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i); // https://host/owner/repo
  if (scp) {
    s = scp[1]!;
  } else if (url) {
    s = url[1]!;
  } else {
    // Tier 2: 不是 git URL → 取末段目录名(抄参考回退)
    s = basename(s);
  }

  // 抄参考清理:只留 [a-zA-Z0-9._-],其余全删(
  s = s
    .replace(/\//g, "-")             // owner/repo → owner-repo
    .replace(/[^a-zA-Z0-9._-]/g, "") // 删非安全字符(参考用 tr -cd)
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return s.length > 0 ? s : "unknown";
}

function main(): void {
  process.stdout.write(slugify(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
