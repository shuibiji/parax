/**
 * @fileoverview Stable question ids are wired into the skill decisions that emit them.
 *
 * Tier: gate. Cost: free. Method: derive the expected ids from the production registry,
 * then inspect each registered skill's source templates and generated Claude product.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

import {listQuestions} from "../scripts/question-registry.ts";

const ROOT = join(import.meta.dir, "..");
const MARKER = /<parax-qid:([a-z0-9-]{1,64})>/g;

type SkillProduct = "source" | "generated";

function skillFiles(skill: string, product: SkillProduct): string[] {
    const dir = join(ROOT, "skills", skill);
    const source = product === "source";
    const files = [join(dir, source ? "SKILL.md.tmpl" : "SKILL.md")];
    const sections = join(dir, "sections");
    const suffix = source ? ".md.tmpl" : ".md";
    if (existsSync(sections)) {
        for (const entry of readdirSync(sections).sort()) {
            if (entry.endsWith(suffix)) {
                files.push(join(sections, entry));
            }
        }
    }
    return files;
}

function productionSkills(): string[] {
    return readdirSync(join(ROOT, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((skill) => existsSync(join(ROOT, "skills", skill, "SKILL.md.tmpl")))
        .sort();
}

function markers(files: readonly string[]): string[] {
    return files.flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(MARKER)].map((match) => match[1]!),
    );
}

describe("production question registry wiring", () => {
    test("every registered id is embedded in its emitting skill source and product", () => {
        const questions = listQuestions();
        expect(questions.length).toBeGreaterThan(0);

        for (const question of questions) {
            expect(
                markers(skillFiles(question.skill, "source")),
                `${question.id} is registered but absent from ${question.skill} source`,
            ).toContain(question.id);
            expect(
                markers(skillFiles(question.skill, "generated")),
                `${question.id} is registered but absent from ${question.skill} product`,
            ).toContain(question.id);
        }
    });

    test("removing a registered marker is detected", () => {
        const question = listQuestions()[0]!;
        const text = skillFiles(question.skill, "source")
            .map((file) => readFileSync(file, "utf8"))
            .join("\n");
        const marker = `<parax-qid:${question.id}>`;
        expect(text).toContain(marker);

        const mutated = text.replace(marker, "");
        expect(mutated).not.toBe(text);
        expect([...mutated.matchAll(MARKER)].map((match) => match[1]!)).not.toContain(question.id);
    });

    test("skill markers cannot name an unregistered preference", () => {
        const registered = new Set(listQuestions().map(({id}) => id));
        const found = new Set<string>();
        for (const skill of productionSkills()) {
            for (const id of markers(skillFiles(skill, "source"))) {
                found.add(id);
            }
        }
        expect([...found].filter((id) => !registered.has(id))).toEqual([]);
    });
});
