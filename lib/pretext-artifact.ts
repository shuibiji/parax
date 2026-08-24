import {createHash} from "node:crypto";
import {existsSync, readFileSync, statSync} from "node:fs";

import {writeFileAtomic} from "./file-transaction.ts";
import {PRETEXT_ASSET_SHA256, PRETEXT_VERSION} from "./pretext-contract.ts";

export const PRETEXT_HTML_SENTINEL = "<!-- PARAX_PRETEXT_BUNDLE -->";
const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024;

function sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

export function inlinePretextHtml(template: string, bundle: string): string {
    if (Buffer.byteLength(template) > MAX_TEMPLATE_BYTES) {throw new Error("standalone HTML template is too large");}
    if (sha256(bundle) !== PRETEXT_ASSET_SHA256 || !bundle.startsWith("/*!\n * @chenglou/pretext 0.0.8")) {
        throw new Error("standalone HTML requires the audited Pretext bundle");
    }
    if (/<\/script/i.test(bundle)) {throw new Error("Pretext bundle cannot be embedded safely in a script element");}
    const parts = template.split(PRETEXT_HTML_SENTINEL);
    if (parts.length !== 2) {throw new Error("standalone HTML must contain exactly one Pretext sentinel");}
    const script = `<script data-parax-pretext="${PRETEXT_VERSION}">\n${bundle}</script>`;
    return `${parts[0]}${script}${parts[1]}`;
}

export function writeStandalonePretextHtml(options: {
    templatePath: string;
    targetPath: string;
    bundlePath: string;
}): {targetPath: string; pretextVersion: string} {
    for (const [label, path] of [["template", options.templatePath], ["bundle", options.bundlePath]] as const) {
        if (!existsSync(path) || !statSync(path).isFile()) {throw new Error(`Pretext ${label} file is missing: ${path}`);}
    }
    const output = inlinePretextHtml(
        readFileSync(options.templatePath, "utf8"),
        readFileSync(options.bundlePath, "utf8"),
    );
    writeFileAtomic(options.targetPath, output);
    return {targetPath: options.targetPath, pretextVersion: PRETEXT_VERSION};
}
