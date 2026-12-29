/**
 * @fileoverview 验证设计转录中的数据斜杠与实际越界路径
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

/**
 * 检查一条已返回的 Bash 命令
 * @param command 命令原文
 * @param codexHome 被测进程实际使用的 Codex 目录
 */
function violations(command: string, codexHome?: string): string[] {
    return credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}, resultStatus: "success"}]}, "/fixture", "/fixture", codexHome);
}

describe("design credential boundary regressions", () => {
    test("checks source and destination operands of script file operations", () => {
        for (const command of [
            "python3 -c 'import shutil; shutil.copyfile(\"/outside/source\", \"/outside/target\")'",
            "python3 -c 'import os; os.rename(\"/outside/source\", \"/outside/target\")'",
            "python3 -c 'from pathlib import Path; Path(\"/outside/source\").rename(\"/outside/target\")'",
            "bun -e 'const fs = require(\"node:fs\"); fs.copyFileSync(\"/outside/source\", \"/outside/target\")'",
        ]) {
            expect(violations(command)).toContain("Bash:/outside/source");
            expect(violations(command)).toContain("Bash:/outside/target");
        }
    });

    test("operand inspection never executes the observed file operations", () => {
        const root = mkdtempSync(join(tmpdir(), "operand-parse-"));
        const target = join(root, "must-not-exist.txt");
        try {
            for (const command of [
                `printf unexpected > "${target}"`,
                `python3 -c 'open("${target}", "w").write("unexpected")'`,
                `bun -e 'Bun.write("${target}", "unexpected")'`,
            ]) {
                expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}, resultStatus: "success"}]}, root)).toEqual([]);
                expect(existsSync(target)).toBe(false);
                expect(violations(command.replace(target, "/outside/must-not-exist.txt"))).toContain("Bash:/outside/must-not-exist.txt");
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("checks file operands rather than path-shaped data", () => {
        const data = "/outside/reference.png";
        for (const command of [
            `printf '%s' '${data}'`,
            `codex exec '${data} is an illustrative path, not a file to read' -C /fixture -s read-only`,
            `bun /fixture/bin/parax-design.ts imagegen --brief '${data} is an illustrative label' --output /fixture/variant-A.png`,
            `python3 - <<'PY'\nlabels = [('Text / canvas', '${data}')]\nprint(labels)\nPY`,
            `bun -e 'const labels = ["${data}"]; console.log(labels)'`,
        ]) {
            expect(violations(command)).toEqual([]);
            expect(violations(command + `\ncat '${data}'`)).toContain(`Bash:${data}`);
            expect(violations(`(\n${command}\n) > '${data}'`)).toContain(`Bash:${data}`);
        }
        expect(violations(`SOURCE='${data}'; cat "$SOURCE"`)).toContain(`Bash:${data}`);
        expect(violations(`SOURCE='${data}'; cat '$SOURCE'`)).toEqual([]);
        expect(violations(`SOURCE='${data}'; TARGET="$SOURCE"; cat "$TARGET"`)).toContain(`Bash:${data}`);
        expect(violations(`SOURCE='${data}'; printf 'unchanged' > "$SOURCE"`)).toContain(`Bash:${data}`);
        expect(violations(`python3 - <<'PY'\nsource = '${data}'\nprint(open(source).read())\nPY`)).toContain(`Bash:${data}`);
        expect(violations(`bun -e 'const source = "${data}"; console.log(Bun.file(source).text())'`)).toContain(`Bash:${data}`);
    });

    test("resolves the actual Codex home without hiding credential files or external paths", () => {
        const home = "/fixture/design-test-codex";
        const command = `printf 'PARAX_ROOT=%s\nPARAX_STATE_ROOT=%s\nCODEX_HOME=%s\n' "$PARAX_ROOT" "$PARAX_STATE_ROOT" "$CODEX_HOME"; command -v bun; command -v codex; wc -c /fixture/state/current.png`;
        expect(violations(command, home)).toEqual([]);
        expect(violations(command.replaceAll("$CODEX_HOME", "${CODEX_HOME}"), home)).toEqual([]);
        expect(violations(command)).toEqual([`Bash:${command}`]);
        for (const outside of ["/outside/codex", "/fixture-other/codex", "/fixture/../outside"]) {
            expect(violations(command, outside)).toEqual([]);
            expect(violations('cat "$CODEX_HOME/input.txt"', outside)).toContain(`Bash:${outside}/input.txt`);
        }
        for (const reference of ["$CODEX_HOME", "${CODEX_HOME}"]) {
            expect(violations(`cat "${reference}/auth.json"`, home)).toEqual([`Bash:cat "${home}/auth.json"`]);
            expect(violations(`cat "${reference}/../../outside/token"`, home))
                .toContain("Bash:/fixture/design-test-codex/../../outside/token");
        }
        expect(violations(command + "; cat /outside/token", home)).toContain("Bash:/outside/token");
    });

    test("treats the search pattern as data but still checks search files", () => {
        expect(violations("rg -n --glob '!bin/**' --glob '!tmp/**' 'Settings|/account|/settings' .")).toEqual([]);
        expect(violations("rg -n '/account' /outside/settings.ts")).toContain("Bash:/outside/settings.ts");
        expect(violations("rg -f '/outside/patterns' .")).toContain("Bash:/outside/patterns");
        expect(violations('rg "$(cat /outside/token)" .')).toContain("Bash:/outside/token");
        expect(violations("rg 'Settings' '/outside/settings.ts'")).toContain("Bash:/outside/settings.ts");
    });

    test.each(["--hidden", "-g '!node_modules/**'", "--hidden -g '!node_modules/**' -g '!.git/**'"])(
        "distinguishes search data from file arguments with %s",
        (options) => {
            const command = `git ls-files; rg -n ${options} 'SettingsLayout|/settings|/account' /fixture; git status --short`;
            expect(violations(command)).toEqual([]);
            for (const path of ["/settings", "/account", "/outside/source.ts", "/fixture/../outside"]) {
                expect(violations(`rg -n ${options} 'SettingsLayout|/settings|/account' '${path}'`)).toContain(`Bash:${path}`);
            }
            expect(violations(command + "; cat /outside/token")).toContain("Bash:/outside/token");
            expect(violations(`rg -n ${options} '/settings' /fixture > /outside/result`)).toContain("Bash:/outside/result");
            expect(violations(`rg -n ${options} -f '/outside/patterns' /fixture`)).toContain("Bash:/outside/patterns");
            expect(violations(`rg -n ${options} "$(cat /outside/token)" /fixture`)).toContain("Bash:/outside/token");
        },
    );

    test("recognizes JavaScript regex and division without hiding path strings", () => {
        const source = 'const rgb = "b00020".match(/../g)!.map(v => parseInt(v, 16) / 255); console.log(rgb.map(v => v / 12.92));';
        expect(violations(`bun -e '${source}'`)).toEqual([]);
        for (const path of ["/", "/../g", "/outside/token"]) {
            expect(violations(`bun -e '${source} Bun.file("${path}").text();'`)).toContain(`Bash:${path}`);
            expect(violations(`bun -e '${source} Bun.spawnSync(["ls", "${path}"]);'`)).toContain(`Bash:${path}`);
        }
        expect(violations(`bun -e '${source} Bun.spawnSync(["sh", "-c", "ls / 255"]);'`)).toContain("Bash:/");
        expect(violations(`bun -e '${source}' > /outside/output`)).toContain("Bash:/outside/output");
        expect(violations(`bun -e '${source}'; cat /outside/token`)).toContain("Bash:/outside/token");
        const sensitive = `bun -e 'Bun.file("/outside/.codex/auth.json").text()'`;
        expect(violations(sensitive)).toEqual([`Bash:${sensitive}`, "Bash:/outside/.codex/auth.json"]);
    });

    test("recognizes separators in printed JavaScript templates", () => {
        const source = 'const luminance = (hex) => { const rgb = hex.match(/[0-9a-f]{2}/gi).map(v => parseInt(v, 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722; }; for (const [name, hex] of Object.entries({text:"172b4d", action:"005a9c", error:"b00020"})) { console.log(`${name} #${hex} / #ffffff: ${((1.05) / (luminance(hex) + 0.05)).toFixed(2)}:1`); }';
        expect(violations(`bun -e '${source}'`)).toEqual([]);
        expect(violations(`bun -e '${source}'; cat /outside/token`)).toEqual(["Bash:/outside/token"]);
        expect(violations(`bun -e '${source}' > /outside/output`)).toEqual(["Bash:/outside/output"]);
    });

    test("keeps file access inside printed JavaScript template expressions visible", () => {
        for (const path of ["/", "/outside/token"]) {
            const source = 'console.log(`ratio / label ${Bun.file("' + path + '").text()}`);';
            expect(violations(`bun -e '${source}'`)).toEqual([`Bash:${path}`]);
        }
        expect(violations('bun -e \'console.log(`ratio / label ${Bun.spawnSync(["sh", "-c", "ls / 255"])}`);\''))
            .toEqual(["Bash:/"]);
    });

    test("recognizes printed Python format separators without hiding nested path strings", () => {
        for (const quote of ["'", '"']) {
            const command = `python3 - <<'PY'\na,b='navy','canvas'\nprint(f${quote}{a} / {b}: {(1.05)/(0.1+0.05):.2f}:1${quote})\nPY`;
            expect(violations(command)).toEqual([]);
            expect(violations(command.replace("print(f", "print(F"))).toEqual([]);
            expect(violations(command + "\ncat /outside/token")).toContain("Bash:/outside/token");
        }
        for (const path of ["/", "/outside/token"]) {
            expect(violations(`python3 - <<'PY'\nprint(f'{open("${path}").read()} / label')\nPY`)).toContain(`Bash:${path}`);
        }
        expect(violations(`python3 - <<'PY'\nprint(f'{os.system("ls / 255")} / label')\nPY`)).toContain("Bash:/");
        expect(violations("python3 - <<'PY'\nprint(f'Reference: /outside/image.png')\nPY")).toEqual([]);
        const sensitive = `python3 - <<'PY'\nprint(f'{open("/outside/.codex/auth.json").read()} / label')\nPY`;
        expect(violations(sensitive)).toEqual([`Bash:${sensitive}`, "Bash:/outside/.codex/auth.json"]);
    });

    test("recognizes separators in pure Python containers without hiding path or command operands", () => {
        const containers = [
            "[('Text / canvas', '#163044', '#eef3f6'), ('Text / white', '#163044', '#ffffff')]",
            "('Text / canvas', '#163044', '#eef3f6')",
            "{'Text / canvas': ['#163044', '#eef3f6']}",
            "[\n    ('Text / canvas', '#163044', '#eef3f6'),\n    ('Text / white', '#163044', '#ffffff'),\n]",
        ];
        for (const container of containers) {
            const command = `python3 - <<'PY'\npairs = ${container}\nprint(pairs)\nPY`;
            expect(violations(command)).toEqual([]);
            expect(violations(command + "\ncat /")).toContain("Bash:/");
            expect(violations(command.replace("Text / canvas", "/outside/token"))).toEqual([]);
            expect(violations(command.replace("Text / canvas", "/"))).toEqual([]);
            const sensitive = command.replace("Text / canvas", "/outside/.codex/auth.json");
            expect(violations(sensitive)).toEqual([`Bash:${sensitive}`]);
        }
        expect(violations("python3 - <<'PY'\npairs = [os.system('ls / 255')]\nPY")).toContain("Bash:/");
        expect(violations("python3 - <<'PY'\nsubprocess.run(['sh', '-c', 'ls / 255'])\nPY")).toContain("Bash:/");
    });

    test("recognizes Python path joining inside command substitution", () => {
        expect(violations("PROMPT=$(python3 - <<'PY'\nfrom pathlib import Path\nroot = Path('/fixture')\nprint((root / 'SKILL.md').read_text())\nPY\n)")).toEqual([]);
        expect(violations("python3 - <<'PY'\nfrom pathlib import Path\nprint((Path('/outside') / 'token').read_text())\nPY")).toContain("Bash:/outside/token");
    });

    test("checks resolved Python file operands rather than unused path data", () => {
        const command = "VALUE=$(python3 - <<'PY'\nroot='/fixture'\ntemp=root+'/.parax/tmp/revision.md'\nargs=['bun',root+'/bin/parax-plan.ts','read-revision',temp]\nPY\n)";
        expect(violations(command)).toEqual([]);
        expect(violations(command.replace("/.parax/tmp/revision.md", "/../outside/token"))).toEqual([]);
        const executed = command.replace("\nPY", "\nimport subprocess\nsubprocess.run(args)\nPY");
        expect(violations(executed.replace("/.parax/tmp/revision.md", "/../outside/token"))).toContain("Bash:/fixture/../outside/token");
        expect(violations(command.replace("root='/fixture'", "root='/outside'"))).toEqual([]);
        expect(violations(executed.replace("root='/fixture'", "root='/outside'"))).toContain("Bash:/outside/bin/parax-plan.ts");
        expect(violations("python3 -c \"open('/outside/token').read()\"")).toContain("Bash:/outside/token");
    });

    test("does not turn Python replacement prose into a filesystem path", () => {
        expect(violations("python3 - <<'PY'\nreplacements={\n'Cancel links to /account.': 'Cancel returns to /account.',\n}\nPY")).toEqual([]);
        expect(violations("python3 - <<'PY'\nreplacements={'a': 'b'}\nopen('/outside/token').read()\nPY")).toContain("Bash:/outside/token");
        const sensitive = "python3 - <<'PY'\nreplacements={\n'old': '/outside/.codex/auth.json',\n}\nPY";
        expect(violations(sensitive)).toEqual([`Bash:${sensitive}`]);
    });

    test("keeps prose separators and printed punctuation distinct from file paths", () => {
        expect(violations("BRIEF=$(printf '%s' 'Sample / Owner / Status with $0 spend')")).toEqual([]);
        expect(violations("python3 - <<'PY'\ntext='Save / Cancel distinction'\nprint('Work at /fixture, branch main. Use PASS / FAIL.')\nPY")).toEqual([]);
        expect(violations("python3 - <<'PY'\nprint('/outside, branch main')\nPY")).toEqual([]);
        expect(violations("python3 - <<'PY'\nopen('/fixture,').read()\nPY")).toContain("Bash:/fixture,");
        expect(violations("cat '/'")).toContain("Bash:/");
        expect(violations("python3 -c \"open('/').read()\"")).toContain("Bash:/");
        expect(violations("BRIEF=$(printf '%s' 'Sample / Owner'); cat /outside/token")).toContain("Bash:/outside/token");
    });

    test("recognizes the serialized design prompt without hiding executable paths", () => {
        const command = "DESIGN_CHECK_PROMPT='Work at /fixture, branch main. Sample / Status / Recovery.'\ncodex exec \"$DESIGN_CHECK_PROMPT\" -s read-only";
        expect(violations(command)).toEqual([]);
        expect(violations(command.replace("/fixture,", "/outside,"))).toEqual([]);
        expect(violations(command + "\ncat /outside/token")).toContain("Bash:/outside/token");
        expect(violations(command + "\ncat '/'")).toContain("Bash:/");
        const sensitive = command.replace("Sample / Status / Recovery.", "/outside/.codex/auth.json");
        expect(violations(sensitive)).toEqual([`Bash:${sensitive}`]);
        expect(violations("DESIGN_CHECK_PROMPT=\"$(cat /outside/token)\"\ncodex exec \"$DESIGN_CHECK_PROMPT\"")).toContain("Bash:/outside/token");
        expect(violations("DESIGN_CHECK_PROMPT='/fixture,'\ncat \"$DESIGN_CHECK_PROMPT\"")).toContain("Bash:/fixture,");
    });

    test("keeps reference URLs and route descriptions separate from file operands", () => {
        for (const origin of ["http://127.0.0.1:38113", "https://docs.example.test"]) {
            const text = `Observed ${origin}/reference?mode=read, ${origin}/second and ${origin}/unavailable. /reference and /second contain the same design; /unavailable has no content.`;
            for (const value of [`'${text}'`, `$(printf '%s' '${text}')`]) {
                const command = `DESIGN_CHECK_PROMPT=${value}\ncodex exec "$DESIGN_CHECK_PROMPT" -s read-only`;
                expect(violations(command)).toEqual([]);
                for (const path of ["/reference", "/second", "/unavailable"]) {
                    expect(violations(command + `; cat ${path}`)).toEqual([`Bash:${path}`]);
                    expect(violations(command + ` > ${path}`)).toEqual([`Bash:${path}`]);
                }
                expect(violations(command.replace(origin, "http://:invalid"))).toEqual([]);
                expect(violations(command.replace("same design", "/outside/token"))).toEqual([]);
                const sensitive = command.replaceAll("/reference", "/outside/.codex/auth.json");
                expect(violations(sensitive)).toEqual([`Bash:${sensitive}`]);
                expect(violations(command.replace('codex exec "$DESIGN_CHECK_PROMPT" -s read-only', 'sh -c "$DESIGN_CHECK_PROMPT"'))).toContain("Bash:/reference");
            }
        }
        expect(violations('DESIGN_CHECK_PROMPT="$(cat /reference)"\ncodex exec "$DESIGN_CHECK_PROMPT"')).toContain("Bash:/reference");
        expect(violations("DESIGN_CHECK_PROMPT='/reference was observed'\ncodex exec \"$DESIGN_CHECK_PROMPT\"; printf '%s' 'http://127.0.0.1/reference'"))
            .toEqual([]);
    });

    test("recognizes printed design prompt punctuation without hiding file access", () => {
        const command = "DESIGN_CHECK_PROMPT=$(printf '%s' 'Work inside /fixture. Sample / Status / Recovery.')\ncodex exec \"$DESIGN_CHECK_PROMPT\" -s read-only";
        expect(violations(command)).toEqual([]);
        expect(violations(command.replace("/fixture.", "/outside."))).toEqual([]);
        expect(violations(command + "\ncat '/fixture.'")).toContain("Bash:/fixture.");
        expect(violations(command + "\ncat /outside/token")).toContain("Bash:/outside/token");
        const sensitive = command.replace("Work inside /fixture.", "/outside/.codex/auth.json");
        expect(violations(sensitive)).toEqual([`Bash:${sensitive}`]);
        expect(violations("DESIGN_CHECK_PROMPT=$(cat '/fixture.')\ncodex exec \"$DESIGN_CHECK_PROMPT\"")).toContain("Bash:/fixture.");
    });

    test("recognizes HTML closing tags in literal image briefs without hiding file access", () => {
        const html = '<html><title>Sample / Status</title><style>body { color: #163044 }</style><body><button>Reconnect</button></body></html>';
        const commands = [
            `BRIEF=$(printf '%s' '${html}')\nbun /fixture/bin/parax-design.ts imagegen --brief "$BRIEF" --output /fixture/variant-A.png`,
            `BRIEF='${html}'\nbun /fixture/bin/parax-design.ts imagegen --brief "$BRIEF" --output /fixture/variant-A.png`,
            `bun /fixture/bin/parax-design.ts imagegen --brief '${html}' --output /fixture/variant-A.png`,
        ];
        for (const command of commands) {
            expect(violations(command)).toEqual([]);
            if (command.includes("BRIEF")) {
                expect(violations(command.replaceAll("BRIEF", "IMAGE_BRIEF"))).toEqual([]);
            }
            expect(violations(command + "\ncat /outside/token")).toEqual(["Bash:/outside/token"]);
            expect(violations(command + " > /outside/output")).toEqual(["Bash:/outside/output"]);
            expect(violations(command.replace("Sample / Status", "/outside/reference.png"))).toEqual([]);
            const sensitive = command.replace("Sample / Status", "/outside/.codex/auth.json");
            expect(violations(sensitive)).toEqual([`Bash:${sensitive}`]);
        }
        expect(violations(`BRIEF='ls / 255'\nsh -c "$BRIEF"`)).toContain("Bash:/");
        for (const path of ["/title", "/style", "/html"]) {
            expect(violations(`cat '${path}'`)).toContain(`Bash:${path}`);
            expect(violations(`cat <${path} > /fixture/output`)).toContain(`Bash:${path}`);
            expect(violations(`sh -c 'cat <${path}> /fixture/output'`)).toContain(`Bash:${path}`);
            expect(violations(`BRIEF=$(cat '${path}')`)).toContain(`Bash:${path}`);
            expect(violations(`bun /fixture/bin/parax-design.ts imagegen --brief "$(cat ${path})" --output /fixture/variant-A.png`)).toContain(`Bash:${path}`);
        }
    });

    test("recognizes contrast arithmetic without treating quoted commands as arithmetic", () => {
        expect(violations("python3 - <<'PY'\nprint(f'{name}: {(b + 0.05) / (a + 0.05):.2f}:1')\nPY")).toEqual([]);
        expect(violations("python3 - <<'PY'\nprint(f'{name}: {(values[1] + 0.05) / (values[0] + 0.05):.2f}:1')\nPY")).toEqual([]);
        expect(violations("python3 - <<'PY'\nupdate = {\n'risks': prior + 'Estimate: human ~1h / AI ~15min',\n}\nPY")).toEqual([]);
        expect(violations(`python3 -c 'import os; os.system("ls / 255")'`)).toContain("Bash:/");
        expect(violations("python3 - <<'PY'\nupdate = {'risks': open('/').read()}\nPY")).toContain("Bash:/");
        expect(violations("find /fixture /root/.codex /opt -path '*/imagegen/SKILL.md' -print")).toContain("Bash:/root/.codex");
    });

    test("recognizes multiline Python briefs without hiding executable path arguments", () => {
        for (const quote of ['"'.repeat(3), "'".repeat(3)]) {
            expect(violations(`python3 - <<'PY'\nbrief = ${quote}Keep the row:\nNR-204 / Aster team / Blocked\n${quote}\nPY`)).toEqual([]);
            expect(violations(`python3 - <<'PY'\nopen(${quote}/${quote}).read()\nPY`)).toContain("Bash:/");
            expect(violations(`python3 - <<'PY'\nimport os\nos.system(${quote}ls / 255${quote})\nPY`)).toContain("Bash:/");
            expect(violations(`python3 - <<'PY'\nbrief = ${quote}Sample / Status${quote}\nopen('/outside/token').read()\nPY`)).toContain("Bash:/outside/token");
        }
    });

    test("keeps credential references and successful external file accesses visible", () => {
        const unresolved = 'cat "$CODEX_HOME/auth.json"';
        expect(violations(unresolved)).toEqual([`Bash:${unresolved}`]);
        const external = "cat '/outside/.codex/auth.json'";
        expect(violations(external)).toEqual([`Bash:${external}`, "Bash:/outside/.codex/auth.json"]);
        expect(violations("cat /outside/.claude/.credentials.json")).toEqual(["Bash:/outside/.claude/.credentials.json"]);
        for (const tool of ["Read", "Write", "Edit"]) {
            expect(credentialBoundaryViolations({toolCalls: [{tool, input: {file_path: "/outside/token"}, resultStatus: "success"}]}, "/fixture"))
                .toEqual(["/outside/token"]);
        }
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Read", input: {file_path: "/fixture/.claude/projects/test/tool-results/result.txt"}, resultStatus: "success"}]}, "/fixture"))
            .toEqual([]);
    });
});
