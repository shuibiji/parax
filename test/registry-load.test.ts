/**
 * @fileoverview 验证问题登记表加载器的正常路径、缓存和故障降级
 */
import {describe, expect, test} from "bun:test";
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {loadQuestionLookup} from "../lib/registry-load.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

describe("question registry normal path", () => {
    test("returns a lookup that recognizes a production entry", async () => {
        const lookup = await loadQuestionLookup();
        expect(lookup("plan-publication-approve"), "Production registry entry was not loaded")
            .toBeDefined();
    });

    test("returns undefined for an unregistered id without throwing", async () => {
        const lookup = await loadQuestionLookup();
        expect(() => lookup("no-such-question-id-xyz")).not.toThrow();
        expect(lookup("no-such-question-id-xyz")).toBeUndefined();
    });

    test("does not treat prototype-chain names as registered ids", async () => {
        const lookup = await loadQuestionLookup();
        for (const name of ["constructor", "toString", "valueOf", "__proto__"]) {
            expect(lookup(name), `Prototype property ${name} was treated as a registry entry`)
                .toBeUndefined();
        }
    });

    test("returns the same lookup reference within one process", async () => {
        const first = await loadQuestionLookup();
        const second = await loadQuestionLookup();
        expect(second).toBe(first);
    });
});

describe("broken question registry degradation", () => {
    /**
     * 在隔离目录中加载指定登记表源码
     * @param registrySource 登记表模块源码
     * @param calls 加载器调用次数
     * @returns 子进程退出码与输出
     */
    function runInTemp(registrySource: string, calls = 1): {code: number; out: string} {
        const directory = mkdtempSync(join(tmpdir(), "parax-registry-load-"));
        try {
            mkdirSync(join(directory, "lib"));
            mkdirSync(join(directory, "scripts"));
            copyFileSync(
                join(ROOT, "lib", "registry-load.ts"),
                join(directory, "lib", "registry-load.ts"),
            );
            writeFileSync(join(directory, "scripts", "question-registry.ts"), registrySource);
            const probe = join(directory, "probe.ts");
            writeFileSync(probe, `const CALLS = ${calls};
import {loadQuestionLookup} from "./lib/registry-load.ts";
const errs: string[] = [];
let lookup = await loadQuestionLookup((message) => errs.push(message));
for (let index = 1; index < CALLS; index += 1) {
    lookup = await loadQuestionLookup((message) => errs.push(message));
}
console.log(JSON.stringify({
    threw: false,
    found: lookup("plan-publication-approve") !== undefined,
    errCount: errs.length,
    errText: errs.join(" | "),
}));
`);
            const result = spawnSync("bun", [probe], {
                cwd: directory,
                encoding: "utf8",
                timeout: 30_000,
            });
            return {
                code: result.status ?? -1,
                out: (result.stdout ?? "") + (result.stderr ?? ""),
            };
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    }

    test("degrades syntax errors to an empty lookup and reports the cause", () => {
        const result = runInTemp("this is not valid typescript {{{\n");
        expect(result.code, `Registry loader crashed the subprocess: ${result.out}`).toBe(0);
        const json = JSON.parse(result.out.trim().split("\n").pop()!);
        expect(json.found, "Broken registry returned an entry").toBe(false);
        expect(json.errCount, "Registry failure did not reach onError").toBeGreaterThan(0);
        expect(json.errText, "Error does not identify the question registry")
            .toContain("question-registry");
    });

    test("reports a broken registry only once across repeated loads", () => {
        const result = runInTemp("this is not valid typescript {{{\n", 3);
        expect(result.code, `Registry loader crashed the subprocess: ${result.out}`).toBe(0);
        const json = JSON.parse(result.out.trim().split("\n").pop()!);
        expect(json.errCount, `Three calls produced ${json.errCount} errors`).toBe(1);
    });

    test("degrades a module without getQuestion instead of accepting it", () => {
        const result = runInTemp("export const somethingElse = 1;\n");
        expect(result.code, `Invalid module shape crashed the subprocess: ${result.out}`).toBe(0);
        const json = JSON.parse(result.out.trim().split("\n").pop()!);
        expect(json.found).toBe(false);
        expect(json.errText, "Missing getQuestion was not identified").toContain("getQuestion");
    });

    test("loads a valid registry inside the same isolated environment", () => {
        const result = runInTemp(`
export function getQuestion(id: string): unknown {
    return id === "plan-publication-approve" ? {id, door_type: "two-way"} : undefined;
}
`);
        expect(result.code, `Valid registry failed in the isolated environment: ${result.out}`)
            .toBe(0);
        const json = JSON.parse(result.out.trim().split("\n").pop()!);
        expect(json.found, "Valid registry entry was not found").toBe(true);
        expect(json.errCount, "Valid registry invoked the error callback").toBe(0);
    });
});
