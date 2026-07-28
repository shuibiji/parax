/**
 * @fileoverview 分段骨架的纯检查函数。root 可注入，真实仓库和反面样例走同一套逻辑。
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {CARVE_GUARDS, type CarveGuard} from "./skill-coverage-registry.ts";

const STOP = "> **STOP.**";

export function discoverCarvedSkills(root: string): string[] {
    const skillsDir = join(root, "skills");
    return readdirSync(skillsDir, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .filter((name) => existsSync(join(skillsDir, name, "sections", "manifest.json")))
        .sort();
}

function readSkeleton(root: string, skill: string): string {
    return readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
}

/**
 * 骨架 + **登记在册的**分段。只并盘上存在的 .md 会漏一整类真缺陷：模板改名后旧
 * 渲染产物不会被删（构建器只写不删），正文只留在那个没人读的孤儿文件里也能算"没丢"。
 */
function readUnion(root: string, skill: string, sections: readonly string[]): string {
    let text = readSkeleton(root, skill);
    const sectionsDir = join(root, "skills", skill, "sections");
    for (const file of sections) {
        const path = join(sectionsDir, file);
        if (existsSync(path)) { text += `\n${readFileSync(path, "utf8")}`; }
    }
    return text;
}

interface ManifestRow {
    id: string;
    file: string;
    title: string;
    trigger: string;
}

/**
 * manifest 是**被动**的:只描述"有哪些段、叫什么、什么时候读",不带机器判定谓词。
 * 移植自参考实现 test/section-manifest-consistency.test.ts:67-77 的 PASSIVE 契约。
 *
 * 为什么禁:一旦允许 `applies_when` / `required_for` 这类字段,"这一段该不该读"
 * 就有了两个事实来源 —— 骨架里的 STOP 指令一个、manifest 里的谓词一个。两者迟早
 * 分叉,而分叉时没有任何一方是权威。判定只归骨架,manifest 只管登记。
 */
const FORBIDDEN_MANIFEST_KEYS = ["applies_when", "required_for"] as const;

/**
 * manifest 的每一行都必须四个字段齐全且是字符串。坏行不能"过滤掉"——生成器
 * (gen-sections) 不过滤，它会把缺 file 的行渲染成指向 `sections/undefined` 的索引项。
 */
function readManifest(root: string, skill: string): {files: string[]; errors: string[]} {
    const raw = readFileSync(join(root, "skills", skill, "sections", "manifest.json"), "utf8");
    const parsed = JSON.parse(raw) as {skill?: unknown; sections?: unknown};
    const errors: string[] = [];
    if (parsed.skill !== skill) { errors.push(`manifest skill field is not "${skill}"`); }
    if (!Array.isArray(parsed.sections)) {
        errors.push("manifest sections is not an array");
        return {files: [], errors};
    }
    const files: string[] = [];
    const seen = new Set<string>();
    const seenIds = new Set<string>();
    parsed.sections.forEach((row, index) => {
        const r = row as Partial<ManifestRow> & Record<string, unknown>;
        for (const field of ["id", "file", "title", "trigger"] as const) {
            if (typeof r[field] !== "string" || r[field]!.length === 0) {
                errors.push(`manifest row ${index} has malformed ${field}`);
            }
        }
        // 被动契约:带上机器谓词就等于给"该不该读"开了第二个事实来源
        for (const key of FORBIDDEN_MANIFEST_KEYS) {
            if (key in r) {
                errors.push(`manifest row ${index} carries a machine predicate "${key}" — manifest is passive; the STOP directive in the skeleton is the only source of truth`);
            }
        }
        if (typeof r.file === "string" && r.file.length > 0) {
            if (seen.has(r.file)) { errors.push(`manifest lists ${r.file} twice`); }
            seen.add(r.file);
            files.push(r.file);
        }
        // id 唯一:索引表按 id 引用分段,重复 id 会让其中一段永远指不到
        if (typeof r.id === "string" && r.id.length > 0) {
            if (seenIds.has(r.id)) { errors.push(`manifest reuses section id "${r.id}"`); }
            seenIds.add(r.id);
        }
    });
    return {files, errors};
}

/**
 * 生成孤儿:盘上有 `sections/X.md` 却没有 `sections/X.md.tmpl`。
 *
 * 移植自参考实现 test/section-manifest-consistency.test.ts:79-82(那边判 FAIL)。
 * 为什么会出现:构建器**只写不删**(scripts/gen-skill-docs.ts),模板改名或删除后,
 * 上一次渲染出的 .md 会原地留下。它不再被任何模板维护,却仍在 sections/ 目录里
 * 像一份正常分段 —— 读它的人拿到的是过时正文。
 *
 * 与 checkCarveOrdering 里那条"section file missing"是**反方向**的两件事:
 * 那条查"登记了但盘上没有",这条查"盘上有但没有来源"。
 */
export function checkSectionOrphans(root: string): string[] {
    const failures: string[] = [];
    for (const skill of discoverCarvedSkills(root)) {
        const dir = join(root, "skills", skill, "sections");
        const entries = readdirSync(dir);
        const tmpls = new Set(entries.filter((f) => f.endsWith(".md.tmpl")));
        for (const md of entries.filter((f) => f.endsWith(".md") && !f.endsWith(".md.tmpl"))) {
            if (!tmpls.has(`${md}.tmpl`)) {
                failures.push(`${skill}: generated orphan — sections/${md} has no ${md}.tmpl source`);
            }
        }
    }
    return failures;
}

function stopFiles(skeleton: string): string[] {
    return [...skeleton.matchAll(/^> \*\*STOP\.\*\*.*?\/sections\/([A-Za-z0-9._-]+)`/gm)]
        .map((m) => m[1]!);
}

export function checkCarveOrdering(root: string, guard: CarveGuard): string[] {
    const failures: string[] = [];
    let skeleton: string;
    try {
        skeleton = readSkeleton(root, guard.skill);
    } catch (err) {
        return [`cannot read ${guard.skill}/SKILL.md: ${(err as Error).message}`];
    }
    const union = readUnion(root, guard.skill, guard.expectedSections);

    if (!skeleton.includes("## Section index")) {
        failures.push("skeleton is missing the Section index");
    }
    const actualStops = stopFiles(skeleton);
    if (actualStops.length === 0) {
        failures.push("skeleton has no STOP-Read directive");
    }

    let manifest: string[] = [];
    try {
        const parsed = readManifest(root, guard.skill);
        manifest = parsed.files;
        failures.push(...parsed.errors);
    } catch (err) {
        failures.push(`cannot read manifest: ${(err as Error).message}`);
    }
    if (JSON.stringify(manifest) !== JSON.stringify(guard.expectedSections)) {
        failures.push(`manifest section order differs: ${JSON.stringify(manifest)}`);
    }
    // 骨架里的 STOP 指令必须条条落在登记的分段上。多一条指向未登记文件的 STOP，
    // 代理就会去读一份没人维护的段。
    for (const file of actualStops) {
        if (!guard.expectedSections.includes(file)) {
            failures.push(`STOP-Read points at an unregistered section: ${file}`);
        }
    }
    const strayStops = (skeleton.match(/^> \*\*STOP\.\*\*/gm) ?? []).length - actualStops.length;
    if (strayStops > 0) {
        failures.push(`${strayStops} STOP directive(s) do not name a plugin-root section path`);
    }
    if (JSON.stringify(actualStops) !== JSON.stringify(guard.expectedSections)) {
        failures.push(`STOP-Read order differs: ${JSON.stringify(actualStops)}`);
    }

    for (const file of guard.expectedSections) {
        const sectionPath = join(root, "skills", guard.skill, "sections", file);
        if (!existsSync(sectionPath)) {
            failures.push(`section file missing: ${file}`);
        } else if (!readFileSync(sectionPath, "utf8").slice(0, 240).includes("AUTO-GENERATED")) {
            failures.push(`section is hand-edited (no AUTO-GENERATED header): ${file}`);
        }
    }

    for (const anchor of guard.staticInvariants.mustStayInSkeleton) {
        if (!skeleton.includes(anchor)) {
            failures.push(`mustStayInSkeleton anchor missing: ${anchor}`);
        }
    }

    const firstStop = skeleton.indexOf(STOP);
    for (const anchor of guard.staticInvariants.mustPrecedeStop) {
        const position = skeleton.indexOf(anchor);
        if (position < 0) {
            failures.push(`mustPrecedeStop anchor missing: ${anchor}`);
        } else if (firstStop >= 0 && position > firstStop) {
            failures.push(`mustPrecedeStop anchor appears after first STOP: ${anchor}`);
        }
    }

    for (const marker of guard.staticInvariants.mustMoveToSection) {
        if (skeleton.includes(marker)) {
            failures.push(`mustMoveToSection marker is still in skeleton: ${marker}`);
        }
        if (!union.includes(marker)) {
            failures.push(`mustMoveToSection marker is absent from union: ${marker}`);
        }
    }

    const gate = guard.staticInvariants.gateAfterStop;
    if (gate) {
        const lastStop = skeleton.lastIndexOf(STOP);
        const gatePosition = skeleton.lastIndexOf(gate);
        if (gatePosition < 0) {
            failures.push(`gateAfterStop marker missing: ${gate}`);
        } else if (lastStop >= 0 && gatePosition < lastStop) {
            failures.push(`gateAfterStop marker appears before last STOP: ${gate}`);
        }
    }

    return failures;
}

export function checkCarveCompleteness(root: string): string[] {
    const failures: string[] = [];
    const discovered = new Set(discoverCarvedSkills(root));
    const registered = new Set(Object.keys(CARVE_GUARDS));

    for (const skill of discovered) {
        if (!registered.has(skill)) { failures.push(`carved on disk but not registered: ${skill}`); }
    }
    for (const skill of registered) {
        if (!discovered.has(skill)) { failures.push(`registered but not carved on disk: ${skill}`); }
    }
    for (const [skill, guard] of Object.entries(CARVE_GUARDS)) {
        if (guard.expectedSections.length === 0) { failures.push(`${skill}: expectedSections is empty`); }
        if (guard.requiredReads.length === 0) { failures.push(`${skill}: requiredReads is empty`); }
        for (const file of guard.requiredReads) {
            if (!guard.expectedSections.includes(file)) {
                failures.push(`${skill}: requiredRead is not expected: ${file}`);
            }
        }
        if (guard.behavioral === "external") {
            if (!guard.externalTest) {
                failures.push(`${skill}: external behavior has no test path`);
            } else if (!existsSync(join(root, guard.externalTest))) {
                failures.push(`${skill}: external test is missing: ${guard.externalTest}`);
            }
        }
    }
    return failures;
}
