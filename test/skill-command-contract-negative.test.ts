/**
 * @fileoverview 验证 Skill 命令合同检查器能拒绝无效调用
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    checkCommandContracts,
    discoverSkillDocs,
    extractInvocations,
} from "./helpers/skill-command-checks.ts";

let root = "";
const REPO = join(import.meta.dir, "..");

/**
 * 创建命令合同样例文档
 * @param name 文档文件名
 * @param body 文档正文
 * @returns 样例文档的绝对路径
 */
function doc(name: string, body: string): string[] {
    const path = join(root, "skills", "sample", name);
    writeFileSync(path, body);
    return [path];
}

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "parax-cmd-neg-"));
    mkdirSync(join(root, "skills", "sample"), {recursive: true});
    // 检查器通过测试根目录下的 bin 判断命令是否存在
    symlinkSync(join(REPO, "bin"), join(root, "bin"));
});

afterAll(() => {
    rmSync(root, {recursive: true, force: true});
});

describe("command contract rejection", () => {
    test("accepts a fully valid control document", () => {
        const files = doc("ok.md", [
            "```bash",
            "bun ${PARAX_ROOT}/bin/parax-config.ts get codex_reviews",
            "bun ${PARAX_ROOT}/bin/parax-config.ts set codex_reviews disabled",
            "bun ${PARAX_ROOT}/bin/parax-config.ts is-set codex_reviews",
            "bun ${PARAX_ROOT}/bin/parax-codex.ts run review high",
            "bun ${PARAX_ROOT}/bin/parax-review-log.ts read",
            "```",
        ].join("\n"));
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("rejects an unsupported subcommand", () => {
        const files = doc(
            "badsub.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-config.ts rotate codex_reviews\n```",
        );
        const failures = checkCommandContracts(root, files);
        expect(failures.some((failure) =>
            failure.includes("unknown subcommand") && failure.includes("rotate")
        )).toBe(true);
    });

    test("rejects an unknown config key through the production predicate", () => {
        const files = doc(
            "badkey.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-config.ts get nonexistent_key\n```",
        );
        const failures = checkCommandContracts(root, files);
        expect(failures.some((failure) =>
            failure.includes('unknown key "nonexistent_key"')
        )).toBe(true);
    });

    test("rejects an invalid config value through production validation", () => {
        const files = doc(
            "badval.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-config.ts set codex_reviews sometimes\n```",
        );
        const failures = checkCommandContracts(root, files);
        expect(failures.some((failure) =>
            failure.includes("illegal value") && failure.includes("sometimes")
        )).toBe(true);
    });

    test("rejects a Codex reasoning level outside the production set", () => {
        const files = doc(
            "badeffort.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-codex.ts run review turbo\n```",
        );
        const failures = checkCommandContracts(root, files);
        expect(failures.some((failure) =>
            failure.includes("invalid reasoning effort") && failure.includes("turbo")
        )).toBe(true);
    });

    test("rejects a missing command", () => {
        const files = doc(
            "ghost.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-nosuchthing.ts run\n```",
        );
        const failures = checkCommandContracts(root, files);
        expect(failures.some((failure) => failure.includes("calls missing bin/parax-nosuchthing.ts")))
            .toBe(true);
    });

    test("rejects a bare Bash invocation that requires a subcommand", () => {
        const files = doc(
            "bare.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-config.ts\n```",
        );
        const failures = checkCommandContracts(root, files);
        expect(failures.some((failure) => failure.includes("unknown subcommand"))).toBe(true);
    });
});

describe("intentional command contract exclusions", () => {
    test("ignores a command name mentioned only in prose", () => {
        const files = doc(
            "prose.md",
            "Every Codex call goes through `bun ${PARAX_ROOT}/bin/parax-codex.ts` — never invoke it directly.",
        );
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("accepts the supported bare question-preference invocation", () => {
        const files = doc(
            "qpbare.md",
            "```bash\nbun ${PARAX_ROOT}/bin/parax-question-preference.ts\n```",
        );
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("does not validate runtime placeholders statically", () => {
        const files = doc("ph.md", [
            "```bash",
            "bun ${PARAX_ROOT}/bin/parax-config.ts get ${SOME_KEY}",
            "bun ${PARAX_ROOT}/bin/parax-codex.ts resume <session_id>",
            "```",
        ].join("\n"));
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("accepts learning runtime values in documented parameter positions", () => {
        const files = doc("learning-placeholders.md", [
            "```bash",
            'bun "${PARAX_ROOT}/bin/parax-learning.ts" search --type "<type>" --limit "<limit>" --query "$QUERY"',
            'bun "${PARAX_ROOT}/bin/parax-learning.ts" search --query "--timeout" --limit 20',
            "```",
        ].join("\n"));
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("rejects invalid literal learning values beside placeholders", () => {
        for (const args of [
            'search --type "<type>" --limit 0',
            'search --type unknown --limit "<limit>"',
        ]) {
            const files = doc("learning-invalid.md",
                `\`\`\`bash\nbun "\${PARAX_ROOT}/bin/parax-learning.ts" ${args}\n\`\`\``);
            expect(checkCommandContracts(root, files)).toHaveLength(1);
        }
    });

    test("does not parse prose after inline code as arguments", () => {
        const files = doc(
            "inline.md",
            "**Master switch first.** `bun ${PARAX_ROOT}/bin/parax-config.ts get codex_reviews`. If `disabled` → skip.",
        );
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("does not parse redirects or logical-or operands as arguments", () => {
        const files = doc(
            "redir.md",
            '```bash\nX=$(bun ${PARAX_ROOT}/bin/parax-config.ts get routing_declined 2>/dev/null || echo "false")\n```',
        );
        expect(checkCommandContracts(root, files)).toEqual([]);
    });
});

describe("command invocation extraction", () => {
    test("extracts two invocations from one line", () => {
        const files = doc(
            "two.md",
            "```bash\nbun bin/parax-config.ts get codex_reviews; bun bin/parax-config.ts list\n```",
        );
        expect(extractInvocations(root, files).length).toBe(2);
    });

    test("extracts an invocation from command substitution", () => {
        const files = doc(
            "substitution.md",
            "```bash\nVALUE=$(bun bin/parax-config.ts get codex_reviews)\n```",
        );
        expect(extractInvocations(root, files).map((invocation) => invocation.args))
            .toEqual([["get", "codex_reviews"]]);
    });

    test("keeps quoted arguments across a Bash line continuation", () => {
        const files = doc("quotes.md", [
            "```bash",
            "bun bin/parax-learning.ts search --query 'two words'",
            "bun bin/parax-learning.ts search --query \\",
            "  'next line'",
            "```",
        ].join("\n"));
        expect(extractInvocations(root, files).map((invocation) => invocation.args)).toEqual([
            ["search", "--query", "two words"],
            ["search", "--query", "next line"],
        ]);
    });

    test("extracts fenced and inline invocations with the correct Bash marker", () => {
        const files = doc("fence.md", [
            "prose `bun bin/parax-config.ts list` here",
            "```bash",
            "bun bin/parax-config.ts list",
            "```",
        ].join("\n"));
        const invocations = extractInvocations(root, files);
        expect(invocations.map((invocation) => invocation.inBash)).toEqual([false, true]);
    });

    test("does not mark invocations in non-Bash fences as Bash", () => {
        const files = doc("json.md", [
            "```json",
            "bun bin/parax-config.ts list",
            "```",
        ].join("\n"));
        expect(extractInvocations(root, files).map((invocation) => invocation.inBash))
            .toEqual([false]);
    });

    test("discovers only SKILL.md and sections Markdown files", () => {
        const directory = join(root, "skills", "sample");
        writeFileSync(join(directory, "SKILL.md"), "x");
        writeFileSync(join(directory, "SKILL.md.tmpl"), "x");
        mkdirSync(join(directory, "sections"), {recursive: true});
        writeFileSync(join(directory, "sections", "a.md"), "x");
        writeFileSync(join(directory, "sections", "a.md.tmpl"), "x");
        const found = discoverSkillDocs(root)
            .map((path) => path.replace(`${root}/`, ""));
        expect(found).toEqual(["skills/sample/SKILL.md", "skills/sample/sections/a.md"]);
    });
});
