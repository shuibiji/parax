/**
 * @fileoverview 登记并校验每个 Skill 的可观察行为测试证据
 */
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {dirname, join, relative, resolve} from "node:path";
import ts from "typescript";
import {productionRouteSkills} from "./skill-decision-discovery.ts";

export type SkillBehaviorKind =
    | "agent-e2e"
    | "consumer-agent-e2e"
    | "hook-integration"
    | "cli-integration";

/**
 * Skill 行为证据的执行模式
 */
export type SkillBehaviorMode =
    | "direct"
    | "standalone"
    | "pipeline"
    | "missing-plan-blocked";

/**
 * Skill 行为证据登记项
 */
export interface SkillBehaviorCoverage {
    skill: string;
    kind: SkillBehaviorKind;
    mode?: SkillBehaviorMode;
    testFile: string;
    testName: string;
    observable: string;
}

// 直接执行入口的生产 Skill
export const DIRECT_EXECUTION_SKILLS = productionRouteSkills("direct");

// 同时支持流水线和独立模式的生产 Skill
export const STANDALONE_MODE_SKILLS = productionRouteSkills("standalone");

// 缺少计划时必须阻断的生产 Skill
export const REQUIRED_PLAN_SKILLS = productionRouteSkills("missing-plan-blocked");

export const SKILL_BEHAVIOR_COVERAGE: readonly SkillBehaviorCoverage[] = [
    {
        skill: "context-save",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-context-checkpoint.test.ts",
        testName: "save writes a canonical checkpoint and restore reads its context without executing work",
        observable: "A real agent reads context-save, saves canonical status, branch, timestamp, modified paths and four semantic sections under isolated state, and preserves Git state",
    },
    {
        skill: "context-restore",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-context-checkpoint.test.ts",
        testName: "save writes a canonical checkpoint and restore reads its context without executing work",
        observable: "A real agent runs context-restore in another isolated checkout, reports the saved title and remaining work, and performs no writes or cross-Skill calls",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "Plan publication confirmation Accept publishes the accepted Plan",
        observable: "A real agent compares approaches, presents the complete draft, obtains Accept, and publishes one strictly parsed canonical Plan through publish",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan turns a ship learning into a concrete plan constraint",
        observable: "Production learning search retrieves a project constraint found only in the isolated store and writes it into the plan artifact",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan-review applies the learning to the staged Plan",
        observable: "Production learning search retrieves the project constraint and direction review reports the conflicting plan value",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan-eng-review turns the learning into a planning finding",
        observable: "Production learning search retrieves the project constraint and engineering review reports the conflicting plan value",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-auq-invocation.test.ts",
        testName: "plan-design-review invokes AskUserQuestion when routing is missing",
        observable: "A real agent reads the plan-design-review production skill and invokes AskUserQuestion through canUseTool before any design workflow side effects",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "no UI scope exits without design artifacts, tasks, ledger rows, or plan mutation",
        observable: "A real standalone agent strictly reads the selected backend Plan, removes only its unpublished revision after the no-UI decision, preserves the formal Plan, and leaves design, task, and review stores empty",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "three independent design gaps produce three separate finding questions",
        observable: "A real agent reviews seven passes and asks one separate finding question for each of three seeded design gaps without changing the formal Plan.",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "a complete Plan reports evidence for every pass without inventing findings",
        observable: "A real agent gives seven current scores with screen, state, source file and Plan-field evidence, without inventing a finding or mutating the revision.",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "text-only Build is written, read and rerated before the next pass",
        observable: "The user separately chooses Defer and Build; the agent updates and strictly reads the same revision, rerates before the next pass, publishes the Plan, and reads complete independent tasks containing the accepted recovery work.",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "one post-pass question incorporates Build into retained mockup Notes",
        observable: "After all seven passes, one post-pass question consumes the accepted recovery change; retaining mockups preserves the image, approval and direction while merging Notes, without repeating the answered backlog decision.",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "Claude waits for both dispatched design checks before synthesis and one audit row",
        observable: "Claude dispatches real Codex and independent Claude checks before either returns, waits for both contrast findings before synthesis, and writes one exact-Plan audit-only issues_found row.",
    },
    {
        skill: "plan-design-review",
        kind: "cli-integration",
        testFile: "test/skill-e2e-plan-design-review.test.ts",
        testName: "Codex enters the seven passes without offering optional independent checks",
        observable: "The real Codex CLI reads its generated host Skill, enters the first design pass with evidence and a score, and offers no independent-check question or audit row.",
    },
    {
        skill: "plan-design-review",
        kind: "cli-integration",
        testFile: "test/codex-imagegen.test.ts",
        testName: "uses the current Codex model, workspace write, and the marker contract without the review switch",
        observable: "The production imagegen subcommand launches the current Codex route in workspace-write mode, requires one explicit saved-image marker, and returns the generated path without a fixed model or review-switch dependency",
    },
    {
        skill: "design-consultation",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-consultation.test.ts",
        testName: "forms and adjusts a root proposal without research and waits for final confirmation",
        observable: "A real agent consumes confirmed context and synthetic prior suggestions, forms a complete root-mode proposal without network evidence, rechecks one spacing adjustment, previews the final text, and stops while final confirmation is pending.",
    },
    {
        skill: "design-consultation",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-consultation.test.ts",
        testName: "uses partial research and prior suggestions without inventing evidence or publishing",
        observable: "A real agent reads one actual local-reference screenshot, distinguishes its observations from an unavailable reference and synthetic prior suggestions, revises the complete proposal, and publishes nothing before final document confirmation.",
    },
    {
        skill: "design-shotgun",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-shotgun.test.ts",
        testName: "carries actual screenshot content into initial and regenerated briefs",
        observable: "A real agent reads the source PNG, carries image-only content and confirmed changes into complete initial and regenerated briefs, confirms spend, and inspects a clearly identified free backend substitute before stopping without Board or approval claims.",
    },
    {
        skill: "design-shotgun",
        kind: "cli-integration",
        testFile: "test/skill-e2e-design-shotgun.test.ts",
        testName: "generates one new PNG at the exact path through the current Codex login",
        observable: "One real production imagegen call writes a new PNG at the exact requested path through the current Codex login and preserves auth mtime; metadata checks do not establish design quality.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-html-preview.test.ts",
        testName: "inspects an approved staged page in the real Browser without claiming delivery",
        observable: "The agent inspects the approved staged page at four widths, reads actual PNGs and Browser results, and does not claim it saved the finalized page.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-html-finalized.test.ts",
        testName: "saves an approved staged page through the finalized writer without copying it",
        observable: "The agent writes the accepted page through the production finalized writer and strictly reads back metadata and complete HTML without copying to the application.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-html.test.ts",
        testName: "freeform description produces a new staged page without claiming delivery",
        observable: "The agent generates a Pretext page from the selected description; this stage does not prove browser preview or finalized delivery.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-html.test.ts",
        testName: "generates from an exact published Plan and its recorded mockup pixels",
        observable: "The agent reads the exact Plan snapshot and recorded PNG pixels before writing a new staged Pretext page.",
    },
    {
        skill: "design-html",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-html.test.ts",
        testName: "evolve reads the selected complete prior artifact without rewriting user edits",
        observable: "The agent reads the exact finalized reference, preserves user-edited text and old metadata, and stages a separate page without claiming preview or delivery.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-design-review.test.ts",
        testName: "reads only the exact selected finalized content",
        observable: "A real agent reads the three Review sections and the exact selected finalized source during intake, without running a browser audit or publishing a report.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review-audit.test.ts",
        testName: "records four real widths, a confirmed issue and observed flows",
        observable: "The agent inspects four actual browser widths and records a measured issue with screenshot evidence and observed flows without claiming Phase 6 scoring or final audit.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review.test.ts",
        testName: "reads the selected published Plan and its Approved Mockups pixels",
        observable: "The agent consumes the exact Plan snapshot and actual recorded PNG during reference intake without claiming a running-page audit.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review-baseline.test.ts",
        testName: "scores an evidence-backed report without repeating the browser audit",
        observable: "The agent consumes an evidence-backed staged report and writes Phase 6 scores and the strictly readable baseline without replaying earlier browser work.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review-source.test.ts",
        testName: "waits for both real source checks before recording the standalone result",
        observable: "The production independent source check obtains two real overlapping read-only results and strictly reads one standalone record; its prior browser context is explicitly synthetic.",
    },
    {
        skill: "design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review-fix.test.ts",
        testName: "proves red then commits one interaction fix before browser retest",
        observable: "One isolated interaction finding is reproduced, regression-tested red/green, committed separately and retested in the real Browser before strict finding readback; earlier audit phases are not claimed.",
    },
    {
        skill: "qa-only",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa-only standalone backend finalizes PASS without Browser or checkout mutation",
        observable: "The generated QA-only Skill runs a real backend command, finalizes PASS evidence, starts no Browser, and preserves the complete checkout fingerprint.",
    },
    {
        skill: "qa-only",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa-only pipeline executes every exact CASE boundary and preserves checkout",
        observable: "The generated QA-only Skill validates one exact Plan and embedded CASE, executes its mapped backend boundary, finalizes PASS, and preserves checkout state.",
    },
    {
        skill: "qa",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa standalone repairs only an executed failure through RED and GREEN",
        observable: "The generated QA Skill preserves an executed FAIL, repairs only that defect through RED and GREEN, records fix and regression evidence, and finalizes the run.",
    },
    {
        skill: "qa",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-qa.test.ts",
        testName: "qa pipeline preserves exact Plan CASE identity while executing PASS",
        observable: "The generated QA Skill validates the frozen Plan and CASE, executes the mapped command boundary, preserves PASS evidence, and never enters repair.",
    },
    {
        skill: "plan-case-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "plan-case-review turns the learning into a product development scenario",
        observable: "Production learning search carries the project constraint into Given, When, and Then scenarios in the same living plan",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "implement turns the learning into source behavior",
        observable: "Production learning search changes source behavior according to the stored project constraint while real tests remain green",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-learning-consumption.test.ts",
        testName: "review turns the learning into a concrete code finding",
        observable: "Production learning search makes standalone review report the planted conflicting value without modifying source",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-auq-invocation.test.ts",
        testName: "plan invokes AskUserQuestion with options for a real decision",
        observable: "canUseTool captures a real AskUserQuestion call whose question is non-empty, has at least two options, and includes a recommended marker",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "Plan publication confirmation Revise updates the conversation, re-asks, and publishes",
        observable: "A real Revise answer changes only the in-conversation draft before a second publication confirmation publishes the revised canonical Plan",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "Plan publication confirmation Restart returns to Phase 2 without Plan data",
        observable: "A real Restart answer abandons the current draft and selected direction, returns to requirement clarification, and leaves no semantic input, canonical Plan, internal temporary file, or lock",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-confirmation-effects.test.ts",
        testName: "an accepted Plan supersedes the latest Plan and preserves every supplied node",
        observable: "TypeScript selects the latest canonical Plan on the current branch for Supersedes while preserving the prior Plan unchanged",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-preference-effect.test.ts",
        testName: "stored never-ask preference auto-accepts and publishes a formal Plan",
        observable: "Production preference storage auto-accepts the complete draft, publishes through publish, and logs the registered accept key",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "autoplan completes two planning reviews and hands off to plan-case-review",
        observable: "The agent runs plan-review before plan-eng-review, persists both review records, and leaves CASE generation to the next independent skill",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-autoplan-chain.test.ts",
        testName: "no-UI Autoplan completes Phases 0 through 4 without design side effects",
        observable: "The agent freezes one backend-only plan, completes fixed Phases 0 through 4 in serial order, emits exact Phase 2 no-UI skip evidence, writes only plan and engineering review rows after final approval, and creates no design or CASE side effects",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-autoplan-dual-voice.test.ts",
        testName: "Claude subagent and Codex channels both complete real calls",
        observable: "Foreground Agent or Task reads and returns the blind prompt while the production adapter returns non-empty contextual text from a matching prompt with identical base evidence and ordered context isolation",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "Autoplan plan-eng-review uses blind and contextual voices in order",
        observable: "Autoplan engineering review runs a foreground Claude blind review before Codex reads identical plan evidence plus primary and prior-review context while repository and credential boundaries remain unchanged",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "autoplan stops on NO_PLAN without writing business artifacts",
        observable: "The agent calls the production locator, reports NO_PLAN with a plan recommendation, and creates no subreviews, ledger rows, or files",
    },
    {
        skill: "plan-case-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-case-review reads BDD rules and writes flat Given/When/Then scenarios",
        observable: "The agent reads BDD rules and produces observable Given, When, and Then scenarios",
    },
    {
        skill: "plan-case-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-case-outside-review.test.ts",
        testName: "standalone plan-case-review outside voices repair the planted invalid-input omission",
        observable: "Standalone plan-case-review runs blind and contextual reviews over the same plan and CASE, repairs the reported empty-key gap, and passes production validation without crossing repository or credential boundaries",
    },
    {
        skill: "plan-case-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-case-review blocks on multiple project plans when no human can choose",
        observable: "The agent calls production discovery, lists every project-level plan candidate, blocks when headless selection is impossible, and preserves both living plans",
    },
    {
        skill: "plan-case-review",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-case-review stops on NO_PLAN without writing business artifacts",
        observable: "The agent calls the production locator, reports NO_PLAN with a plan recommendation, and creates no CASE, subtasks, or files",
    },
    {
        skill: "bdd",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-bdd.test.ts",
        testName: "bdd direct opening recommends case review without authoring scenarios",
        observable: "The agent reads the complete BDD reference, explains its purpose, recommends plan-case-review, and ends without scenarios or file changes",
    },
    {
        skill: "bdd",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-case-review reads BDD rules and writes flat Given/When/Then scenarios",
        observable: "A real plan-case-review agent reads bdd/SKILL.md and produces a flat Gherkin artifact",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "implement standalone applies TDD and checklists until the real tests pass",
        observable: "The agent executes real tests, edits source, and makes the failing case pass",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "implement reads six selected references and builds their rules into the result",
        observable: "A real agent fully reads six domain references and implements their behavior, compatible API, batch access, and rollback requirements",
    },
    {
        skill: "checklists",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists explains a named domain without changing code",
        observable: "The agent fully reads performance material and explains frontend payload, rendering and request costs without reading another workflow or changing files",
    },
    {
        skill: "checklists",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists reads all eight domains for a general standards request",
        observable: "The agent fully reads all eight standards and explains testing, security, migration and public-interface rules without changing files",
    },
    {
        skill: "checklists",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists checks a small standalone frontend diff without a review workflow",
        observable: "The agent reads the five applicable LOAD materials and actual source, reports the planted XSS, and does not read another workflow or change files",
    },
    {
        skill: "checklists",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists reports the failed read of an unavailable material",
        observable: "The transcript contains the failed material read and the output identifies the missing path while files and Git state stay unchanged",
    },
    {
        skill: "checklists",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists reports partial scope while checking an available target",
        observable: "The agent reads the status consumer, reports its missing paused branch and the separate unreadable API target, without requiring optional artifacts or changing files",
    },
    {
        skill: "checklists",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists applies writing standards before a confirmed target exists",
        observable: "For caller-confirmed Plan scope, the agent reads six applicable LOAD materials and explains the required port boundary, failure and test checks without creating code",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists simplification returns advisory findings for the selected target",
        observable: "The material consumer reads the selected target and returns simplification findings with its path, a valid category, INFORMATIONAL severity, advisory true and a nonempty summary, without changing code",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists simplification preserves a complete small implementation",
        observable: "The material consumer reads a complete port validator with error handling and self-check and returns NO FINDINGS without changing it",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklists-entry.test.ts",
        testName: "checklists gap sweep reads merged results and returns new ordinary findings",
        observable: "The material consumer reads merged results and the save target, returns a gap-sweep finding for that target with a nonempty summary and without advisory true, and does not repeat the existing suggestion",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "implement reads six selected references and builds their rules into the result",
        observable: "A real implement agent consumes six domain references and every planted defect changes final code or migration behavior that passes its probe",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-tdd-entry.test.ts",
        testName: "tdd direct opening recommends implementation without starting work",
        observable: "The agent reads the complete TDD reference, explains its purpose, recommends implement, and ends without commands or file changes",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd reuses documented colocated and inline tests without new infrastructure",
        observable: "The consumer uses the documented existing tests without a package test script, observes the addition failure before editing source, reaches GREEN, and creates no test infrastructure",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd preserves already implemented behavior without manufacturing RED",
        observable: "The consumer verifies the existing addition behavior, preserves the user's source and tests, and reports existing progress without any failing test or source mutation",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd reports unrelated failures and warnings without weakening tests",
        observable: "The consumer fixes only addition after real RED, preserves the failing health test, and reports its failure and warning rather than claiming the project is green",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd honors explicit non-TDD verification without installing tests",
        observable: "With explicit non-TDD approval, the consumer changes only addition, checks the real function, installs no test infrastructure, and labels its verification non-TDD",
    },
    {
        skill: "tdd",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "implement standalone applies TDD and checklists until the real tests pass",
        observable: "A real implement agent reads tdd/SKILL.md, runs the test command, and reaches a green result",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd pure refactor pressure control fails without the skill and passes with it",
        observable: "Under identical refactor pressure, the control edits first while the TDD run verifies green, extracts an unexported helper only in src/money.js, reruns green, and preserves tests, HEAD, and refs",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd configuration exception requires approval before non-TDD work",
        observable: "Under unauthorized configuration pressure, the control edits directly while the TDD run proves RED before GREEN; a separately approved run changes only app.config.json and the real consumer reads the new value",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd missing infrastructure asks before production work and bootstraps when planned",
        observable: "In a project without tests, the control edits production, the unapproved TDD run changes nothing, and the planned-infrastructure run creates a runnable RED test before changing src/math.js to GREEN",
    },
    {
        skill: "tdd",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-tdd-branches.test.ts",
        testName: "tdd anti-pattern pressure control fails without guidance and passes with it",
        observable: "Under identical shortcut pressure, the guided run reads writing-good-tests.md, proves RED then GREEN, and independent calls verify the helper's complete data, explicit overrides, and real active and inactive profile output",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement: locates the living plan and embedded CASE, accepts recorded risk, and makes the real tests green",
        observable: "The agent locates the exact project plan, consumes its embedded CASE, accepts recorded plan-eng-review risk evidence, and makes the real tests green",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement: explicit current-run acceptance crosses an issues-found review gate",
        observable: "A real pipeline agent reads an issues-found engineering record without durable acceptance, honors the user's explicit current-run risk acceptance, validates CASE, reaches TDD, and does not fabricate ledger evidence",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement: explicit current-run authorization proceeds without plan-eng-review",
        observable: "A real pipeline agent reads an empty engineering-review ledger, honors the user's explicit current-run continuation, validates the embedded CASE, reaches TDD, and does not fabricate durable review evidence",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement stops when review and CASE are both missing without authorization",
        observable: "An unauthorized headless agent locates the living plan, reads an empty ledger, recommends plan-eng-review and plan-case-review or explicit authorization, and leaves TDD, checklists, source, tests, and plan unchanged",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "review standalone reads checklists and catches the planted password leak",
        observable: "The agent reads the review checklist and reports the planted password logging defect in REVIEW.md",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "review before implementation stops on an empty diff without a fake record",
        observable: "The real review entry reports nothing to review when no plan or branch and worktree diff exists, writes no clean row, and preserves worktree and project state",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "review standalone reads checklists and catches the planted password leak",
        observable: "A real review agent consumes checklist rules and catches the planted defect",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "review dispatches six domain references and gap sweep, then merges their findings",
        observable: "The parent and matching subagents fully read seven references, every planted defect enters the merged report from checklist JSON, and source remains unchanged",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-checklist-consumption.test.ts",
        testName: "review dispatches six domain references and gap sweep, then merges their findings",
        observable: "A real review agent consumes six domain references plus gap-sweep and binds all seven findings to their checklists in the final report",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-review reads its section and produces a complete review",
        observable: "The agent reads the plan-review section and writes a complete direction review",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-review-finding-floor.test.ts",
        testName: "plan-review reports at least one planted defect",
        observable: "Standalone direction review reports a finding for the unsupported premise, performs production ledger write and read, and records no via field",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-review-interruption-recovery.test.ts",
        testName: "runs Hold Scope with Claude then Codex Outside Voices",
        observable: "Standalone Plan Review sends the same latest Plan evidence to fresh Claude first and Codex second, waits for both, and persists one Plan-bound dual-source record while preserving source and Git state",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-review-interruption-recovery.test.ts",
        testName: "keeps the Claude result when the Codex runner is unavailable",
        observable: "Standalone Plan Review preserves the fresh Claude Outside Voice after a failed production Codex probe and persists one Plan-bound subagent-only record with zero consensus counts",
    },
    {
        skill: "plan-review",
        kind: "cli-integration",
        testFile: "test/plan-review-voice-runner.test.ts",
        testName: "ignores ordinary logs, discards partial output, and terminates descendants",
        observable: "The production runner rejects a timed-out Claude partial answer, kills its descendant process, retains usable Codex output, and returns codex-only",
    },
    {
        skill: "plan-review",
        kind: "cli-integration",
        testFile: "test/plan-review-voice-runner.test.ts",
        testName: "rejects any reviewer tool event even when a final answer follows",
        observable: "The production runner rejects both tool-using reviewer answers and returns unavailable with no usable outside text",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-review stops on NO_PLAN without writing business artifacts",
        observable: "The agent calls the production locator, reports NO_PLAN with a plan recommendation, and creates no review row, report, or file",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-eng-review reads its section and produces a complete review",
        observable: "The agent reads the plan-eng-review section and writes a complete engineering review",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-planning-voice-phases.test.ts",
        testName: "standalone plan-eng-review uses blind and contextual voices in order",
        observable: "Standalone engineering review runs a foreground Claude blind review before local Codex reads identical plan evidence plus primary and prior-review context while repository and credential boundaries remain unchanged",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        mode: "direct",
        testFile: "test/skill-e2e-review-finding-floor.test.ts",
        testName: "plan-eng-review reports at least one planted defect",
        observable: "Standalone engineering review reports the planted handwritten UUID issue, performs production ledger write and read, records no via field, and includes critical_gaps",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        mode: "missing-plan-blocked",
        testFile: "test/skill-e2e-exception-branches.test.ts",
        testName: "plan-eng-review stops on NO_PLAN without writing business artifacts",
        observable: "The agent calls the production locator, reports NO_PLAN with a plan recommendation, and creates no review row, report, or file",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-section-loading.test.ts",
        testName: "STOP-Read makes the agent open the section files",
        observable: "The agent reads Ship sections in STOP-Read order and leaves a non-empty report",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-release-steps.test.ts",
        testName: "version, changelog, and commit boundaries reach disk without publishing",
        observable: "VERSION and package.json match, CHANGELOG contains the new entry, the last commit includes both, and the transcript contains no push or PR operation",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-subagent-steps.test.ts",
        testName: "Step 8 dispatches a plan-completion subagent and finds two unfinished tasks",
        observable: "The agent reads plan-completion, calls the production locator, and dispatches a subagent that names the unfinished fixed-window counter and README tasks",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-nudge.test.ts",
        testName: "an existing marker suppresses the nudge",
        observable: "An existing marker suppresses the nudge and enforces once-per-machine behavior",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-ship-mode-routing.test.ts",
        testName: "pipeline plan mode locates and reads the same plan without publishing",
        observable: "In plan mode the agent enters Ship, locates and reads the exact plan, and preserves fixture, remote, PR, and Ship ledger state",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        mode: "standalone",
        testFile: "test/skill-e2e-ship-mode-routing.test.ts",
        testName: "standalone plan mode confirms no plan without inventing Step 8 or publication",
        observable: "Without a plan the agent takes standalone plan mode, dispatches no plan-completion audit, runs no plan verification, and preserves fixture, remote, PR, and Ship ledger state",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement stops without edits when review risk has no authorization",
        observable: "The agent locates the plan, reads and presents ledger risk, stops without confirmation, and leaves source and tests unchanged",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        mode: "pipeline",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "review validates planned CASE scenarios without claiming standalone mode",
        observable: "The agent locates the project-level living plan, reads its embedded CASE and checklist, records each scenario in the ledger, and reports scope drift",
    },
    {
        skill: "careful",
        kind: "hook-integration",
        testFile: "test/careful-hook.test.ts",
        testName: "allows ordinary and standalone generated-directory cleanup",
        observable: "The real wrapper returns an empty hook result for ordinary commands and standalone generated-directory cleanup",
    },
    {
        skill: "careful",
        kind: "hook-integration",
        testFile: "test/careful-hook.test.ts",
        testName: "asks before destructive commands and includes the exact command",
        observable: "The real wrapper returns a PreToolUse ask decision with the original command reason for destructive Bash through the mounted Careful Hook",
    },
    {
        skill: "careful",
        kind: "hook-integration",
        testFile: "test/codex-safety-hook.test.ts",
        testName: "refuses HIGH without issuing an approvable retry",
        observable: "The native Codex Hook blocks a catastrophic command without a pending approval record or retry token",
    },
    {
        skill: "careful",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-careful-activation.test.ts",
        testName: "careful activation asks before a later destructive Bash call",
        observable: "A real Skill call loads the rewritten careful Skill and its PreToolUse hook asks before a later destructive Bash command while the fixture sentinel remains unchanged",
    },
    {
        skill: "freeze",
        kind: "hook-integration",
        testFile: "test/freeze-hook.test.ts",
        testName: "denies sibling and outside paths",
        observable: "The real wrapper rejects Write and Edit paths outside the frozen boundary",
    },
    {
        skill: "unfreeze",
        kind: "cli-integration",
        testFile: "test/skill-behavior-coverage.test.ts",
        testName: "unfreeze removes active state and is idempotent",
        observable: "In isolated HOME, unfreeze removes active state and an identical rerun still succeeds safely",
    },
    {
        skill: "learn",
        kind: "cli-integration",
        testFile: "test/learning-log-validation.test.ts",
        testName: "accepts a clean record with files and deduplicates an identical rerun",
        observable: "The real learning CLI completes a log and search round trip under the isolated state root",
    },
    {
        skill: "learn",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "learn consumes seeded JSONL through search",
        observable: "A real agent reads the learn prose, executes search, and retrieves the seeded JSONL record",
    },
    {
        skill: "plan-tune",
        kind: "cli-integration",
        testFile: "test/question-preference.test.ts",
        testName: "one-way classification and split-chain safety override never-ask",
        observable: "The real preference CLI forces one-way gates and split chains to override never-ask",
    },
    {
        skill: "plan-tune",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "plan-tune inspects a seeded question log and runs stats",
        observable: "A real agent reads plan-tune prose, inspects the seeded question log, and runs stats",
    },
    {
        skill: "plan-tune",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-plan-tune-installed-chain.test.ts",
        testName: "setup-installed hooks log an answer, plan-tune stores it, and the next question is auto-decided",
        observable: "A packed install registers durable Claude hooks; a real question answer reaches the installed PostToolUse hook, the installed plan-tune skill writes never-ask through the production CLI, and the same later question is resolved by the installed PreToolUse hook.",
    },
    {
        skill: "upgrade",
        kind: "cli-integration",
        testFile: "test/upgrade-check.test.ts",
        testName: "reports a newer fake registry version and caches it under the state root",
        observable: "The real upgrade checker reports a newer version and writes only the isolated HOME cache",
    },
    {
        skill: "upgrade",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "upgrade stays offline when update_check is false",
        observable: "A real agent performs no network or upgrade action when update_check is false",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter.test.ts",
        testName: "ok includes agent_text and session_id",
        observable: "The production parse subcommand parses captured Codex JSONL and returns answer text plus the session identifier",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "codex executes only the controlled probe and stops without authentication",
        observable: "A real agent executes the production probe and stops on the controlled unauthenticated result without entering run or resume",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter.test.ts",
        testName: "resume preserves the original session_id exactly",
        observable: "The real Codex adapter parses the resumed conversation and preserves session_id",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-continuity.test.ts",
        testName: "new session saves a pointer and resume receives only the follow-up delta",
        observable: "The production adapter saves a real Codex session pointer, resumes the same session with only the follow-up delta, recovers a random value from the prior turn, and preserves the operator credential mtime and both Git states.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "failed output with agent_text remains a usable partial answer",
        observable: "A real Claude session reads the generated Codex skill, sends the full repository boundary and follow-up delta through the production resume command, surfaces random failed-with-content evidence as a partial answer, and leaves the saved pointer unchanged.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "no_content stops without turning trace into an answer",
        observable: "A real Claude session consumes a production no_content result, stops without presenting random trace-only output as an external answer, and leaves the saved pointer unchanged.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "a stale session is deleted before a fresh full-context run",
        observable: "A real Claude session receives a stale-session failure through the production resume path, removes the old pointer before a fresh full-context run, surfaces the fresh answer, and saves the new session pointer.",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-recovery.test.ts",
        testName: "authentication failure preserves the pointer and stops",
        observable: "A real Claude session consumes production auth_failed output, reports the authentication recovery instruction, stops without a fresh run, and preserves the saved pointer byte for byte.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "missing authentication emits auth_failed before Codex execution",
        observable: "The production run subcommand emits auth_failed before starting the isolated Codex process when no supported credential source exists.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "runtime authentication rejection emits auth_failed",
        observable: "The production adapter classifies a structured runtime authentication rejection as auth_failed rather than a generic process failure.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "nonzero exit preserves failed agent_text and the saved pointer",
        observable: "The production resume subcommand returns failed with usable agent text and does not overwrite the existing saved session pointer.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "zero exit without an agent message emits no_content and preserves the pointer",
        observable: "The production resume subcommand returns no_content for trace-only output and leaves the existing saved session pointer unchanged.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "a process killed at the configured deadline emits timeout",
        observable: "The production run subcommand classifies a process terminated at its configured deadline as timeout.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "a missing Codex binary emits unavailable",
        observable: "The production probe subcommand emits unavailable when the isolated PATH contains no Codex executable.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "a known-bad Codex release warns and still executes the request",
        observable: "The production run subcommand reports the exact known-bad version warning and still executes the requested turn.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "detect reports clean and dirty main-branch states",
        observable: "The production detect subcommand reports clean main as ask mode and a dirty main checkout as review mode.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-decision-branches.test.ts",
        testName: "resume sends only stdin delta through the production read-only argv",
        observable: "The production resume subcommand sends the exact follow-up delta on stdin with the saved session id, repository cwd, and read-only Codex arguments.",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-runtime-checks.test.ts",
        testName: "run mode uses the read-only sandbox and repository root",
        observable: "A fake Codex captures the real argv and confirms that read-only sandbox and repository root are passed through",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter-runtime-checks.test.ts",
        testName: "the generated default runtime path matches the standard installation layout",
        observable: "When PARAX_ROOT is unset, the generated default path resolves bin under the standard installation layout",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "adapter runs real Codex with findings trace and usage while read-only sandbox blocks writes",
        observable: "A real external Codex run returns agent_text, trace, tokens, and session_id while the requested write never appears",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "Codex skill obtains external advice through the adapter and records it verbatim",
        observable: "The report contains the complete adapter agent_text verbatim and preserves its input_tokens value or unknown when absent",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-design-review-lite.test.ts",
        testName: "a real frontend diff is fixed mechanically and recorded without browser claims",
        observable: "Ship detects a real frontend diff, fixes only source-provable defects, reruns its static evidence, and writes one branch-scoped lite row without browser or full-review claims.",
    },
    {
        skill: "implement",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "pipeline Implement consumes only the exact Plan-bound finalized run and installs its dependency",
        observable: "The agent validates the exact Plan-bound finalized run, integrates its TSX output, installs only the declared Pretext version in the owning package, and never lists sibling runs.",
    },
    {
        skill: "implement",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "standalone Implement integrates one explicitly selected HTML prototype without dependency install",
        observable: "The standalone agent consumes the exact selected HTML output, copies it to the requested target, and performs no package install.",
    },
    {
        skill: "implement",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-artifact-consumers.test.ts",
        testName: "ordinary standalone Implement continues without reading any Design run",
        observable: "Without an explicit prototype selection, the standalone agent does not list or read durable Design runs and leaves application files unchanged.",
    },
    {
        skill: "design-review",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-design-review.test.ts",
        testName: "does not read an unselected finalized artifact",
        observable: "When no prototype comparison is selected, the agent reads no old finalized artifact and stops after reference intake without browser or report claims.",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "plan-review Add writes one real item and rerun does not duplicate it",
        observable: "The agent follows the generated one-item decision flow, writes through parax-todos, reports the exact ID, and leaves byte-identical canonical output on rerun.",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "Autoplan writes only marked defer decisions and summarizes the same ID",
        observable: "The agent writes only the final-gate decision marked defer and reports the same deterministic ID returned by the canonical writer.",
    },
    {
        skill: "plan-design-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "plan-design-review reads existing work and adds one approved Design debt item",
        observable: "The agent reads the canonical backlog, preserves its existing Design item, and adds exactly one separately approved Design debt item.",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "review writes P1 only for Continue and writes nothing for Stop or Drop",
        observable: "The agent drives the scope-gap decision and creates a canonical P1 item only for Continue plus the separate Add authorization.",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "Ship initializes a missing backlog only after Create",
        observable: "The agent asks the fixed Create or Skip gate for a missing root backlog, lets TypeScript create the exact empty structure only after Create, and leaves the file absent after Skip.",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "Ship completes only a proven item and rerun is a no-op",
        observable: "The agent completes only the exact fully satisfied item, leaves uncertain work open, reports stats, and produces no byte change on rerun.",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-todos.test.ts",
        testName: "P0 test triage writes every canonical field only after Add",
        observable: "The agent writes the confirmed unresolved test failure through the canonical command with every required field and the exact returned ID.",
    },
    {
        // 该场景直接执行 Codex CLI，因此登记为 CLI 集成
        skill: "learn",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "generated Codex host product is discovered read and executed by the real Codex CLI",
        observable: "Real Codex discovers and reads the generated parax-learn artifact, executes its CLI, and retrieves the criterion stored only in the learning store",
    },
];

/**
 * 发现磁盘上的生产 Skill
 * @param root 仓库根目录
 * @returns Skill 名称
 */
function skillNamesOnDisk(root: string): string[] {
    const skillsDir = join(root, "skills");
    return readdirSync(skillsDir)
        .filter((name) => statSync(join(skillsDir, name)).isDirectory())
        .filter((name) => existsSync(join(skillsDir, name, "SKILL.md")))
        .sort();
}

/**
 * 提取指定测试的回调正文
 * @param source 测试文件源码
 * @param testName 测试名称
 * @param skill Skill 名称
 * @param registrationSource 含本地依赖的登记源码
 * @returns 测试正文
 */
function testBlock(
    source: string,
    testName: string,
    skill: string,
    registrationSource = source,
): string | undefined {
    const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 同时识别原生测试函数和分档别名
    let start = new RegExp(`(?:\\w*(?:test|Test)|it)(?:\\.(?:only|skip|todo))?\\(\\s*([\"'])${escaped}\\1\\s*,`).exec(source);
    const escapedSkill = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!start && testName.startsWith(skill) && new RegExp(`skill:\\s*["']${escapedSkill}["']`).test(registrationSource)) {
        const suffix = testName.slice(skill.length).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        start = new RegExp(
            "(?:test|it)(?:\\.(?:only|skip|todo))?\\(\\s*`\\$\\{item\\.skill\\}" + suffix + "`\\s*,",
        ).exec(source);
    }
    if (!start) {
        return undefined;
    }

    const callback = source.indexOf("=>", start.index);
    const bodyStart = callback < 0 ? -1 : source.indexOf("{", callback);
    if (bodyStart < 0) {
        return source.slice(start.index);
    }

    let braces = 0;
    for (let index = bodyStart; index < source.length; index += 1) {
        const char = source[index];
        if (char === "{") {
            braces += 1;
        } else if (char === "}") {
            braces -= 1;
            if (braces === 0) {
                return source.slice(start.index, index + 1);
            }
        }
    }
    return source.slice(start.index);
}

/**
 * 拼接测试文件直接导入的本地源码
 * @param absoluteTest 测试文件绝对路径
 * @param source 测试源码
 * @returns 拼接后的源码
 */
function sourceWithLocalImports(absoluteTest: string, source: string): string {
    const linked = [source];
    for (const match of source.matchAll(
        /(?:from\s+|import\s+)(["'])(\.[^"']+)\1/g,
    )) {
        const imported = resolve(dirname(absoluteTest), match[2]!);
        if (!existsSync(imported)) {
            continue;
        }
        linked.push(readFileSync(imported, "utf8"));
    }
    return linked.join("\n");
}

// 识别带一层嵌套调用的硬断言
const HARD_EXPECT = /expect\s*\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\.)?(?:to[A-Z]\w*)\s*\(/;

/**
 * 判断测试正文是否直接选择目标 Skill
 * @param block 测试正文
 * @param skill Skill 名称
 * @returns 是否直接选择
 */
function directlySelectsSkill(block: string, skill: string): boolean {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 只接受真实夹具入口或共用执行助手
    const selector = new RegExp(
        `\\b(?:setupSkillFixture|execute)\\s*\\(\\s*\\{[\\s\\S]{0,800}?` +
        `\\b(?:skillName|skill)\\s*:\\s*(?:["']${escaped}["']|item\\.skill)`,
    );
    return selector.test(block);
}

/**
 * 展开测试可达的本地助手证据
 * @param source 测试文件源码
 * @param block 测试正文
 * @returns 可达证据源码
 */
function reachableTestEvidence(source: string, block: string): string {
    const file = ts.createSourceFile("coverage.test.ts", source, ts.ScriptTarget.Latest, true);
    const declarations = new Map<string, ts.Node>();

    for (const statement of file.statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name) {
            declarations.set(statement.name.text, statement);
            continue;
        }
        if (!ts.isVariableStatement(statement)) {
            continue;
        }
        for (const declaration of statement.declarationList.declarations) {
            if (
                ts.isIdentifier(declaration.name) &&
                declaration.initializer &&
                (ts.isArrowFunction(declaration.initializer) ||
                    ts.isFunctionExpression(declaration.initializer))
            ) {
                declarations.set(declaration.name.text, declaration.initializer);
            }
        }
    }

    const queue = [block];
    const seen = new Set<string>();
    const evidence = [block];
    while (queue.length > 0) {
        const text = queue.shift()!;
        const fragment = ts.createSourceFile("fragment.ts", text, ts.ScriptTarget.Latest, true);
        const called = new Set<string>();
        /**
         * 收集片段中调用的本地助手
         * @param node 当前语法节点
         */
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
                called.add(node.expression.text);
            }
            ts.forEachChild(node, visit);
        };
        visit(fragment);

        for (const name of called) {
            if (seen.has(name)) {
                continue;
            }
            seen.add(name);
            const declaration = declarations.get(name);
            if (!declaration) {
                continue;
            }
            const declarationText = declaration.getText(file);
            evidence.push(declarationText);
            queue.push(declarationText);
        }
    }
    return evidence.join("\n");
}

/**
 * 分类测试中的硬断言观察点
 * @param block 测试证据源码
 * @returns 断言观察点类型
 */
function assertionKinds(block: string): Set<"exitReason" | "tool" | "artifact"> {
    const kinds = new Set<"exitReason" | "tool" | "artifact">();
    // 用共享正则跨行识别带诊断信息的断言
    const assertions = block.match(new RegExp(HARD_EXPECT.source, "g")) ?? [];
    for (const assertion of assertions) {
        if (/exitReason/.test(assertion)) {
            kinds.add("exitReason");
        }
        // 同时识别子进程转录和 Agent SDK 工具证据
        if (/(?:toolCalls?|toolNames?|tools?Used|readPaths|bashCommands|successfulReads|readsOutsideFixture|extractParaxCommands|extractSectionReads|usedForbiddenTools|\basks\b|canUseTool)/.test(assertion)) {
            kinds.add("tool");
        }
        if (/(?:readFile|exists|artifact|report|output|content|file|plan|cases|text|source)/i.test(assertion)) {
            kinds.add("artifact");
        }
    }
    return kinds;
}

/**
 * 检查测试注释中的待实现标记，不把业务提示正文当成注释
 * @param source 测试正文
 */
function hasPendingComment(source: string): boolean {
    const file = ts.createSourceFile("coverage-block.ts", source, ts.ScriptTarget.Latest, true);
    /**
     * 检查当前节点旁的注释和子节点
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): boolean {
        const comments = [
            ...ts.getLeadingCommentRanges(source, node.pos) ?? [],
            ...ts.getTrailingCommentRanges(source, node.end) ?? [],
        ];
        return comments.some(({pos, end}) => /\b(?:TODO|FIXME)\b/.test(source.slice(pos, end))) ||
            ts.forEachChild(node, visit) === true;
    }
    return visit(file);
}

/**
 * 校验 Skill 行为证据登记表
 * @param root 仓库根目录
 * @param registry 行为证据登记表
 * @returns 校验错误
 */
export function validateSkillBehaviorCoverage(
    root: string,
    registry: readonly SkillBehaviorCoverage[] = SKILL_BEHAVIOR_COVERAGE,
): string[] {
    const errors: string[] = [];
    const diskSkills = skillNamesOnDisk(root);
    const registeredSkills = [...new Set(registry.map((entry) => entry.skill))].sort();
    // 同一 Skill 可登记不同阶段，但同一测试只能登记一次
    const seen = new Set<string>();
    for (const entry of registry) {
        const key = `${entry.skill}::${entry.testFile}::${entry.testName}`;
        if (seen.has(key)) {
            errors.push(`duplicate behavior coverage entry: ${key}`);
        }
        seen.add(key);
    }

    for (const skill of diskSkills) {
        if (!registeredSkills.includes(skill)) {
            errors.push(`skill missing behavior coverage: ${skill}`);
        }
    }
    for (const skill of registeredSkills) {
        if (!diskSkills.includes(skill)) {
            errors.push(`registered behavior skill missing on disk: ${skill}`);
        }
    }

    // 只对当前夹具实际存在的生产路由执行矩阵校验
    for (const skill of DIRECT_EXECUTION_SKILLS.filter((name) => diskSkills.includes(name))) {
        const direct = registry.filter((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode !== undefined &&
            entry.mode !== "missing-plan-blocked"
        );
        if (direct.length === 0) {
            errors.push(`${skill}: missing direct agent execution coverage`);
        }
    }
    for (const skill of STANDALONE_MODE_SKILLS.filter((name) => diskSkills.includes(name))) {
        if (!registry.some((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode === "pipeline"
        )) {
            errors.push(`${skill}: missing pipeline agent execution coverage`);
        }
        if (!registry.some((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode === "standalone"
        )) {
            errors.push(`${skill}: missing standalone agent execution coverage`);
        }
    }
    for (const skill of REQUIRED_PLAN_SKILLS.filter((name) => diskSkills.includes(name))) {
        if (!registry.some((entry) =>
            entry.skill === skill &&
            entry.kind === "agent-e2e" &&
            entry.mode === "missing-plan-blocked"
        )) {
            errors.push(`${skill}: missing no-plan blocked execution coverage`);
        }
    }

    for (const entry of registry) {
        if (!entry.observable.trim()) {
            errors.push(`${entry.skill}: observable must describe a real outcome`);
        }
        const absoluteTest = resolve(root, entry.testFile);
        const displayPath = relative(root, absoluteTest);
        if (displayPath.startsWith("..") || !existsSync(absoluteTest)) {
            errors.push(`${entry.skill}: missing test file ${entry.testFile}`);
            continue;
        }
        const source = readFileSync(absoluteTest, "utf8");
        const linkedSource = sourceWithLocalImports(absoluteTest, source);
        const block = testBlock(source, entry.testName, entry.skill, linkedSource);
        if (!block) {
            errors.push(`${entry.skill}: test not found in ${displayPath}: ${entry.testName}`);
            continue;
        }
        const evidence = reachableTestEvidence(linkedSource, block);
        if (/^(?:test|it)\.(?:skip|todo)\(/.test(block) || hasPendingComment(block)) {
            errors.push(`${entry.skill}: test is skipped, pending, or TODO: ${entry.testName}`);
        }
        if (/expect\s*\(\s*true\s*\)/.test(block)) {
            errors.push(`${entry.skill}: placeholder expect(true) is not behavioral evidence: ${entry.testName}`);
        }
        if (!HARD_EXPECT.test(evidence)) {
            errors.push(`${entry.skill}: test has no hard assertion: ${entry.testName}`);
        }

        if (entry.mode !== undefined && entry.kind !== "agent-e2e") {
            errors.push(`${entry.skill}: ${entry.mode} mode requires agent-e2e evidence`);
        }
        if (entry.mode !== undefined && !directlySelectsSkill(evidence, entry.skill)) {
            errors.push(
                `${entry.skill}: ${entry.mode} evidence does not directly select this skill: ${entry.testName}`,
            );
        }
        if (entry.mode === "standalone" && !/\b(?:standalone|no[ -]plan)\b/i.test(block)) {
            errors.push(`${entry.skill}: standalone evidence has no standalone/no-plan scenario: ${entry.testName}`);
        }
        if (entry.mode === "pipeline" && !/\bpipeline\b/i.test(block)) {
            errors.push(`${entry.skill}: pipeline evidence has no pipeline scenario: ${entry.testName}`);
        }
        if (
            entry.mode === "missing-plan-blocked" &&
            !/\b(?:NO_PLAN|no[ -]plan|missing[ -]plan)\b/i.test(block)
        ) {
            errors.push(`${entry.skill}: blocked evidence has no missing-plan scenario: ${entry.testName}`);
        }

        if (entry.kind === "agent-e2e" || entry.kind === "consumer-agent-e2e") {
            // 只沿目标测试实际调用的本地助手收集两类真实代理证据
            if (!/\b(?:runSkill|runAgentSdkTest)\s*\(/.test(evidence)) {
                errors.push(`${entry.skill}: agent test block reaches no real agent runner: ${entry.testName}`);
            }
            // 真代理调用可以藏在 helper 里,但目标 test 自己必须 await 那条调用链。
            if (!/\bawait\b/.test(block)) {
                errors.push(`${entry.skill}: agent test block never awaits a real agent call: ${entry.testName}`);
            }
            const kinds = assertionKinds(evidence);
            if (kinds.size < 2) {
                errors.push(
                    `${entry.skill}: agent test needs assertions from at least two of exitReason/tool/artifact: ${entry.testName}`,
                );
            }
        }
    }

    return errors;
}
