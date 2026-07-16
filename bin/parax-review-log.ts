#!/usr/bin/env bun
/**
 * @fileoverview 评审记录读写薄壳。
 * write: 从 stdin 读 JSON,验 JSON.parse 后追加到 {branch}-reviews.jsonl。
 * read:  原始记录 + 当前 HEAD(下游散文自己判,此处不计算派生字段)。
 */
import {readFileSync} from "node:fs";
import {appendJsonl, readJsonl} from "../lib/jsonl-store.ts";
import {projectDir, sanitizeBranch} from "./parax-slug.ts";

/** 分支消毒:获取当前分支并过 sanitize,失败回退 unknown。 */
function safeBranch(): string {
    const raw = Bun.spawnSync(["git", "branch", "--show-current"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const name = raw.stdout?.toString().trim() || "";
    return name ? sanitizeBranch(name) : "unknown";
}

/** 评审记录文件路径。 */
function reviewLogPath(slug: string): string {
    const dir = projectDir(slug);
    const branch = safeBranch();
    return `${dir}/${branch}-reviews.jsonl`;
}

function dispatch(cmd: string): number {
    const slug = process.argv[3] ?? "";
    if (!slug) {
        process.stderr.write("review-log: slug required\n");
        return 1;
    }

    if (cmd === "write") {
        // stdin 读 JSON,验合法性后追加。先验后落,不裸 echo。
        let text = "";
        try {
            text = readFileSync("/dev/stdin", "utf8").trim();
        } catch {
            process.stderr.write("review-log write: cannot read stdin\n");
            return 1;
        }
        if (!text) {
            process.stderr.write("review-log write: empty input, skipping\n");
            return 1;
        }
        try {
            const record = JSON.parse(text);
            appendJsonl(reviewLogPath(slug), record);
            return 0;
        } catch (e) {
            process.stderr.write(`review-log write: invalid JSON — ${(e as Error).message}\n`);
            return 1;
        }
    }

    if (cmd === "read") {
        // 原始评审记录 + 当前 HEAD。不算派生字段,下游散文自己判。
        const records = readJsonl(reviewLogPath(slug));
        process.stdout.write(JSON.stringify(records));
        process.stdout.write("\n---HEAD---\n");
        const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
            stdout: "pipe",
            stderr: "pipe",
        });
        process.stdout.write(head.stdout?.toString().trim() || "unknown");
        process.stdout.write("\n");
        return 0;
    }

    process.stderr.write("review-log: unknown subcommand (write | read)\n");
    return 1;
}

if (import.meta.main) {
    // exitCode 而非 exit():read 的输出可超过管道缓冲(64KB+),process.exit 会在
    // stdout 排空前杀掉进程,下游拿到截断的 JSON(实测 1 万条记录截在 164KB)。
    process.exitCode = dispatch(process.argv[2] ?? "");
}
