/**
 * @fileoverview 输出当前项目代号或清理后的分支名
 */
import {assertAbsoluteStateRoot, deriveSlug, sanitizeBranch} from "../lib/config/settings.ts";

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
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
        return;
    }
    process.stdout.write(deriveSlug(process.cwd(), true));
}

if (import.meta.main) {
    main();
}
