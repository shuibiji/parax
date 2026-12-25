#!/usr/bin/env bun
/**
 * @fileoverview 输出当前项目代号或清理后的分支名
 */
import {assertAbsoluteStateRoot, deriveSlug} from "../lib/config/settings.ts";
import {sanitizeBranch} from "../lib/git-repo.ts";

/**
 * 输出当前项目代号，或用 branch 子命令清理分支名
 */
function main(): void {
    const [cmd, name] = process.argv.slice(2);
    if (cmd === "branch") {
        process.stdout.write(sanitizeBranch(name ?? ""));
        return;
    }
    if (cmd !== undefined) {
        process.stderr.write("usage: parax-slug.ts [branch <name>]\n");
        process.exitCode = 1;
        return;
    }
    try {
        assertAbsoluteStateRoot();
        process.stdout.write(deriveSlug(process.cwd(), true));
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    main();
}
