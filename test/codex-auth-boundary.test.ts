/**
 * @fileoverview 验证 Codex auth.json 符号链接隔离与刷新观测
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    inspectCodexAuthBoundary,
    type CodexAuthBoundary,
} from "./helpers/autoplan-dual-voice.ts";

const roots: string[] = [];

/**
 * 创建 Codex 凭据边界夹具
 * @returns 凭据链接边界和备用凭据路径
 */
function fixture(): CodexAuthBoundary & {otherAuth: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-codex-auth-boundary-"));
    roots.push(root);
    const sourceAuth = join(root, "source-auth.json");
    const otherAuth = join(root, "other-auth.json");
    const home = join(root, "isolated", ".codex");
    const linkedAuth = join(home, "auth.json");
    mkdirSync(home, {recursive: true});
    writeFileSync(sourceAuth, '{"fixture":"source"}\n');
    writeFileSync(otherAuth, '{"fixture":"other"}\n');
    const sourceAuthMtimeMs = statSync(sourceAuth).mtimeMs;
    symlinkSync(sourceAuth, linkedAuth);
    return {linkedAuth, sourceAuth, sourceAuthMtimeMs, otherAuth};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Codex auth boundary", () => {
    test("accepts the unchanged source behind the original symlink", () => {
        expect(inspectCodexAuthBoundary(fixture())).toBe("source-mtime-unchanged");
    });

    test("reports a source mtime change without rejecting the original symlink", () => {
        const auth = fixture();
        const changed = new Date(auth.sourceAuthMtimeMs + 10_000);
        utimesSync(auth.sourceAuth, changed, changed);
        expect(inspectCodexAuthBoundary(auth)).toBe("source-mtime-changed");
    });

    test("rejects replacement of the symlink with a regular file", () => {
        const auth = fixture();
        unlinkSync(auth.linkedAuth);
        writeFileSync(auth.linkedAuth, '{"fixture":"copy"}\n');
        expect(() => inspectCodexAuthBoundary(auth)).toThrow("no longer a symlink");
    });

    test("rejects a symlink redirected away from the original login", () => {
        const auth = fixture();
        unlinkSync(auth.linkedAuth);
        symlinkSync(auth.otherAuth, auth.linkedAuth);
        expect(() => inspectCodexAuthBoundary(auth)).toThrow("no longer targets the original login");
    });

    test("every real Codex E2E reports the shared auth boundary observation", () => {
        const files = [...new Bun.Glob("skill-e2e-*.test.ts").scanSync({cwd: import.meta.dir})];
        const linked = files.filter((file) => {
            const source = readFileSync(join(import.meta.dir, file), "utf8");
            return source.includes("isolatedCodexHome(") ||
                source.includes('const isolatedAuth = join(codexHome, "auth.json")') ||
                /symlinkSync\([\s\S]{0,300}auth\.json/.test(source);
        });
        expect(linked).toEqual(expect.arrayContaining([
            "skill-e2e-autoplan-dual-voice.test.ts", "skill-e2e-codex-continuity.test.ts",
            "skill-e2e-codex-planning-host.test.ts", "skill-e2e-codex-real.test.ts",
            "skill-e2e-design-consultation.test.ts", "skill-e2e-planning-voice-phases.test.ts",
            "skill-e2e-review-dual-voice.test.ts",
        ]));
        for (const file of linked) {
            const source = readFileSync(join(import.meta.dir, file), "utf8");
            if (file === "skill-e2e-design-consultation.test.ts") {
                expect(source).toContain("const status = inspectCodexAuthBoundary(auth)");
                expect(source).toContain('"codex-auth-boundary.json"), JSON.stringify({status,');
            } else {
                expect(source, `${file} creates a real Codex auth link without inspecting it`)
                    .toContain("reportCodexAuthBoundary(");
            }
            expect(source).not.toContain("Codex wrote through the temporary auth.json symlink");
        }
    });
});
