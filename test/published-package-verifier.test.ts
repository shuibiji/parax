/*
 * @fileoverview Post-publish verification installs the immutable registry release without reading user npm credentials.
 *
 * Tier: gate. Cost: free. Method: isolated production verifier with an npm registry/install stub.
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const VERIFY = join(ROOT, "scripts", "verify-published-package.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
    description: string;
};

describe("published package verifier", () => {
    test("checks exact registry identity, installs the immutable version, and runs its CLI", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-published-verify-"));
        const env = lifecycleEnvironment(sandbox);
        const fakeBin = join(sandbox, "fake-bin");
        const npm = join(fakeBin, "npm");
        const calls = join(sandbox, "npm-calls.jsonl");
        Bun.spawnSync(["mkdir", "-p", fakeBin]);
        writeFileSync(npm, `#!/usr/bin/env bun
import {appendFileSync, chmodSync, mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
if (args[0] === "view") {
    console.log(JSON.stringify(${JSON.stringify(PACKAGE)}));
    process.exit(0);
}
if (args[0] === "install") {
    const prefix = args[args.indexOf("--prefix") + 1];
    const root = join(prefix, "node_modules", ${JSON.stringify(PACKAGE.name)});
    const bin = join(prefix, "node_modules", ".bin");
    mkdirSync(root, {recursive: true});
    mkdirSync(bin, {recursive: true});
    writeFileSync(join(root, "package.json"), JSON.stringify(${JSON.stringify(PACKAGE)}));
    const cli = join(bin, "parax");
    writeFileSync(cli, "#!/bin/sh\\nprintf 'Usage: parax\\n'\\n");
    chmodSync(cli, 0o755);
    process.exit(0);
}
process.exit(91);
`);
        chmodSync(npm, 0o755);

        try {
            const result = Bun.spawnSync([process.execPath, VERIFY], {
                cwd: sandbox,
                env: {
                    ...process.env,
                    ...env,
                    PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
                },
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(result.stdout.toString()).toContain(
                `PUBLISHED_PACKAGE_OK ${PACKAGE.name} ${PACKAGE.version}`,
            );
            const recorded = readFileSync(calls, "utf8").trim().split("\n")
                .map((line) => JSON.parse(line) as string[]);
            expect(recorded[0]).toEqual([
                "view",
                `${PACKAGE.name}@${PACKAGE.version}`,
                "name",
                "version",
                "description",
                "--json",
            ]);
            expect(recorded[1]).toEqual(expect.arrayContaining([
                "install",
                "--ignore-scripts",
                `${PACKAGE.name}@${PACKAGE.version}`,
            ]));
            expect(recorded[1]).not.toContain(`${PACKAGE.name}@latest`);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
