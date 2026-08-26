/**
 * @fileoverview 验证所有生成器均可从构建入口到达
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {danglingGenerators} from "./helpers/skill-invariants";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

describe("generator wiring", () => {
    test("reaches every gen-*.ts module from a wired entry point", () => {
        expect(danglingGenerators(ROOT)).toEqual([]);
    });

    test("counts shared modules only when a wired generator reaches them", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-generators-wired-"));
        const directory = join(root, "scripts", "resolvers");
        mkdirSync(directory, {recursive: true});
        try {
            writeFileSync(
                join(directory, "index.ts"),
                'import {genConsumer} from "./gen-consumer.ts";\nvoid genConsumer;\n',
            );
            writeFileSync(join(directory, "gen-preamble.ts"), "export function genPreamble() {}\n");
            writeFileSync(
                join(directory, "gen-consumer.ts"),
                'import {genHelper} from "./gen-helper.ts";\nexport function genConsumer() { return genHelper(); }\n',
            );
            writeFileSync(
                join(directory, "gen-helper.ts"),
                'export function genHelper() { return "helper"; }\n',
            );
            expect(danglingGenerators(root)).toEqual([]);

            writeFileSync(join(directory, "index.ts"), "export {};\n");
            expect(danglingGenerators(root).sort()).toEqual([
                "gen-consumer.ts:genConsumer",
                "gen-helper.ts:genHelper",
            ]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
