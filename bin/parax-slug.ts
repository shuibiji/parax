#!/usr/bin/env bun
/**
 * @fileoverview 输出当前项目代号
 */
import {assertAbsoluteStateRoot, deriveSlug} from "../lib/config/settings.ts";

/**
 * 输出当前项目代号
 */
function main(): void {
    if (process.argv.length > 2) {
        process.stderr.write("usage: parax-slug.ts\n");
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
