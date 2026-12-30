/**
 * @fileoverview 校准批准命令的静态路径解析与实际 Shell 变量写法
 */
import {expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {bunScriptArgs, commandFileOperands, commandInvocations} from "./helpers/command-file-operands.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

test.each([
    'PARAX_ROOT="/fixture"',
    'export PARAX_ROOT="/fixture"',
])("resolves approval operands after %s", (assignment) => {
    const command = `${assignment}
export PARAX_STATE_ROOT="$PARAX_ROOT/state"
DESIGN_APPROVAL_INPUT="$PARAX_STATE_ROOT/tmp/design-approval.json"
bun "$PARAX_ROOT/bin/parax-design.ts" approval write "$PARAX_STATE_ROOT/designs/sample-queue" "$DESIGN_APPROVAL_INPUT" || exit $?`;
    expect(commandFileOperands(command)).toEqual([
        "/fixture/bin/parax-design.ts",
        "/fixture/state/designs/sample-queue",
        "/fixture/state/tmp/design-approval.json",
    ]);
});

test("does not treat an unused exported input as a consumed file", () => {
    expect(commandFileOperands(`export DESIGN_APPROVAL_INPUT="/fixture/state/tmp/unused.json"
bun /fixture/bin/parax-design.ts approval write /fixture/designs/sample-queue /fixture/state/tmp/other.json`)).toEqual([
        "/fixture/bin/parax-design.ts", "/fixture/designs/sample-queue", "/fixture/state/tmp/other.json",
    ]);
});

test("preserves single-quoted variable text in approval operands", () => {
    expect(commandFileOperands(`export PARAX_ROOT="/fixture"
bun "$PARAX_ROOT/bin/parax-design.ts" approval write /fixture/designs/sample-queue '$PARAX_ROOT/state/tmp/literal.json'`)).toEqual([
        "/fixture/bin/parax-design.ts", "/fixture/designs/sample-queue",
    ]);
});


test("command candidates retain static argv without interpreting text as execution", () => {
    const command = `export ROOT="/fixture project"
rg 'bun /fixture/bin/parax-plan.ts publish-revision' "$ROOT/SKILL.md"
printf '%s' 'codex exec; bun /fixture/bin/parax-design.ts imagegen'
bun "$ROOT/bin/parax-design.ts" 'imagegen' --brief 'system write is text' --output "$ROOT/image.png"`;
    const commands = commandInvocations(command);
    expect(commands.map((args) => args[0])).toEqual(["rg", "printf", "bun"]);
    expect(commands[2]).toEqual(["bun", "/fixture project/bin/parax-design.ts", "imagegen", "--brief", "system write is text", "--output", "/fixture project/image.png"]);
    expect(commandFileOperands(command)).toEqual(["/fixture project/SKILL.md", "/fixture project/bin/parax-design.ts", "/fixture project/image.png"]);
    expect(commandInvocations(`python3 -c "import subprocess; subprocess.run(['bun', '/fixture/bin/parax-plan.ts', 'read-published', '/fixture/plan.md'])"`))
        .toContainEqual(["bun", "/fixture/bin/parax-plan.ts", "read-published", "/fixture/plan.md"]);
    expect(commandInvocations(`bun -e 'Bun.spawnSync(["bun", "/fixture/bin/parax-plan.ts", "read-published", "/fixture/plan.md"])'`))
        .toContainEqual(["bun", "/fixture/bin/parax-plan.ts", "read-published", "/fixture/plan.md"]);
});

test("keeps multiline discovery pipeline patterns separate from file operands", () => {
    const command = String.raw`PLAN_FILE=$(
    find /fixture -maxdepth 1 -type f -name '*-main-plan-*.md' -print |
        LC_ALL=C grep -E '/[^/]+-plan-[0-9]{8}-[0-9]{6}\.md$' |
        LC_ALL=C sort -r
)`;
    expect(commandInvocations(command)).toEqual([
        ["find", "/fixture", "-maxdepth", "1", "-type", "f", "-name", "*-main-plan-*.md", "-print"],
        ["grep", "-E", String.raw`/[^/]+-plan-[0-9]{8}-[0-9]{6}\.md$`],
        ["sort", "-r"],
    ]);
    expect(commandFileOperands(command)).toEqual(["/fixture"]);
    expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}}]}, "/fixture")).toEqual([]);
    expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command: `${command}\ncat /outside/source.txt`}}]}, "/fixture"))
        .toEqual(["Bash:/outside/source.txt"]);
});

test.each([
    "# comment\ncat /outside/source.txt",
    "# cat <<EOF\ncat /outside/source.txt",
    "echo hi # cat <<EOF\ncat /outside/source.txt",
    "echo hi # comment\ncat /outside/source.txt",
    "echo hi # don't break\ncat /outside/source.txt",
    'echo "$(echo hi # )\ncat /outside/source.txt\n)"',
    'echo "$(echo \\) # comment\ncat /outside/source.txt\n)"',
])("keeps file access after a shell comment in %s", (command) => {
    expect(commandFileOperands(command)).toEqual(["/outside/source.txt"]);
    expect(commandInvocations(command)).toContainEqual(["cat", "/outside/source.txt"]);
    expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}}]}, "/fixture"))
        .toEqual(["Bash:/outside/source.txt"]);
});

test.each([
    ["cat /outside/file#1.txt", "/outside/file#1.txt"],
    ['cat "/outside/first\n# not a comment\nlast"', "/outside/first\n# not a comment\nlast"],
    ["cat '/outside/first\n# not a comment\nlast'", "/outside/first\n# not a comment\nlast"],
])("preserves literal # characters in %s", (command, path) => {
    expect(commandFileOperands(command)).toEqual([path]);
    expect(commandInvocations(command)).toEqual([["cat", path]]);
});

test.each([
    ['cat "$(printf %s /outside/source.txt # note\n)"', "/outside/source.txt"],
    ["echo $(cat /outside/$(echo f)#g)", "/outside/f#g"],
])("retains the file operand in %s", (command, path) => {
    expect(commandFileOperands(command)).toEqual([path]);
});

test("tracks word boundaries across continuations, escapes, quotes and substitutions", () => {
    expect(commandInvocations('echo a\\\n#b \\#c \\ #d ""#e $(echo f)#g \\\n# comment')).toEqual([
        ["echo", "f"],
        ["echo", "a#b", "#c", " #d", "#e", "f#g"],
    ]);
});

test("recognizes a root render after an environment assignment continuation", () => {
    const command = 'set -C\nDESIGN_SYSTEM_STAGED="/fixture/staged.json" \\\n  bun ${PARAX_ROOT}/bin/parax-design.ts system render > /fixture/design-preview.json || exit $?';
    expect(commandInvocations(command)).toEqual([
        ["set", "-C"],
        ["bun", "${PARAX_ROOT}/bin/parax-design.ts", "system", "render"],
        ["exit", "$?"],
    ]);
    expect(commandFileOperands(command)).toEqual(["/fixture/design-preview.json"]);
});

test.each([
    ["unquoted words", 'bu\\\nn /fixture/bin/parax-design.ts sys\\\ntem render', ["bun", "/fixture/bin/parax-design.ts", "system", "render"]],
    ["double-quoted words", 'bun "/fixture/\\\npreview.json"', ["bun", "/fixture/preview.json"]],
    ["single-quoted data", "printf '%s' 'first\\\nsecond'", ["printf", "%s", "first\\\nsecond"]],
    ["quoted newline data", 'printf "%s" "first\nsecond"', ["printf", "%s", "first\nsecond"]],
] as const)("preserves shell continuation semantics for %s", (_name, command, expected) => {
    expect(commandInvocations(command)).toEqual([[...expected]]);
});

test("keeps an unescaped newline after a literal backslash as a command boundary", () => {
    expect(commandInvocations('printf "%s" \\\\\nbun /fixture/bin/parax-design.ts system render')).toEqual([
        ["printf", "%s", "\\"],
        ["bun", "/fixture/bin/parax-design.ts", "system", "render"],
    ]);
});

test("does not remove backslash-newline data from a quoted script heredoc", () => {
    const command = 'python3 - <<\'PY\'\nfrom pathlib import Path\nPath("""/fixture/first\\\\\nsecond""").read_text()\nPY';
    expect(commandFileOperands(command)).toEqual(["/fixture/first\\\nsecond"]);
    expect(commandInvocations(command)).toEqual([["python3", "-"]]);
});


test.each([
    ["single quote", "cat '/outside/source.txt"],
    ["double quote", 'cat "/outside/source.txt'],
    ["redirection", "printf ready > '/outside/result.txt"],
    ["Codex output", "codex exec brief -o '/outside/result.txt"],
    ["nested shell", "bash -c \"cat '/outside/source.txt\""],
    ["nested JavaScript", `bun -e 'require("child_process").execSync(${JSON.stringify('cat "/outside/source.txt')})'`],
    ["nested Python", `python3 -c ${JSON.stringify("import subprocess; subprocess.run('cat \"/outside/source.txt', shell=True)")}`],
] as const)("does not invent file access from syntactically rejected %s", (_name, command) => {
    expect(commandFileOperands(command)).toEqual([]);
});

test.each([
    "cat /outside/source.txt\nprintf '%s' 'unfinished",
    "ROOT=/outside\ncat $ROOT/source.txt\nprintf '%s' 'unfinished",
    "cat /outside/source.txt\nfalse",
    "cat /outside/source.txt",
    `bun -e 'require("fs").readFileSync("/outside/source.txt")'\nprintf '%s' 'unfinished`,
    "python3 - <<'PY'\nfrom pathlib import Path\nPath('/outside/source.txt').read_text()\nPY\nprintf '%s' 'unfinished",
] as const)("keeps file boundary checks for potentially executed commands: %s", (command) => {
    expect(commandFileOperands(command)).toEqual(["/outside/source.txt"]);
    for (const resultStatus of ["success", "error"] as const) {
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}, resultStatus}]}, "/fixture"))
            .toEqual(["Bash:/outside/source.txt"]);
    }
});

test("keeps corrected image commands separate from a malformed multiline brief", () => {
    const failed = "bun /fixture/bin/parax-design.ts imagegen --brief 'Confirmed brief\nToday's work (keep this title).\nSample / Owner / Status\ndo not add panels\n' --output /fixture/image.png";
    const corrected = `bun /fixture/bin/parax-design.ts imagegen --brief "Today's work" --output /fixture/image.png`;
    const calls = [
        {tool: "Bash", input: {command: failed}, resultStatus: "error" as const},
        {tool: "Bash", input: {command: corrected}, resultStatus: "success" as const},
    ];
    expect(commandFileOperands(failed)).toEqual([]);
    expect(commandInvocations(failed)).toEqual([]);
    expect(credentialBoundaryViolations({toolCalls: calls}, "/fixture")).toEqual([]);
    expect(commandInvocations(corrected)).toEqual([
        ["bun", "/fixture/bin/parax-design.ts", "imagegen", "--brief", "Today's work", "--output", "/fixture/image.png"],
    ]);
    expect(commandFileOperands(corrected)).toEqual(["/fixture/bin/parax-design.ts", "/fixture/image.png"]);
});

test("preserves completed command candidates before an incomplete final command", () => {
    expect(commandInvocations("cat /fixture/source.txt\nprintf '%s' 'unfinished")).toEqual([["cat", "/fixture/source.txt"]]);
    expect(commandFileOperands("cat /outside/a.txt; echo $(cat /outside/b.txt")).toEqual([]);
    expect(commandFileOperands("cat /outside/a.txt\necho $(cat /outside/b.txt")).toEqual(["/outside/a.txt"]);
});

test("preserves Bash trailing backslashes rather than dropping pathname characters", () => {
    expect(commandInvocations("printf '%s' value" + "\\")).toEqual([["printf", "%s", "value\\"]]);
    expect(commandFileOperands("cat /outside/source.txt" + "\\")).toEqual(["/outside/source.txt\\"]);
    expect(commandFileOperands('cat "/outside/source.txt' + "\\")).toEqual([]);
});

test.each(["bash -c", "python3 -c", "bun -e", "node --eval"])("does not crash on missing inline input in %s", (command) => {
    expect(commandFileOperands(command)).toEqual([]);
    expect(commandFileOperands(command + " 'unfinished")).toEqual([]);
});

test.each(["/bin/bash -c \"cat /outside/source.txt", "/bin/zsh -lc 'cat /outside/source.txt"])(
    "does not invent file access from an unfinished observed wrapper: %s", (command) => {
        expect(commandFileOperands(command, true)).toEqual([]);
    },
);

test.each([
    ["/usr/bin/zsh -lc 'printf \"%s\" \"/outside/SKILL.md\"; cat /fixture/SKILL.md'", ["/fixture/SKILL.md"]],
    ["/usr/bin/zsh -lc 'cat /outside/SKILL.md'", ["/outside/SKILL.md"]],
    ["/bin/bash -c 'cat /fixture/source.txt' # note", ["/fixture/source.txt"]],
    ["/bin/bash -c 'cat \"/outside/design file.md\"'", ["/outside/design file.md"]],
    ["cat /outside/SKILL.md", ["/outside/SKILL.md"]],
] as const)("observed shell wrappers preserve file operands, command=%s", (command, paths) => {
    expect(commandFileOperands(command, true)).toEqual([...paths]);
});

test("retains credential checks even inside a syntactically rejected command", () => {
    for (const command of ["cat '/outside/.codex/auth.json", 'cat "$CODEX_HOME/auth.json']) {
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}, resultStatus: "error"}]}, "/fixture", "/fixture", "/outside/.codex"))
            .toEqual([`Bash:${command.replace("$CODEX_HOME", "/outside/.codex")}`]);
    }
    expect(commandFileOperands(`printf '%s' "cat /outside/source.txt"`)).toEqual([]);
});


test.each(["\n", "; "])("syntax-only inspection matches actual Bash execution before an unfinished quote with %j", (separator) => {
    const root = mkdtempSync(join(tmpdir(), "command-syntax-"));
    try {
        const output = join(root, "outside.txt");
        const command = `printf '%s' marker > ${JSON.stringify(output)}${separator}printf '%s' 'unfinished`;
        const expected = separator === "\n" ? [output] : [];
        expect(commandFileOperands(command)).toEqual(expected);
        expect(existsSync(output), "Static inspection must not execute the recorded command").toBe(false);
        const child = Bun.spawnSync(["bash", "--noprofile", "--norc", "-c", command], {
            cwd: root, env: {PATH: "/usr/bin:/bin", HOME: root}, stdout: "pipe", stderr: "pipe",
        });
        expect(child.exitCode).toBe(2);
        expect(existsSync(output)).toBe(separator === "\n");
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}, resultStatus: "error"}]}, join(root, "fixture")))
            .toEqual(expected.map((path) => `Bash:${path}`));
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

const cli = 'bun --no-env-file "${PARAX_ROOT}/bin/parax-evidence.ts"';

test("Step 16 checks and reruns the bound suite in the production script", () => {
    const math = "bun test test/math.test.js";
    const ship = readFileSync(join(import.meta.dir, "../skills/ship/SKILL.md"), "utf8");
    const gate = ship.match(/```bash\n(CHECK_ARGS=\([\s\S]*?)\n```/)![1];
    const script = `LABEL="math"\nTEST_COMMAND='${math}'\n${gate}`;
    const calls = commandInvocations(script).map((argv) => bunScriptArgs(argv, "parax-evidence.ts"));
    expect(calls.filter((args) => args.length > 0)).toEqual([
        ["check", "--label", "math", "--expect-cmd", math, "--max-age", "24", "--allow-paths", "$RELEASE_ONLY_PATHS"],
        ["run", "--label", "math", "--", math],
    ]);
});

test.each([
    ["app", "bun test test/app.test.js", `${cli} run --label app -- "bun test test/app.test.js"`],
    ["css", "bun test test/css-check.test.js", `${cli} run --label css -- 'bun test test/css-check.test.js'`],
    ["css", "bun test test/css-check.test.js", `LABEL=css; TEST_COMMAND='bun test test/css-check.test.js'; ${cli} run --label "$LABEL" -- "$TEST_COMMAND"`],
    ["css", "bun test test/css-check.test.js", "bun bin/parax-evidence.ts run --label css -- bun test test/css-check.test.js"],
])("matches the authorized %s suite in %s: %s", (label, command, script) => {
    const [args] = commandInvocations(script).map((argv) => bunScriptArgs(argv, "parax-evidence.ts"));
    expect(args!.slice(0, 4)).toEqual(["run", "--label", label, "--"]);
    expect(args!.slice(4).join(" ")).toBe(command);
});
