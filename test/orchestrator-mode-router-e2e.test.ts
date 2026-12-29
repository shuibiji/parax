/**
 * @fileoverview 用隔离仓库、受管命令和真实产物验证四档交付、审批与熔断
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {setMaxConcurrency} from "../lib/config/settings";
import {ensureProject, withParaxDb, withTransaction, withParaxDbReadOnly, type JobRow, type JobRunRow} from "../lib/db";
import {appendEvent, createDecision} from "../lib/services/decision-log";
import {
    claimJobForRun, createJobBatch, finishJobRun, markJobRunRunning, readBatchSnapshot, replaceJobSummary, transitionJobStatus,
} from "../lib/orchestrator/runtime-store";
import {readPlanRow, readStoredPlan, replaceApprovedDesignDirection, replaceApprovedMockups, replaceImplementationTasks} from "../lib/services/plan";
import {seedCase, seedPlan} from "./helpers/artifact-handoff";

const root = join(import.meta.dir, "..");
const key = "app--feature-plan-20261010-123000.md";
const ref = `parax-plan://app/${key}`;
const url = "https://example.test/app/pull/7";
const prompt = "Keep exact search results first";
const phases: JobRow["skill_name"][] = ["plan-review", "plan-case-review", "plan-eng-review"];
const delivery: JobRow["skill_name"][] = ["implement", "review", "qa", "ship"];
const body = "# Plan: Search\n\n## Implementation Tasks\n\n_No tasks_\n\n## PARAX REVIEW REPORT\n\n| Plan Eng Review | clean |\n";
const scoped = body.replace("## Implementation Tasks", "## Non-goals\nNo API changes\n\n## Success Criteria\nExact matches first\n\n## Implementation Tasks");
const sample = "### S1: Search\nGiven a book exists\nWhen I search by title\nThen the book is listed\n";
let home: string;
let repo: string;
let state: string;
let env: NodeJS.ProcessEnv;

/**
 * 模拟宿主和平台命令，方案、阶段、单测、QA 和账本走正式读写接口
 */
function agent() {
    return `#!${process.execPath}
import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {basename} from 'node:path';
import {withParaxDbReadOnly} from '${root}/lib/db';
import {createQaRun, recordQaExecution, finalizeQaRun} from '${root}/lib/services/qa';
const {HOME:h, PARAX_STATE_ROOT:stateRoot, SCENARIO:scenario}=process.env;
const git = (...args) => execFileSync('git',args,{encoding:'utf8',stdio:'pipe'}).trim();
const commit=git('rev-parse','HEAD');
const emit = v => console.log(JSON.stringify(v));
if (basename(process.argv[1])==='gh') {
    if (scenario==='empty-platform' && !existsSync(h+'/pr')) {
        emit([]);
        process.exit(0);
    }
    const body=readFileSync(h+'/pr','utf8');
    emit([{headRefName:git('branch','--show-current'),baseRefName:'main',headRefOid:commit,isCrossRepository:false,title:'Search',body,url:'${url}'}]);
    process.exit(0);
}
const request=await Bun.stdin.text();
const input=JSON.parse(request.split('\\n')[0]);
const {skill, plan, assignment, receiptPath}=input;
const config=assignment.startsWith('{') ? JSON.parse(assignment) : {};
appendFileSync(h+'/calls', JSON.stringify({skill,config,verification:input.verification,args:process.argv.slice(2)})+'\\n');
const save = data => writeFileSync(receiptPath,JSON.stringify(data));
const writer = (name,args,v) => execFileSync(process.execPath,['${root}/bin/parax-'+name+'.ts',...args],{input:JSON.stringify(v),stdio:'pipe'});
const decide={type:'decision',reason:'Use the existing search index'};
const failure={type:'repair_failed',caseKey:'S1',failureKind:'Exact match',title:'Search',patch:'one.patch',failureLog:'one.log'};
if (input.taskKey==='T2') {
    while (!withParaxDbReadOnly(stateRoot,db=>db.query("SELECT 1 FROM parax_jobs WHERE workflow_mode='auto' AND status='gate_pending'").get())) {
        await Bun.sleep(10);
    }
    if (scenario==='lost-worker' || scenario==='damaged-receipt') {
        process.exit(1);
    }
    save({events:[scenario==='late-failure' ? failure : {type:'hard_stop',reason:'missing_permission'}]});
    emit({type:'result',subtype:'success',session_id:'second',result:'Stopped'});
    process.exit(0);
}
if (input.taskKey==='T1') {
    if (scenario==='offline') {
        console.error('network_error');
        process.exit(1);
    }
    if (scenario==='stop-writer') {
        save({events:[{type:'hard_stop',reason:'missing_permission'}]});
        writeFileSync(h+'/writer-live',process.env.PARAX_SUPERVISED_JOB_ID);
        await Bun.sleep(15000);
    }
    if (receiptPath) {
        writeFileSync(h+'/worker', request);
        const {mkdirSync}=await import('node:fs');
        mkdirSync('src');
        writeFileSync('src/search','Search');
        writeFileSync('src/search.test.ts', 'import {test,expect} from "bun:test"; test("title", async () => expect(await Bun.file("src/search").text()).toBe("Search"));');
        execFileSync(input.unit[0],input.unit.slice(1),{stdio:'pipe'});
        git('add','--','src/search','src/search.test.ts');
        git('commit','-qm','Search');
        const event = JSON.parse(process.env.WORKER_EVENT);
        const verificationSummary = event.type==='decision' && scenario!=='missing-summary'
            ? '  Title search passed. Author search excluded. No remaining checks.  ' : undefined;
        save({events:[event],verificationSummary});
    }
    emit({type:'result',subtype:'success',session_id:'worker',result:'Reviewed search'});
    process.exit(0);
}
if (scenario==='unpublished') {
    save({planPath:'${ref}',events:JSON.parse(process.env.PLAN_EVENTS ?? '[]')});
    console.error('network_error');
    process.exit(1);
}
if (scenario==='malformed') {
    writeFileSync(receiptPath,'{');
    process.exit(7);
}
if (scenario==='resume-offline' && input.reviewLog) {
    console.error('network_error');
    process.exit(1);
}
if (skill===process.env.UNPUBLISHED) {
    save({events:JSON.parse(process.env.UNPUBLISHED_EVENTS ?? '[]')});
} else if (skill===process.env.GATED_REWORK) {
    save({gate:'Approve rework',events:[{type:'cross_stage_rework'}]});
} else if (skill==='implement' && scenario==='wrong-plan') {
    save({planPath:plan.replace('123000','123001'),events:[{type:'hard_stop',reason:'missing_permission'}]});
} else if (skill==='implement' && scenario==='missing-draft') {
    save({checkpoint:{kind:'gate',draftPath:h+'/absent'},events:[failure]});
} else if (scenario==='repeat-proposal' && input.reviewLog && readFileSync(h+'/calls','utf8').trim().split('\\n').length===2) {
    save({reviewPath:h+'/calls',events:[{type:'outside_review',proposal:{exclusions:[]}}]});
} else if (scenario==='repeat-review') {
    const called = readFileSync(h+'/calls','utf8').trim().split('\\n').length;
    save({reviewPath:h+'/calls',events:called===1 ? [] : [failure]});
} else if (scenario==='review-breaker') {
    save({reviewPath:input.reviewLog ? undefined : h+'/calls',events:[failure]});
} else if (scenario==='wait-review' || scenario==='resume-offline') {
    const {withParaxDb, withTransaction}=await import('${root}/lib/db');
    const {setMaxConcurrency}=await import('${root}/lib/config/settings');
    withParaxDb(stateRoot,db=>withTransaction(db, setMaxConcurrency(1)));
    save({reviewPath:h+'/calls',events:process.env.STOP_EVENT ? [JSON.parse(process.env.STOP_EVENT)] : [failure]});
} else if (skill==='plan') {
    const {seedPlan,seedCase}=await import('${root}/test/helpers/artifact-handoff.ts');
    const project=stateRoot+'/projects/app';
    if (!input.reviewLog) {
        seedPlan(project,'${key}',${JSON.stringify(scoped)},'feature');
        seedCase(project,'${ref}',${JSON.stringify(sample)});
    }
    if (scenario==='failed-proposal' && !input.reviewLog) {
        save({planPath:'${ref}',reviewPath:h+'/calls',events:[{...decide,proposal:{exclusions:['No API changes']}}]});
        process.exit(1);
    }
    if (scenario==='plan-retry') {
        save({planPath:'${ref}',change:{ui:false},events:[failure]});
        console.error('HTTP 503');
        process.exit(1);
    }
    const events = process.env.PLAN_EVENTS && !input.reviewLog ? JSON.parse(process.env.PLAN_EVENTS) : [decide];
    save({planPath:'${ref}',reviewPath:(scenario==='plan-proposal' || scenario==='repeat-proposal') && !input.reviewLog ? h+'/calls' : undefined,change:JSON.parse(process.env.CHANGE),assumptions:['Use case-sensitive search'],events:scenario==='revise' ? [{type:'plan_revision',gateVersion:1}] : events});
} else if (skill.startsWith('plan-')) {
    if (skill==='plan-design-review' && scenario==='clear-mockups') {
        const {readStoredPlan,replaceApprovedMockups}=await import('${root}/lib/services/plan');
        const {seedPlan}=await import('${root}/test/helpers/artifact-handoff.ts');
        const revised=replaceApprovedMockups(readStoredPlan(stateRoot,plan).body,{mockups:[]});
        seedPlan(stateRoot+'/projects/app','${key}',revised,'feature');
        save({ui:false});
        if (process.env.INTERRUPT_DESIGN) {
            process.exit(1);
        }
    } else if (skill==='plan-design-review' && scenario==='no-ui') {
        save({ui:false,events:JSON.parse(process.env.DESIGN_EVENTS ?? '[]')});
    } else if (process.env.STOP_EVENT) {
        save({gate:'Return to user',events:[JSON.parse(process.env.STOP_EVENT)]});
    } else {
        if (scenario==='drop' || scenario==='redirect' || process.env.REVIEW_BODY) {
            const {seedPlan}=await import('${root}/test/helpers/artifact-handoff.ts');
            const replacement = scenario==='drop' ? ${JSON.stringify(body)} : ${JSON.stringify(scoped.replace("Search", "Publish ads"))};
            seedPlan(stateRoot+'/projects/app','${key}',process.env.REVIEW_BODY ?? replacement,'feature');
        }
        if (skill===process.env.OMIT && scenario==='revise-tasks') {
            const {seedPlan}=await import('${root}/test/helpers/artifact-handoff.ts');
            seedPlan(stateRoot+'/projects/app','${key}',${JSON.stringify(body.replace('_No tasks_', '_No new tasks from plan-case-review._'))},'feature');
        }
        const paused=scenario==='phase-interrupted' && skill==='plan-case-review';
        if (paused && !input.checkpoint) {
            const {readStoredPlan}=await import('${root}/lib/services/plan');
            const {seedPlan}=await import('${root}/test/helpers/artifact-handoff.ts');
            const revised=readStoredPlan(stateRoot,plan).body.replace('_No tasks_', '_No new tasks from plan-case-review._');
            seedPlan(stateRoot+'/projects/app','${key}',revised,'feature');
        }
        let point=paused && input.checkpoint;
        if (!point) {
            writer('phase-tasks',['publish',skill,plan,plan]);
            point=withParaxDbReadOnly(stateRoot,db=>db.query('SELECT plan_id AS planId,run_id AS runId FROM parax_phase_tasks WHERE phase=? ORDER BY rowid DESC').get(skill));
        }
        if (paused && !input.checkpoint) {
            save({checkpoint:{kind:'phase',phase:skill,...point}});
            process.exit(1);
        }
        const read=JSON.parse(writer('phase-tasks',['read',point.runId]).toString());
        point.readBack=read.path===point.runId && read.metadata.phase===skill && read.metadata.plan==='${key}';
        if (skill==='plan-case-review') {
            point.publicationCommit=commit;
        }
        const open=skill==='plan-eng-review' && (scenario==='open' || scenario==='open-ui') ? 1 : 0;
        const details={
            'plan-review':{mode:'HOLD_SCOPE',critical_gaps:0,scope_proposed:0,scope_accepted:0,scope_deferred:0},
            'plan-design-review':{visual_status:'pass'},
            'plan-eng-review':{mode:'FULL_REVIEW',critical_gaps:0},
        };
        if (skill!==process.env.OMIT) {
            writer('review-log',['write'],{type:skill,via:'autoplan',status:open ? 'issues_open' : 'clean',plan:'${key}',unresolved:open,issues_found:open,...details[skill]});
        }
        if (skill==='plan-eng-review' && scenario==='queue-implement') {
            const {withParaxDb,ensureProject, withTransaction}=await import('${root}/lib/db');
            const {setMaxConcurrency}=await import('${root}/lib/config/settings');
            const {claimJobForRun,createJobBatch}=await import('${root}/lib/orchestrator/runtime-store');
            withParaxDb(stateRoot,db=>{
                const [other]=createJobBatch(db,{project_id:ensureProject(db,{slug:'other'}).id,workflow_mode:'standard',
                    jobs:[{skill_name:'review',execution_mode:'worker_readonly',agent_code:'codex',assignment:'Check'}]});
                withTransaction(db, setMaxConcurrency(2));
                claimJobForRun(db,other.id,'queued','step','codex');
                withTransaction(db, setMaxConcurrency(1));
            });
        }
        const noUi=skill==='plan-review' && !['no-ui','open-ui','design-checkpoint'].includes(scenario)
            || skill==='plan-design-review' && scenario==='design-checkpoint';
        save({checkpoint:{kind:'phase',phase:skill,...point},ui:noUi ? false : undefined,events:skill==='plan-review' ? [decide] : []});
    }
} else if (skill==='implement') {
    const checkpoint={kind:'implement',label:'unit',command:'bun test feature.test.ts'};
    if (scenario==='hold') {
        save({checkpoint});
        writeFileSync(h+'/live',process.env.PARAX_SUPERVISED_JOB_ID);
        await Bun.sleep(20000);
    }
    if (scenario?.startsWith('recover') && !input.handoff) {
        const events = scenario==='recover-gate' ? [{type:'plan_revision',gateVersion:1},{type:'hard_stop',reason:'missing_permission'}] : [];
        save({checkpoint,events:scenario==='recover-repair' ? [failure] : events});
        console.error('HTTP 503');
        process.exit(1);
    }
    if (scenario==='offline') {
        save({checkpoint,events:[failure]});
        console.error('network_error');
        process.exit(1);
    }
    const switching = (scenario==='switch' || scenario==='switch-repair') && git('branch','--show-current')==='feature';
    if (switching) {
        const {createDecision,appendEvent}=await import('${root}/lib/services/decision-log');
        appendEvent(stateRoot,'app',createDecision({decision:'Switch to topic',source:'user',scope:'branch',branch:'feature',session:input.jobId},{}));
        git('switch','-qc','topic');
        git('-C',h+'/origin.git','branch','topic',commit);
    }
    if (scenario==='tested-dirty') {
        writeFileSync('feature.test.ts',readFileSync('feature.test.ts','utf8').replace('startsWith("S")','startsWith("Sea")'));
        writeFileSync(h+'/tested',git('diff','--binary','HEAD')+'\\n');
    }
    writer('evidence',['run','--label','unit','--','bun','test','feature.test.ts']);
    const verificationSummary = 'Feature tests passed; title matching covered.';
    if (scenario==='tested-dirty') {
        save({checkpoint,verificationSummary,testedPatch:h+'/tested'});
    } else if (scenario==='missing-summary') {
        save({checkpoint});
    } else if (scenario==='blank-summary') {
        save({checkpoint,verificationSummary:'   '});
    } else if (scenario==='tested-repair') {
        save({checkpoint,events:[failure]});
        console.error('HTTP 503');
        process.exit(1);
    } else if (scenario==='switch-repair' && switching) {
        save({checkpoint,events:[failure]});
    } else if (scenario==='revision-repair') {
        save({checkpoint,events:[{type:'plan_revision',gateVersion:1},failure]});
    } else if (scenario==='implement-revision') {
        save({checkpoint,verificationSummary,assumptions:['Use the tested tree'],events:[{type:'plan_revision',gateVersion:1}]});
    } else if (scenario==='recover-stop') {
        save({checkpoint,events:[{type:'hard_stop',reason:'missing_permission'}]});
    } else if (scenario==='again') {
        save({checkpoint,events:[{...failure,failureKind:'exact-match',title:'Renamed',patch:'two.patch',failureLog:'two.log'}]});
    } else {
        save({checkpoint,verificationSummary,events:[]});
    }
} else if (skill==='review' && scenario==='review-decision' && !input.reviewLog) {
    save({reviewPath:h+'/calls',events:[{type:'decision',reason:'Check exact titles first',proposal:process.env.PROPOSAL ? {goals:['${prompt}']} : undefined}]});
} else if (skill==='review') {
    writer('review-log',['write'],{type:'review',status:'clean',plan:'${key}',issues_found:0,critical:0,informational:0,quality_score:10});
    const twice=scenario==='twice' && withParaxDbReadOnly(stateRoot,db=>db.query("SELECT count(*) AS n FROM parax_jobs WHERE skill_name='review'").get().n)<=2;
    const events = scenario==='bounce' || twice ? [{type:'cross_stage_rework'}] : [];
    save({events:process.env.REVIEW_EVENTS ? JSON.parse(process.env.REVIEW_EVENTS) : events});
    if (scenario==='failed-rework') {
        console.error('HTTP 503');
        process.exit(1);
    }
} else if (skill==='ship' && input.qa?.action==='reuse') {
    const notes = {assumptions:['Existing branch is ready'],events:[{type:'decision',reason:'Keep the PR title'}]};
    let header = config.prHeader || '';
    if (['before-body','prepared-body','pending-update','push','commit'].includes(scenario)) {
        const update = scenario==='pending-update';
        if (update) {
            writeFileSync(h+'/pr','Old body');
        }
        const kind = scenario==='push' || scenario==='commit' ? scenario : 'pr';
        save({checkpoint:{kind,commit,remote:'origin',pendingUpdate:update || undefined,url:update ? '${url}' : undefined},
            platform:'github',title:'Search',base:'main',body:scenario==='before-body' ? undefined : header+'Search',docsDone:true,targetRevision:'v1',
            ledger:{qa_run_id:input.qa.runId},events:[{type:'plan_revision',gateVersion:1}]});
        emit({type:'result',subtype:'success',session_id:'session',result:'Saved'});
        process.exit(0);
    }
    if (scenario==='ship-revise') {
        save({...notes,events:[{type:'plan_revision',gateVersion:1},...notes.events]});
        emit({type:'result',subtype:'success',session_id:'session',result:'Saved'});
        process.exit(0);
    }
    if (scenario==='ship-drift') {
        notes.events[0].proposal = {goals:['Publish ads']};
    }
    if (scenario==='ship-notes' || scenario==='ship-drift') {
        save(notes);
        const generated = Bun.spawnSync([...config.prHeaderCommand,receiptPath]);
        if (generated.exitCode!==0) {
            emit({type:'result',subtype:'success',session_id:'session',result:'Stopped'});
            process.exit(0);
        }
        header = generated.stdout.toString();
    }
    const body=header+'## Summary\\nSearch';
    writeFileSync(h+'/pr',body);
    const extra = scenario==='ship-notes' || scenario==='ship-drift' || scenario?.startsWith('stale-header') ? notes : {};
    if (scenario==='old-proposal') {
        extra.events=[{type:'outside_review',proposal:{...config.anchor,gateVersion:1}}];
    }
    if (scenario==='auto-ship-drift') {
        extra.events=[{...decide,proposal:{goals:['Publish ads']}}];
    }
    if (scenario==='ship-stop') {
        extra.events=[{type:'plan_revision',gateVersion:1},{type:'hard_stop',reason:'missing_permission'}];
    }
    const kind = scenario==='stale-header-push-503' ? 'push' : 'pr';
    save({...extra,checkpoint:{kind,commit,remote:'origin'},platform:'github',title:'Search',base:'main',body,targetRevision:'v1',
        ledger:{coverage_pct:-1,plan_items_total:0,plan_items_done:0,version:'none',verification_result:'skipped',qa_run_id:input.qa.runId}});
    if (scenario?.endsWith('-503')) {
        console.error('HTTP 503');
        process.exit(1);
    }
} else {
    const {run,runDir}=createQaRun({stateRoot,slug:'app',owner:skill,plan:{path:plan,basename:'${key}'},
        caseEvidence:{status:'VALID',path:'parax-case://app/${key}'},designEvidence:{paths:[]},source:{commit,dirty:false,targetRevision:'v1'},
        requestedTarget:'Search',scopeLabels:['search'],baselineRunId:null});
    recordQaExecution(runDir,{id:'test',kind:'command',scope:'search',required:true,terminal:true,status:'PASS',startedAt:run.createdAt,
        finishedAt:run.createdAt,exitCode:0,unverifiedReason:null,evidence:[],assertions:[{name:'match',passed:true,expected:'1',actual:'1'}]},false);
    const stagedReportPath=h+'/qa.md';
    writeFileSync(stagedReportPath,['# QA Report','## Run Identity',run.runId,'## Requested Behavior and Scope','Search',
        '## Scenario Coverage','S1','## Executions','test','## Findings','None','## Fixes and Regression','None',
        '## Deferred Work','None','## Final Status','PASS',''].join('\\n'));
    finalizeQaRun(runDir,{stagedReportPath,endCommit:commit,endDirty:false});
    save({checkpoint:{kind:'qa',runId:run.runId},targetRevision:'v1',
        events:skill==='ship' && scenario==='ship-qa-revision' ? [{type:'plan_revision',gateVersion:1}] : []});
}
emit({type:'result',subtype:'success',session_id:'session',result:'Saved'});`;
}

/**
 * 在独立检出目录运行正式命令
 * @param command 可执行文件
 * @param args 参数列表
 */
function exec(command: string, ...args: string[]) {
    return execFileSync(command, args, {cwd: repo, env, stdio: "pipe", encoding: "utf8"}).trim();
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "p"));
    repo = join(home, "repo");
    state = join(home, "state");
    env = {HOME: home, TMPDIR: home, PATH: `${home}${delimiter}${process.env.PATH}`, PARAX_PROJECT_SLUG: "app", PARAX_STATE_ROOT: state};
    mkdirSync(repo);
    exec("git", "init", "-q", "-b", "feature");
    writeFileSync(join(repo, "feature.test.ts"), 'import {test,expect} from "bun:test"; test("match",()=>expect("Search".startsWith("S")).toBeTrue());');
    exec("git", "add", "feature.test.ts");
    exec("git", "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "Initial");
    exec("git", "clone", "--bare", "-q", repo, join(home, "origin.git"));
    exec("git", "remote", "add", "origin", join(home, "origin.git"));
    for (const name of ["claude", "gh"]) {
        writeFileSync(join(home, name), agent(), {mode: 0o755});
    }
});

afterEach(() => {
    rmSync(home, {recursive: true});
});

/**
 * 从公共入口读取实际调用、任务状态和批首关口
 * @param code 预期退出码
 * @param args 本次请求
 */
function run(code: number, ...args: string[]) {
    const child = Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), ...args], {env, cwd: repo, timeout: 15000});
    const data = JSON.parse(child.stdout.toString() || "{}") as {jobs: JobRow[]; runs: JobRunRow[]; active: number};
    if (child.exitCode !== code) {
        const last = JSON.parse(data.jobs?.at(-1)?.result_summary_json ?? "{}");
        const log = last.stderrPath ? readFileSync(last.stderrPath, "utf8") : "";
        throw new Error(`${args}: expected ${code}, got ${child.exitCode}: ${child.stderr} ${data.jobs?.map(j => JSON.parse(j.result_summary_json!).reason)} ${log}`);
    }
    const first = data.jobs[0]!;
    return {...data, first, summary: JSON.parse(first.result_summary_json!)};
}

/**
 * 核对自动档父批只向本项目返回任务、调用和日志尾部
 * @param batch 已执行的自动档批次
 */
function checkBatchStatus({jobs, runs, active}: ReturnType<typeof run>) {
    const args = [join(root, "bin/parax.ts"), "status", "--batch", jobs[0]!.batch_id, "--json"];
    expect(JSON.parse(exec(process.execPath, ...args))).toEqual({jobs, runs, active, stdoutTail: expect.stringContaining("Saved"), stderrTail: ""});
    const foreign = {...env, PARAX_PROJECT_SLUG: "other"};
    const empty = {active, jobs: [], runs: []};
    expect(JSON.parse(execFileSync(process.execPath, args, {cwd: repo, env: foreign, encoding: "utf8"}))).toEqual(empty);
    withParaxDb(state, db => ensureProject(db, {slug: "other"}));
    expect(JSON.parse(execFileSync(process.execPath, args, {cwd: repo, env: foreign, encoding: "utf8"}))).toEqual(empty);
}

/**
 * 通过正式方案和用户决定交棒
 * @param session 目标批次
 * @param source 决定来源
 */
function accept(session?: string, source: "user" | "agent" = "user") {
    const event = createDecision({decision: `Plan Accept ${ref}`, rationale: prompt, source, session}, {});
    appendEvent(state, "app", event);
    return event.id;
}

/**
 * 发布本轮计划与适用阶段批次
 * @param reviewed 同时登记完整评审和分工材料
 * @param second 增加同波独立写任务
 */
function publish(reviewed = false, second = false) {
    const project = join(state, "projects/app");
    const task = {checked: false, priority: "P1", component: "app", title: "Search", surfacedBy: "plan-eng-review \u2014 issue",
        effortHuman: "~1h", effortCc: "~1min", files: ["src/"], verify: "Check results"} as const;
    const tasks = [{...task, files: [...task.files] as string[]}];
    if (second) {
        tasks.push({...task, files: ["docs/"]});
    }
    seedPlan(project, key, reviewed ? replaceImplementationTasks(body, tasks, null) : body, "feature");
    seedCase(project, ref, sample);
    if (!reviewed) {
        return;
    }
    const inputs = phases.map(phase => {
        exec(process.execPath, join(root, "bin/parax-phase-tasks.ts"), "publish", phase, ref, ref);
        const runId = withParaxDbReadOnly(state, db => db.query<{run_id: string}, string[]>("SELECT run_id FROM parax_phase_tasks WHERE phase=?").get(phase)!.run_id);
        return {phase, runId};
    });
    const voice = {status: "clean", source: "unavailable", consensusConfirmed: 0, consensusDisagree: 0};
    const batch = join(home, "batch");
    writeFileSync(batch, JSON.stringify({planReview: {unresolved: 0, critical_gaps: 0, issues_found: 0, mode: "HOLD_SCOPE",
        scope_proposed: 0, scope_accepted: 0, scope_deferred: 0}, planReviewVoice: voice, engineeringReviewVoice: voice, designReview: null,
        engineeringReview: {status: "clean", unresolved: 0, issuesFound: 0, criticalGaps: 0, mode: "FULL_REVIEW"}}));
    const log = join(root, "bin/parax-review-log.ts");
    exec(process.execPath, log, "write-autoplan", ref, batch);
    execFileSync(process.execPath, [log, "write"], {cwd: repo, env, stdio: "pipe", input: JSON.stringify({type: "plan-case-review", plan: key,
        via: "autoplan", status: "clean", unresolved: 0, issues_found: 0})});
    const evidencePath = join(home, "receipt.json");
    writeFileSync(evidencePath, JSON.stringify({kind: "current_receipt", planKey: key, taskKey: "T1", status: "completed", summary: "Reviewed search"}));
    writeFileSync(join(home, "dispatch"), JSON.stringify({planKey: key, phases: inputs, tasks: [{taskKey: "T1", executionMode: "current",
        agentCode: "claude", dependsOn: [], evidencePath}]}));
}

test.each(["auto", "guided"])("%s registers the outer remote and leaves the job in the nested checkout", mode => {
    delete env.PARAX_PROJECT_SLUG;
    const outer = repo;
    exec("git", "remote", "set-url", "origin", "ssh://git@EXAMPLE.test:2222/group/team/app.git");
    repo = join(outer, "inner");
    mkdirSync(repo);
    exec("git", "init", "-q", "-b", "nested");
    const {first} = run(0, "orchestrate", "--mode", mode);
    expect(first).toMatchObject({worktree_path: repo, worktree_branch: "nested"});
    expect(withParaxDbReadOnly(state, db => db.query("SELECT slug, git_remote, local_path FROM parax_projects").get()))
        .toEqual({slug: "team-app", git_remote: "example.test:2222/group/team/app", local_path: outer});
});

test.each(["auto", "guided"])("%s fills an explicit project's missing path only from a matching repository", mode => {
    withParaxDb(state, db => ensureProject(db, {slug: "app", gitRemote: "https://primary.test/team/app.git",
        mirrorRemotes: ["https://mirror.test/team/app.git"]}));
    /**
     * 读取编排登记的项目位置
     */
    function row() {
        return withParaxDbReadOnly(state, db => db.query("SELECT git_remote, local_path FROM parax_projects").get());
    }
    run(0, "orchestrate", "--mode", mode);
    expect(row()).toEqual({git_remote: "primary.test/team/app", local_path: null});
    exec("git", "remote", "set-url", "origin", "git@mirror.test:team/app.git");
    run(0, "orchestrate", "--mode", mode);
    expect(row()).toEqual({git_remote: "primary.test/team/app", local_path: repo});
});

test("orchestrator imports defer project and state lookup until the command runs", () => {
    delete env.PARAX_PROJECT_SLUG;
    const {first} = run(0, "orchestrate", "--mode", "auto");
    const child = Bun.spawnSync([process.execPath, "-e", `
        await import("${root}/lib/orchestrator/batch-runner.ts");
        await import("${root}/lib/orchestrator/runtime-runner.ts");
        const {handleMode} = await import("${root}/lib/orchestrator/mode-router.ts");
        process.chdir("repo");
        process.env.PARAX_STATE_ROOT = process.env.HOME + "/state";
        await handleMode("resume", ["${first.id}"]);
    `], {cwd: home, env: {...env, PARAX_STATE_ROOT: "relative"}});
    expect(child.exitCode, child.stderr.toString()).toBe(0);
    expect(JSON.parse(child.stdout.toString())).toMatchObject({action: "gate_pending", jobs: [{id: first.id}]});
});

test.each([
    [[], "Usage: mode-router.ts <job-id> <receipt-path>"],
    [["missing"], "Usage: mode-router.ts <job-id> <receipt-path>"],
    [["missing", "receipt.json"], "Unknown job: missing"],
] as const)("Ship header rejects invalid arguments %j before reading the receipt", (args, message) => {
    const child = Bun.spawnSync([process.execPath, join(root, "lib/orchestrator/mode-router.ts"), ...args], {cwd: repo, env});
    expect(child.exitCode).toBe(1);
    expect(child.stdout.toString()).toBe("");
    expect(child.stderr.toString()).toContain(`error: ${message}`);
});

for (const mode of ["standard", "auto", "autopilot"]) {
    test.each(["missing-summary", "blank-summary"])(`${mode} blocks %s before Review`, scenario => {
        env.SCENARIO = scenario;
        let args = ["orchestrate", "--mode", mode, "--skill", "implement"];
        if (mode === "auto") {
            publish();
            args = ["orchestrate", "--mode", mode, "--accept", accept()];
        } else if (mode === "autopilot") {
            args = pilot();
        }
        const {jobs} = run(1, ...args);
        const step = jobs.at(-1)!;
        expect(step).toMatchObject({skill_name: "implement", status: "blocked"});
        const saved = JSON.parse(step.result_summary_json!);
        expect(saved.reason).toBe("Missing implementation verification summary");
        expect(saved.evidence).toBeUndefined();
        expect(jobs.filter(job => job.skill_name === "review")).toHaveLength(0);
        const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
        expect(calls.filter(call => call.skill === "review")).toHaveLength(0);
    }, 15000);
}

test.each(["auto", "autopilot"])("%s blocks an uncommitted tested patch before Review", mode => {
    if (mode === "auto") {
        publish();
    }
    env.SCENARIO = "tested-dirty";
    const {jobs, summary} = run(1, ...mode === "auto" ? ["orchestrate", "--mode", mode, "--accept", accept()] : pilot());
    expect(jobs.at(-1)).toMatchObject({skill_name: "implement", status: "blocked"});
    expect(summary.reason).toBe("Missing tested changes");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT id FROM parax_reviews WHERE kind='review'").all())).toEqual([]);
}, 15000);

test("auto stops before dispatch when Git hides untracked files", () => {
    publish();
    exec("git", "config", "status.showUntrackedFiles", "no");
    writeFileSync(join(repo, "unknown"), "untracked");
    env.STOP_EVENT = JSON.stringify(hardStop);
    const {summary, runs} = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(runs).toHaveLength(0);
    expect(existsSync(join(home, "calls"))).toBeFalse();
    expect(summary.guard.stop).toEqual({type: "hard_stop", reason: "unknown_dirty_tree"});
});

test("standard stops after one step and guided waits for both gates before delivery", () => {
    const single = run(0, "orchestrate", "--mode", "standard", "--skill", "implement");
    expect(single.jobs.map(j => [j.skill_name, j.status])).toEqual([["implement", "completed"]]);
    const waiting = run(0, "orchestrate", "--mode", "guided");
    expect(waiting.first.status).toBe("gate_pending");
    const id = waiting.first.batch_id;
    expect(run(0, "resume", id)).toMatchObject({first: {status: "gate_pending"}, runs: []});
    publish(true);
    expect(run(0, "resume", id)).toMatchObject({first: {status: "gate_pending"}, runs: []});
    appendEvent(state, "app", createDecision({decision: ref, session: id, source: "user", scope: "branch", branch: "other"}, {}));
    expect(run(0, "resume", id)).toMatchObject({first: {status: "gate_pending"}, runs: []});
    appendEvent(state, "app", createDecision({decision: ref, session: id, source: "user"}, {}));
    const result = run(0, "resume", id);
    expect(result.jobs.map(j => j.skill_name)).toEqual(delivery);
    expect(JSON.parse(result.jobs.at(-1)!.result_summary_json!).url).toBe(url);
}, 15000);

test("guided holds the first handoff when a new phase batch comes from an unpublished revision", () => {
    publish(true);
    const draft = exec(process.execPath, join(root, "bin/parax-plan.ts"), "prepare-revision", ref).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const task = readStoredPlan(state, ref).implementationTasks!.tasks[0]!;
    writeFileSync(draft, replaceImplementationTasks(body, [{...task, title: "Index authors", surfacedBy: "plan-review \u2014 issue"}], null));
    exec(process.execPath, join(root, "bin/parax-phase-tasks.ts"), "publish", "plan-review", ref, draft);
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", ref);
    expect(result.first.status).toBe("gate_pending");
    expect(result.runs).toEqual([]);
    expect(result.summary.batches).toBeUndefined();
});

test("guided follows UI cancellation and reinstatement on the same Plan and commit", () => {
    publish(true);
    env.SCENARIO = "offline";
    const batch = join(home, "batch");
    const input = JSON.parse(readFileSync(batch, "utf8"));
    exec(process.execPath, join(root, "bin/parax-phase-tasks.ts"), "publish", "plan-design-review", ref, ref);
    for (const ui of [true, false, true]) {
        input.designReview = ui ? {status: "clean", unresolved: 0, issuesFound: 0, visualStatus: "pass"} : null;
        writeFileSync(batch, JSON.stringify(input));
        const args = [join(root, "bin/parax-review-log.ts"), "write-autoplan", ref, batch];
        const written = exec(process.execPath, ...args);
        expect(exec(process.execPath, ...args)).toBe(written);
        const {summary} = run(1, "orchestrate", "--mode", "guided", "--assignment", ref);
        expect(Object.keys(summary.batches)).toEqual(ui ? ["plan-review", "plan-design-review", ...phases.slice(1)] : phases);
    }
}, 15000);

test("guided keeps CASE references without adding a skipped design batch", () => {
    publish(true);
    const project = join(state, "projects/app");
    const image = {screen: "Search", path: "/designs/search/variant-A.png", direction: "Compact", notes: "Inline"};
    seedPlan(project, key, replaceApprovedMockups(readStoredPlan(state, ref).body, {mockups: [image]}), "feature");
    seedCase(project, ref, sample.replace("Given", `<!-- parax-visual-target: ${image.path} -->\nGiven`));
    env.SCENARIO = "offline";
    const {summary} = run(1, "orchestrate", "--mode", "guided", "--assignment", ref);
    expect(Object.keys(summary.batches)).toEqual(phases);
    expect(readStoredPlan(state, ref).approvedMockups).toEqual([image]);
});

test("guided accepts a no-UI Autoplan handoff with a retained design direction", () => {
    publish(true);
    const source = readStoredPlan(state, ref).body;
    seedPlan(join(state, "projects/app"), key, replaceApprovedDesignDirection(source, "Use the compact layout."), "feature");
    env.SCENARIO = "offline";
    const {runs, summary} = run(1, "orchestrate", "--mode", "guided", "--assignment", ref);
    expect(runs).toMatchObject([{run_kind: "step", status: "network_error"}]);
    expect(Object.keys(summary.batches)).toEqual(phases);
});

test("auto consumes only a user Plan Accept, audits the single lane and stops at the verified PR", () => {
    publish();
    const id = run(0, "orchestrate", "--mode", "auto").first.batch_id;
    accept(id, "agent");
    expect(run(0, "resume", id).first.status).toBe("gate_pending");
    expect(run(0, "status", "--batch", id).runs).toHaveLength(0);
    appendEvent(state, "app", createDecision({source: "user", session: id, scope: "branch", branch: "other", rationale: prompt,
        decision: `Plan Accept ${ref}`}, {}));
    expect(run(0, "resume", id).runs).toHaveLength(0);
    accept(id);
    const result = run(0, "resume", id);
    checkBatchStatus(result);
    const {jobs, summary, runs, active} = result;
    expect(jobs.slice(1).map(j => j.skill_name)).toEqual([...phases, ...delivery]);
    expect(jobs.every(j => j.status === "completed" && j.workflow_mode === "auto")).toBeTrue();
    expect(summary).toMatchObject({lane: "single", url, guard: {anchor: {rawPrompt: prompt}}});
    expect(summary.planScope).toEqual({goals: ["Search"], exclusions: [], acceptanceCriteria: []});
    expect(summary.guard.approvals.map((a: {source: string}) => a.source)).toEqual(["human_signed", "auto_policy"]);
    const verification = JSON.parse(jobs.find(j => j.skill_name === "implement")!.result_summary_json!).evidence;
    const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(verification).toMatchObject({testId: expect.any(String), cwd: ".", command: "bun test feature.test.ts", exitCode: 0,
        summary: "Feature tests passed; title matching covered."});
    expect(calls.filter(c => c.verification)).toMatchObject([{skill: "review", verification}]);
    expect(summary.audit[0]).toMatchObject({stage: "autoplan", source: "auto_policy", reason: "Use the existing search index"});
    expect(active).toBe(0);
    expect(run(0, "resume", id).runs).toHaveLength(runs.length);
}, 15000);

/**
 * 将已批准的分工交给只读子进程
 */
function readonlyDispatch() {
    const file = join(home, "dispatch");
    const dispatch = JSON.parse(readFileSync(file, "utf8"));
    dispatch.tasks[0].executionMode = "worker_readonly";
    writeFileSync(file, JSON.stringify(dispatch));
    return file;
}

test("auto hands an explicit approved dispatch to the batch runner before Review", () => {
    publish(true);
    const result = run(0, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", join(home, "dispatch"), "--approve");
    expect(result.summary).toMatchObject({lane: "parallel", url});
    const batch = readBatchSnapshot(state, result.summary.parallelBatch)!;
    expect(batch.jobs[0]).toMatchObject({execution_mode: "current", status: "completed"});
    expect(JSON.parse(batch.jobs[0]!.result_summary_json!)).toMatchObject({taskKey: "T1", wave: 1});
    expect(result.jobs.slice(1).map(j => j.skill_name)).toEqual(["review", "qa", "ship"]);
}, 15000);

test("auto never records final approval for a rejected parallel dispatch", () => {
    publish(true);
    const file = join(home, "dispatch");
    const dispatch = JSON.parse(readFileSync(file, "utf8"));
    dispatch.phases.splice(1, 1);
    writeFileSync(file, JSON.stringify(dispatch));
    const {summary} = run(1, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", file, "--approve");
    expect(summary.guard.approvals).toEqual([{gate: "plan_accept", gateVersion: 1, source: "human_signed"}]);
    expect(summary.audit).toEqual([]);
    expect(summary.parallelBatch).toBeUndefined();
});

/**
 * 配置独立工作树写工及其单测和合并回归命令
 * @param second 在同一波派发第二个写工
 */
function writeDispatch(second = false) {
    exec("git", "-C", join(home, "origin.git"), "branch", "main");
    exec("git", "-C", join(home, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
    exec("git", "config", "user.name", "Test");
    exec("git", "config", "user.email", "test@example.test");
    const file = join(home, "dispatch");
    const dispatch = JSON.parse(readFileSync(file, "utf8"));
    const unit = [process.execPath, "test", "src/search.test.ts"];
    Object.assign(dispatch.tasks[0], {executionMode: "worker_worktree", unit});
    if (second) {
        dispatch.tasks.push({...dispatch.tasks[0], taskKey: "T2"});
        withParaxDb(state, db => withTransaction(db, setMaxConcurrency(2)));
    }
    writeFileSync(file, JSON.stringify({...dispatch, regression: unit}));
    return {file, dispatch, unit};
}

test("a second worker hard stop takes precedence over a pending revision in the same wave", () => {
    publish(true, true);
    const {file} = writeDispatch(true);
    env.WORKER_EVENT = JSON.stringify(revision);
    const {summary, first} = run(1, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", file, "--approve");
    expect(summary.guard.planRevisions).toBe(1);
    expect(summary.guard.stop).toEqual(hardStop);
    expect(readBatchSnapshot(state, summary.parallelBatch)!.jobs.map(job => job.status)).toEqual(["blocked", "blocked"]);
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    expect(run(1, "resume", first.id).summary.guard.stop).toEqual(hardStop);
}, 15000);

test.each(["late-failure", "lost-worker", "damaged-receipt"])("a pending parallel revision preserves a second worker's %s", scenario => {
    publish(true, true);
    const {file} = writeDispatch(true);
    env.SCENARIO = scenario;
    env.WORKER_EVENT = JSON.stringify({...revision, changeType: "scope"});
    const {summary, first} = run(0, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", file, "--approve");
    expect(first.status).toBe("gate_pending");
    const batch = readBatchSnapshot(state, summary.parallelBatch)!;
    const second = batch.jobs[1]!;
    if (scenario !== "late-failure") {
        if (scenario === "damaged-receipt") {
            writeFileSync(join(state, "projects/app/logs", `${batch.runs[0]!.id}.json`), "{");
        }
        withParaxDb(state, db => {
            transitionJobStatus(db, second.id, "blocked", "queued");
            const claim = claimJobForRun(db, second.id, "queued", "step", "claude");
            if (claim.status !== "claimed") {
                throw new Error(claim.status);
            }
            markJobRunRunning(db, claim.run, JSON.stringify({...JSON.parse(second.result_summary_json!), pid: 2147483647}));
            writeFileSync(join(state, "projects/app/logs", `${claim.run.id}.json`), JSON.stringify({events: [hardStop]}));
        });
    } else {
        expect(summary.remainingEvents).toMatchObject([{type: "repair_failed", patch: "one.patch"}]);
    }
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    if (scenario === "damaged-receipt") {
        const child = Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), "resume", first.id], {cwd: repo, env});
        expect(child.exitCode).toBe(1);
        expect(JSON.parse(child.stderr.toString()).error).toContain("JSON");
        expect(run(0, "status", "--batch", first.batch_id).summary.guard.stop).toEqual(hardStop);
        return;
    }
    const resumed = run(scenario === "lost-worker" ? 1 : 0, "resume", first.id);
    if (scenario === "lost-worker") {
        expect(resumed.summary.guard.stop).toEqual(hardStop);
        expect(resumed.jobs).toHaveLength(1);
        expect(resumed.active).toBe(0);
    } else {
        expect(resumed.summary.guard.failures["S1::exact_match"]).toEqual([{patch: "one.patch", failureLog: "one.log"}]);
        expect(resumed.summary.url).toBe(url);
    }
}, 15000);

test("auto blocks a parallel worker without a verification summary before Review", () => {
    publish(true);
    const {file} = writeDispatch();
    env.WORKER_EVENT = JSON.stringify({type: "decision", reason: "Use the tested search index"});
    env.SCENARIO = "missing-summary";
    env.REVIEW_EVENTS = JSON.stringify([revision]);
    const {jobs, summary} = run(1, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", file, "--approve");
    const worker = readBatchSnapshot(state, summary.parallelBatch)!.jobs[0]!;
    expect(worker.status).toBe("blocked");
    const saved = JSON.parse(worker.result_summary_json!);
    expect(saved.reason).toBe("Missing implementation verification summary");
    expect(saved.ready).not.toBeTrue();
    expect(existsSync(join(repo, "src/search"))).toBeFalse();
    expect(jobs.some(job => job.skill_name === "review")).toBeFalse();
    const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(calls.map(call => call.skill)).toEqual(["implement"]);
}, 15000);

test.each(["hard_stop", "decision", "plan_revision"])("auto judges the parallel worker %s before integration", type => {
    publish(true);
    const {file, dispatch, unit} = writeDispatch();
    const stop = type === "hard_stop";
    const reason = "Use the tested search index";
    if (type === "plan_revision") {
        env.WORKER_EVENT = JSON.stringify({...revision, changeType: "scope"});
    } else {
        env.WORKER_EVENT = JSON.stringify(stop ? hardStop : {type, reason, proposal: {goals: ["Search"]}});
        env.REVIEW_EVENTS = JSON.stringify([revision]);
    }
    const {summary, first} = run(stop ? 1 : 0, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", file, "--approve");
    const batch = readBatchSnapshot(state, summary.parallelBatch)!;
    const worker = batch.jobs[0]!;
    if (stop) {
        expect(summary.guard.stop).toEqual(hardStop);
        expect(worker.status).toBe("blocked");
        expect(JSON.parse(worker.result_summary_json!).ready).not.toBeTrue();
        expect(existsSync(join(repo, "src/search"))).toBeFalse();
        expect(run(1, "resume", first.id).summary.guard.stop).toEqual(hardStop);
        expect(run(1, "resume", worker.id).runs).toEqual(batch.runs);
    } else if (type === "plan_revision") {
        expect(first.status).toBe("gate_pending");
        expect(worker.status).toBe("blocked");
        seedPlan(join(state, "projects/app"), key, body.replace("Search", "Rank results"), "feature");
        appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
        const resumed = run(0, "resume", first.id);
        expect(resumed.summary).toMatchObject({lane: "single", parallelBatch: worker.batch_id, url});
        expect(resumed.summary.parallel).toBeUndefined();
        expect(resumed.jobs.slice(1).map(job => job.skill_name)).toEqual([...phases, ...delivery]);
        expect(readBatchSnapshot(state, worker.batch_id)!.runs).toEqual(batch.runs);
    } else {
        expect(worker.status).toBe("completed");
        expect(summary.audit.at(-1)).toMatchObject({stage: "implement", reason});
        expect(readFileSync(join(repo, "src/search"), "utf8")).toBe("Search");
        const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
        expect(calls.filter(call => call.skill === "review")).toMatchObject([{verification: {
            workers: [{taskKey: "T1", summary: "  Title search passed. Author search excluded. No remaining checks.  ", unit}],
        }}]);
    }
    const request = readFileSync(join(home, "worker"), "utf8");
    expect(JSON.parse(request.split("\n")[0]!)).toMatchObject({skill: "implement", plan: ref,
        anchor: {rawPrompt: prompt, goals: ["Search"], exclusions: [], acceptanceCriteria: [], gateVersion: 1},
        allowedPaths: ["src/"], batches: {"plan-eng-review": dispatch.phases[2].runId}, unit});
    expect(request).toContain("/parax:implement");
    expect(request).toContain("hard_stop");
}, 15000);

test("a failed worker PID save reaps the spawned parallel process before returning", () => {
    publish(true);
    withParaxDb(state, db => db.run(`CREATE TRIGGER reject_pid BEFORE UPDATE ON parax_jobs
        WHEN json_extract(NEW.result_summary_json,'$.workerPid') IS NOT NULL
        BEGIN SELECT RAISE(ABORT,'worker PID refused'); END`));
    const cli = join(root, "bin/parax.ts");
    const preload = join(home, "preload.ts");
    writeFileSync(preload, `
        const spawn = Bun.spawn;
        Bun.spawn = (args, options) => {
            const child = spawn(args, options);
            if (args[1] === "${cli}" && args[2] === "resume") {
                child.exited.then(() => console.error("parallel child exited"));
            }
            return child;
        };
    `);
    const parent = Bun.spawnSync([process.execPath, "--preload", preload, cli, "orchestrate", "--mode", "auto", "--accept", accept(),
        "--parallel", join(home, "dispatch"), "--approve"], {cwd: repo, env});
    expect(parent.exitCode).toBe(1);
    expect(JSON.parse(JSON.parse(parent.stdout.toString()).jobs[0].result_summary_json).reason).toBe("worker PID refused");
    expect(parent.stderr.toString()).toContain("parallel child exited");
});

for (const event of [{type: "outside_review", proposal: {goals: ["Change API"]}}, {type: "hard_stop", reason: "goal_conflict"},
    {type: "hard_stop", reason: "accept_risk"}, {type: "hard_stop", reason: "missing_permission"}]) {
    test(`auto returns ${JSON.stringify(event)} to the user without a second invocation`, () => {
        publish();
        env.STOP_EVENT = JSON.stringify(event);
        const result = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
        expect(result.summary.guard.stop).toEqual(event.type === "outside_review" ? {type: "drift_blocked"} : event);
        expect(run(1, "resume", result.first.batch_id).runs).toHaveLength(1);
    });
}

test("auto rejects stale Accept and ignores worker attempts to sign", () => {
    publish();
    const missing = createDecision({source: "user", decision: `Plan Accept ${ref}`}, {});
    appendEvent(state, "app", missing);
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", missing.id, "--assignment", prompt);
    expect(waiting.first.status).toBe("gate_pending");
    expect(waiting.summary.guard).toBeUndefined();
    const old = accept();
    seedPlan(join(state, "projects/app"), key, body.replace("Search", "Changed"), "feature");
    const updated = readPlanRow(state, "app", key).updated_at;
    withParaxDb(state, db => db.run("UPDATE parax_decisions SET decided_at = ? WHERE id = ?",
        [new Date(Date.parse(updated) - 1).toISOString(), old]));
    expect(run(0, "orchestrate", "--mode", "auto", "--accept", old).first.status).toBe("gate_pending");
    env.STOP_EVENT = JSON.stringify({type: "approve", decision: {source: "human_signed", gate: "autoplan_final_approve", gateVersion: 1}});
    const {summary} = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(summary.reason).toBe("Invalid managed event");
    expect(summary.guard.approvals).toEqual([{source: "human_signed", gate: "plan_accept", gateVersion: 1}]);
});

test("stop and resume cannot bypass an open engineering review or a missing Case review", () => {
    publish();
    env.SCENARIO = "open";
    const result = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(result.summary.reason).toBe("Current clean engineering review required");
    run(0, "stop", result.first.id);
    const retry = run(1, "resume", result.first.id);
    expect(retry.summary.pending[0]).toBe("plan-eng-review");
    expect(retry.jobs.some(j => j.skill_name === "implement")).toBeFalse();
    delete env.SCENARIO;
    env.OMIT = "plan-case-review";
    const missing = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(missing.summary.reason).toBe("Missing selected phase review");
    expect(missing.summary.guard.approvals).toHaveLength(1);
    expect(missing.summary.pending[0]).toBe("plan-case-review");
    expect(missing.jobs.some(job => job.skill_name === "plan-eng-review")).toBeFalse();
});

test.each(["auto", "autopilot"])("%s resumes the published CASE run after the stage revised the Plan", mode => {
    if (mode === "auto") {
        publish();
    }
    env.SCENARIO = "phase-interrupted";
    const args = mode === "auto" ? ["orchestrate", "--mode", mode, "--accept", accept()] : pilot();
    const waiting = run(1, ...args);
    const step = waiting.jobs.at(-1)!;
    expect(step.skill_name).toBe("plan-case-review");
    const result = JSON.parse(step.result_summary_json!);
    const {checkpoint} = result.receipt;
    expect(checkpoint).toMatchObject({kind: "phase", phase: "plan-case-review", runId: expect.any(String)});
    if (mode === "autopilot") {
        // 模拟子步写完回执后退出，父控仍需从原调用文件接手
        result.receiptPath = join(state, "projects/app/logs", `${waiting.runs.at(-1)!.id}.json`);
        delete result.receipt;
        withParaxDb(state, db => replaceJobSummary(db, step, JSON.stringify(result)));
    }
    const resumed = run(0, "resume", waiting.first.id);
    const saved = resumed.jobs.find(job => job.id === step.id)!;
    expect(JSON.parse(saved.result_summary_json!).receipt.checkpoint).toMatchObject({...checkpoint, readBack: true,
        publicationCommit: exec("git", "rev-parse", "HEAD")});
    expect(resumed.summary.url).toBe(url);
}, 15000);

test.each([false, true])("an unrelated Plan edit after a paused CASE publication still blocks resume, stop: %s", stop => {
    publish();
    env.SCENARIO = "phase-interrupted";
    const waiting = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    seedPlan(join(state, "projects/app"), key, scoped, "feature");
    if (stop) {
        run(0, "stop", waiting.first.id);
    }
    const resumed = run(1, "resume", waiting.first.id);
    expect(resumed.summary.reason).toBe("Plan changed after approval");
    expect(resumed.runs).toEqual(waiting.runs);
});

test("a missing Case record can be supplied after the stage publishes a Plan revision", () => {
    publish();
    env.SCENARIO = "revise-tasks";
    env.OMIT = "plan-case-review";
    const waiting = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(waiting.summary.reason).toBe("Missing selected phase review");
    expect(waiting.jobs.at(-1)).toMatchObject({skill_name: "plan-case-review", status: "completed"});
    execFileSync(process.execPath, [join(root, "bin/parax-review-log.ts"), "write"], {cwd: repo, env, stdio: "pipe",
        input: JSON.stringify({type: "plan-case-review", plan: key, via: "autoplan", status: "clean", unresolved: 0, issues_found: 0})});
    const resumed = run(0, "resume", waiting.first.id);
    expect(resumed.jobs.slice(waiting.jobs.length).map(job => job.skill_name)).toEqual(["plan-eng-review", ...delivery]);
    expect(resumed.summary.url).toBe(url);
}, 15000);

/**
 * 断言提前退出时先停派受管步骤，再回收父进程
 * @param child 本例启动的自动档父进程
 */
async function stopWorker(child: Bun.Subprocess) {
    if (child.exitCode === null) {
        const parent = withParaxDbReadOnly(state, db => db.query<{id: string}, []>(
            "SELECT id FROM parax_jobs WHERE workflow_mode='auto' AND job_no=1").get());
        if (parent) {
            Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), "stop", parent.id], {cwd: repo, env});
        }
        child.kill();
        await child.exited;
    }
}

test("stop releases the active worker and resume reconciles the saved unit checkpoint", async () => {
    publish();
    const child = Bun.spawn([process.execPath, join(root, "bin/parax.ts"), "orchestrate", "--mode", "auto", "--accept", accept()],
        {env: {...env, SCENARIO: "hold"}, cwd: repo, stdout: "pipe"});
    try {
        const live = join(home, "live");
        while (!existsSync(live) && child.exitCode === null) {
            await Bun.sleep(10);
        }
        const step = readFileSync(live, "utf8");
        expect(run(0, "status").active).toBe(1);
        withParaxDb(state, db => {
            withTransaction(db, setMaxConcurrency(1));
            db.run("UPDATE parax_user_configs SET monitor_enabled=1");
        });
        env.TMUX = "test";
        writeFileSync(join(home, "tmux"), '#!/bin/sh\ntouch "$HOME/monitor"\n', {mode: 0o755});
        const observed = run(0, "resume", step);
        expect(observed).toMatchObject({action: "observe_live", active: 1});
        expect(existsSync(join(home, "monitor"))).toBeFalse();
        const stopped = run(0, "stop", step);
        expect(stopped.first.status).toBe("blocked");
        expect(stopped.active).toBe(0);
        expect(await child.exited).toBe(1);
        const resumed = run(0, "resume", stopped.first.batch_id);
        expect(resumed.summary.url).toBe(url);
        expect(resumed.runs.filter(r => r.job_id === step).map(r => r.run_no)).toEqual([1, 2]);
    } finally {
        await stopWorker(child);
    }
}, 15000);

test("an unanswered revision keeps its version and adds no approval on resume", () => {
    publish();
    env.STOP_EVENT = JSON.stringify({type: "plan_revision", gateVersion: 1});
    const {first} = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(first.status).toBe("gate_pending");
    const resumed = run(0, "resume", first.id);
    expect(resumed.summary.guard.anchor.gateVersion).toBe(2);
    expect(resumed.summary.guard.approvals).toHaveLength(1);
    expect(resumed.runs).toHaveLength(1);
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v1 ${ref}`}, {}));
    expect(run(0, "resume", first.id).runs).toHaveLength(1);
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, scope: "branch", branch: "other",
        decision: `Plan Accept v2 ${ref}`}, {}));
    expect(run(0, "resume", first.id).runs).toHaveLength(1);
    run(0, "stop", first.id);
    seedPlan(join(state, "projects/app"), key, body.replace("Search", "Revised search"), "feature");
    for (const version of [2, 3]) {
        appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v${version} ${ref}`}, {}));
        env.STOP_EVENT = JSON.stringify({type: "plan_revision", gateVersion: version});
        const result = run(version === 3 ? 1 : 0, "resume", first.id);
        expect(result.summary.guard.planRevisions).toBe(version);
        if (version === 3) {
            expect(result.summary.guard.tripped).toBe("plan_revision_limit");
            expect(result.runs.at(-1)!.job_id).toBe(result.runs.at(-2)!.job_id);
            const last = JSON.parse(readFileSync(join(home, "calls"), "utf8").trim().split("\n").at(-1)!);
            expect(last.args.slice(-2)).toEqual(["--resume", "session"]);
        }
    }
});

test("auto judges proposals and dispatches the newly signed scope with the original request", () => {
    publish();
    env.STOP_EVENT = JSON.stringify({type: "plan_revision", gateVersion: 1});
    const {first} = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    seedPlan(join(state, "projects/app"), key, scoped.replace("Search", "Rank results"), "feature");
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    const scope = {goals: ["Rank results"], exclusions: ["No API changes"], acceptanceCriteria: ["Exact matches first"]};
    const anchor = {rawPrompt: prompt, gateVersion: 2, ...scope};
    env.STOP_EVENT = JSON.stringify({type: "outside_review", proposal: anchor});
    const result = run(0, "resume", first.id);
    expect(result.first.status).toBe("gate_pending");
    expect(result.summary.planScope).toEqual(scope);
    expect(result.summary.guard.anchor).toEqual(anchor);
    expect(JSON.parse(result.jobs.at(-1)!.assignment).anchor).toEqual(anchor);
    const last = readFileSync(join(home, "calls"), "utf8").trim().split("\n").at(-1)!;
    expect(JSON.parse(last).config.anchor).toEqual(anchor);
});

test.each(["auto", "autopilot", "parallel", "external", "drift", "offline", "same drive"])("full capacity respects the current gate: %s", lane => {
    const external = lane === "external" || lane === "drift" || lane === "offline";
    const occupied = withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(external ? 2 : 1));
        const [job] = createJobBatch(db, {project_id: ensureProject(db, {slug: "other"}).id, workflow_mode: "standard",
            jobs: [{skill_name: "review", execution_mode: "worker_readonly", agent_code: "codex", assignment: "Check"}]});
        const claim = claimJobForRun(db, job!.id, "queued", "step", "codex");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        return claim.run;
    });
    let args: string[];
    if (lane === "autopilot") {
        args = pilot();
    } else {
        publish(lane === "parallel");
        args = ["orchestrate", "--mode", "auto", "--accept", accept()];
        if (lane === "parallel") {
            args.push("--parallel", readonlyDispatch(), "--approve");
        }
    }
    if (external || lane === "same drive") {
        env.SCENARIO = "wait-review";
        writeFileSync(join(home, "codex"), `#!${process.execPath}
if (process.env.SCENARIO==='offline') {
    console.error('network_error');
    process.exit(1);
}
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Reviewed'}}));
console.log(JSON.stringify({type:'turn.completed'}));`, {mode: 0o755});
    }
    if (lane === "drift") {
        env.STOP_EVENT = JSON.stringify({type: "outside_review", proposal: {goals: ["Change API"]}});
        const blocked = run(1, ...args);
        expect(blocked.summary.guard.stop).toEqual({type: "drift_blocked"});
        expect(blocked.runs.map(r => r.run_kind)).toEqual(["step"]);
        return;
    }
    const waiting = run(0, ...args);
    expect(waiting).toMatchObject({action: "queued", active: 1, first: {status: "queued"}});
    expect(waiting.runs.map(r => r.run_kind)).toEqual(external ? ["step"] : []);
    expect(waiting.summary.reason).toBeUndefined();
    const batch = waiting.summary.parallelBatch ?? waiting.first.batch_id;
    const step = readBatchSnapshot(state, batch)!.jobs.at(-1)!;
    expect(step.status).toBe("queued");
    withParaxDb(state, db => finishJobRun(db, occupied, {exit_code: 0, status: "ok"}));
    if (lane === "offline") {
        env.SCENARIO = "offline";
        const failed = run(1, "resume", waiting.first.id);
        expect(failed.runs.at(-1)).toMatchObject({run_kind: "review", status: "network_error"});
        expect(failed.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
        expect(failed.summary.guard.technicalRetries).toBe(1);
        expect(failed.summary.guard.tripped).toBeUndefined();
    }
    if (lane === "offline" || lane === "same drive") {
        env.SCENARIO = "resume-offline";
        const continued = run(1, "resume", waiting.first.id);
        expect(continued.runs.at(-1)).toMatchObject({run_kind: "step", status: "network_error"});
        expect(continued.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
        expect(continued.summary.guard.technicalRetries).toBe(lane === "offline" ? 2 : 1);
        return;
    }
    delete env.SCENARIO;
    const resumed = run(0, "resume", waiting.first.id);
    expect(resumed.summary.url).toBe(url);
    const runs = readBatchSnapshot(state, batch)!.runs.filter(r => r.job_id === step.id);
    expect(runs.map(r => r.run_kind)).toEqual(external ? ["step", "review", "step"] : ["step"]);
    expect(runs.every(r => r.status === "ok")).toBeTrue();
}, 15000);

const hardStop = {type: "hard_stop", reason: "missing_permission"};

/**
 * 在阻塞的步骤登记下一次调用，保留父控尚未收集回执的现场
 * @param lane 自动档、并行分工或未发布的评审
 * @param pid 子进程号
 */
function pendingRun(lane: string, pid: number) {
    const parallel = lane === "parallel" || lane === "writer";
    const unfinished = lane === "review" || lane === "plan-case-review";
    const pilotLane = lane === "autopilot" || unfinished;
    if (!pilotLane) {
        publish(parallel);
    }
    const args = pilotLane ? pilot() : ["orchestrate", "--mode", "auto", "--accept", accept()];
    if (parallel) {
        args.push("--parallel", lane === "writer" ? writeDispatch().file : readonlyDispatch(), "--approve");
    }
    if (unfinished) {
        env.UNPUBLISHED = lane;
    } else {
        env.SCENARIO = "offline";
    }
    const {first, summary} = run(1, ...args);
    delete env.UNPUBLISHED;
    delete env.SCENARIO;
    const batch = summary.parallelBatch ?? first.batch_id;
    const step = readBatchSnapshot(state, batch)!.jobs.at(-1)!;
    const saved = JSON.parse(step.result_summary_json!);
    withParaxDb(state, db => {
        for (const job of [first, step]) {
            transitionJobStatus(db, job.id, "blocked", "queued");
        }
        transitionJobStatus(db, first.id, "queued", "running");
        const claim = claimJobForRun(db, step.id, "queued", "step", "claude");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        if (!parallel) {
            saved.receiptPath = join(state, "projects/app/logs", `${claim.run.id}.json`);
            writeFileSync(saved.receiptPath, JSON.stringify({checkpoint: saved.receipt.checkpoint, events: [unfinished ? revision : hardStop]}));
        }
        markJobRunRunning(db, claim.run, JSON.stringify({...saved, pid}));
    });
    return {first, batch, step, runs: readBatchSnapshot(state, batch)!.runs};
}

test("cancel rejects a managed child batch and preserves its running parent and worktree", () => {
    const {first, batch, step} = pendingRun("writer", 2147483647);
    const child = Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), "stop", batch, "--cancel"], {env, cwd: repo});
    expect(child.exitCode, child.stdout.toString()).toBe(1);
    expect(JSON.parse(child.stderr.toString())).toEqual({error: "Invalid parallel job or batch arguments"});
    expect(readBatchSnapshot(state, first.batch_id)!.jobs[0]!.status).toBe("running");
    expect(readBatchSnapshot(state, batch)!.jobs[0]!.status).toBe("running");
    expect(existsSync(step.worktree_path!)).toBeTrue();
    expect(exec("git", "branch", "--list", step.worktree_branch!)).toContain(step.worktree_branch!);
});

test("stopping a live parallel writer preserves its saved hard stop on resume", async () => {
    publish(true);
    const {file} = writeDispatch();
    const child = Bun.spawn([process.execPath, join(root, "bin/parax.ts"), "orchestrate", "--mode", "auto", "--accept", accept(),
        "--parallel", file, "--approve"], {env: {...env, SCENARIO: "stop-writer"}, cwd: repo, stdout: "pipe"});
    try {
        const live = join(home, "writer-live");
        while (!existsSync(live) && child.exitCode === null) {
            await Bun.sleep(10);
        }
        const worker = readFileSync(live, "utf8");
        const parent = withParaxDbReadOnly(state, db => db.query<{id: string}, string[]>(
            "SELECT result_summary_json->>'parentId' AS id FROM parax_jobs WHERE id=?").get(worker)!.id)!;
        const stopped = run(0, "stop", parent);
        expect(await child.exited).toBe(1);
        const resumed = run(1, "resume", parent);
        expect(resumed.summary.guard.stop).toEqual(hardStop);
        expect(readBatchSnapshot(state, stopped.summary.parallelBatch)!.runs).toHaveLength(1);
        expect(resumed.active).toBe(0);
    } finally {
        await stopWorker(child);
    }
}, 20000);

test.each(["hard_stop", "plan_revision"])("a changed Plan preserves a saved parallel %s before rejecting redispatch", type => {
    const {first, batch, runs} = pendingRun("writer", 2147483647);
    const stop = type === "hard_stop";
    writeFileSync(join(state, "projects/app/logs", `${runs.at(-1)!.id}.json`), JSON.stringify({events: [stop ? hardStop : revision]}));
    seedPlan(join(state, "projects/app"), key, scoped, "feature");
    const resumed = run(stop ? 1 : 0, "resume", first.id);
    if (stop) {
        expect(resumed.summary.guard.stop).toEqual(hardStop);
    } else {
        expect(resumed.first.status).toBe("gate_pending");
        expect(resumed.summary.guard.anchor.gateVersion).toBe(2);
    }
    expect(readBatchSnapshot(state, batch)!.runs.map(call => call.id)).toEqual(runs.map(call => call.id));
    expect(resumed.active).toBe(0);
});

test("an interrupted parallel repair consumes its failure budget once across resumes", () => {
    const {first, runs} = pendingRun("writer", 2147483647);
    const failure = {type: "repair_failed", caseKey: "S1", failureKind: "Exact match", title: "Search", patch: "one.patch", failureLog: "one.log"};
    writeFileSync(join(state, "projects/app/logs", `${runs.at(-1)!.id}.json`), JSON.stringify({events: [failure]}));
    const waiting = run(1, "resume", first.id);
    expect(waiting.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    env.WORKER_EVENT = JSON.stringify({type: "decision", reason: "Use the fixed index"});
    env.REVIEW_EVENTS = JSON.stringify([revision]);
    const resumed = run(0, "resume", first.id);
    expect(resumed.summary.guard.failures).toEqual(waiting.summary.guard.failures);
    expect(resumed.summary.guard.tripped).toBeUndefined();
    expect(resumed.summary.pending[0]).toBe("review");
}, 15000);

test("an interrupted parallel writer hands its saved hard stop to the parent before restart", () => {
    const {first, batch, runs} = pendingRun("writer", 2147483647);
    writeFileSync(join(state, "projects/app/logs", `${runs.at(-1)!.id}.json`), JSON.stringify({events: [hardStop]}));
    const resumed = run(1, "resume", first.id);
    expect(resumed.summary.guard.stop).toEqual(hardStop);
    const settled = readBatchSnapshot(state, batch)!;
    expect(settled.jobs[0]!.status).toBe("blocked");
    expect(settled.runs.map(call => call.id)).toEqual(runs.map(call => call.id));
    expect(settled.runs.at(-1)!.status).toBe("interrupted");
    expect(resumed.active).toBe(0);
}, 15000);

test.each(["auto", "autopilot"])("%s handles an interrupted hard stop before restarting Implement", mode => {
    const {first, runs, step} = pendingRun(mode, 2147483647);
    if (mode === "autopilot") {
        withParaxDb(state, db => finishJobRun(db, runs.at(-1)!, {status: "interrupted", exit_code: null}));
    }
    const resumed = run(1, "resume", first.id);
    expect(resumed.first.status).toBe("blocked");
    expect(resumed.summary.guard.stop).toEqual(hardStop);
    expect(resumed.summary.step).toBe(step.id);
    expect(resumed.jobs.find(job => job.id === step.id)!.status).toBe("blocked");
    expect(resumed.runs.map(r => r.id)).toEqual(runs.map(r => r.id));
    expect(resumed.runs.at(-1)!.status).toBe("interrupted");
    expect(resumed.active).toBe(0);
}, 15000);

test.each(["auto", "parallel"])("resume observes a live %s worker after its parent exits", lane => {
    const {first, batch, step, runs} = pendingRun(lane, process.pid);
    const resumed = run(0, "resume", first.id);
    expect(resumed).toMatchObject({action: "observe_live", first: {status: "running"}, active: 1});
    expect(resumed.summary.guard.stop).toBeUndefined();
    expect(resumed.summary.supervisorPid).toBeUndefined();
    expect(resumed.summary.workerPid).toBeUndefined();
    expect(resumed.summary.pending[0]).toBe("implement");
    expect(resumed.summary).toMatchObject(lane === "parallel" ? {parallelBatch: batch} : {step: step.id});
    expect(readBatchSnapshot(state, batch)!.runs).toEqual(runs);
}, 15000);

test.each(["auto", "parallel"])("a changed Plan still allows observing a live %s worker", lane => {
    const {first, batch, runs} = pendingRun(lane, process.pid);
    seedPlan(join(state, "projects/app"), key, scoped, "feature");
    const observed = run(0, "resume", first.id);
    expect(observed).toMatchObject({action: "observe_live", first: {status: "running"}});
    expect(observed.summary.guard.stop).toBeUndefined();
    expect(readBatchSnapshot(state, batch)!.runs).toEqual(runs);
}, 15000);

test("a changed Plan preserves the hard stop of an exited worker", () => {
    const {first, runs} = pendingRun("auto", 2147483647);
    seedPlan(join(state, "projects/app"), key, scoped, "feature");
    const stopped = run(1, "resume", first.id);
    expect(stopped.summary.guard.stop).toEqual(hardStop);
    expect(stopped.active).toBe(0);
    expect(stopped.runs.map(r => r.id)).toEqual(runs.map(r => r.id));
}, 15000);

test("a changed Plan blocks a restart without a hard stop", () => {
    const {first, runs} = pendingRun("auto", 2147483647);
    const path = join(state, "projects/app/logs", `${runs.at(-1)!.id}.json`);
    writeFileSync(path, JSON.stringify({checkpoint: JSON.parse(readFileSync(path, "utf8")).checkpoint}));
    seedPlan(join(state, "projects/app"), key, scoped, "feature");
    const blocked = run(1, "resume", first.id);
    expect(blocked.summary.reason).toBe("Plan changed after approval");
    expect(blocked.active).toBe(0);
    expect(blocked.runs.map(r => r.id)).toEqual(runs.map(r => r.id));
}, 15000);

test("an archived hard stop accounts for its 503 once on resume", () => {
    const {first, runs, step} = pendingRun("autopilot", 2147483647);
    const last = runs.at(-1)!;
    const logs = join(state, "projects/app/logs");
    const receipt = JSON.parse(readFileSync(join(logs, `${last.id}.json`), "utf8"));
    writeFileSync(join(logs, `${last.id}.stderr.log`), "HTTP 503");
    withParaxDb(state, db => {
        finishJobRun(db, last, {status: "failed", exit_code: 1,
            result_summary_json: JSON.stringify({receipt, eventRun: last.id})});
        transitionJobStatus(db, step.id, "running", "gate_pending");
    });
    const stopped = run(1, "resume", first.id);
    expect(stopped.summary.guard.stop).toEqual(hardStop);
    expect(stopped.summary.guard.technicalRetries).toBe(2);
    expect(stopped.jobs.find(job => job.id === step.id)!.status).toBe("gate_pending");
    expect(stopped.summary.lastRun).toBe(last.id);
    const again = run(1, "resume", first.id);
    expect(again.summary.guard.technicalRetries).toBe(2);
    expect(again.runs.map(r => r.id)).toEqual(runs.map(r => r.id));
}, 15000);

for (const mode of ["auto", "autopilot"]) {
    test.each(["linked", "managed"])(`${mode} records the project and job paths for a %s checkout`, kind => {
        const main = repo;
        const tree = kind === "managed" ? join(state, "worktrees", "task") : join(home, "linked");
        exec("git", "worktree", "add", "-qb", "task", tree);
        repo = tree;
        const {first} = mode === "auto" ? run(0, "orchestrate", "--mode", mode) : run(1, ...pilot([hardStop]));
        expect(first).toMatchObject({worktree_path: tree, worktree_branch: "task"});
        expect(withParaxDbReadOnly(state, db => db.query("SELECT local_path FROM parax_projects WHERE id = ?").get(first.project_id)))
            .toEqual({local_path: kind === "managed" ? null : main});
    });
}

test("a network interruption preserves the first repair and renamed failure trips on the second", () => {
    publish();
    env.SCENARIO = "offline";
    const stopped = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(stopped.summary.guard).toMatchObject({technicalRetries: 1, crossStageReworks: 0});
    expect(stopped.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(run(0, "status", "--batch", stopped.first.batch_id).summary.guard).toEqual(stopped.summary.guard);
    env.SCENARIO = "again";
    const {summary, first} = run(1, "resume", stopped.first.batch_id);
    expect(first.status).toBe("blocked");
    expect(summary.guard.tripped).toBe("same_defect_limit");
    expect(summary.guard.failures["S1::exact_match"]).toEqual([
        {patch: "one.patch", failureLog: "one.log"}, {patch: "two.patch", failureLog: "two.log"},
    ]);
    expect(summary.guard.technicalRetries).toBe(1);
}, 15000);

test("two returns from Review to Implement exhaust the shared rework budget", () => {
    publish();
    env.SCENARIO = "bounce";
    const {summary, jobs} = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(summary.guard).toMatchObject({tripped: "cross_stage_rework_limit", crossStageReworks: 2});
    expect(jobs.filter(j => j.skill_name === "implement")).toHaveLength(3);
    expect(jobs.some(j => j.skill_name === "ship")).toBeFalse();
}, 15000);

test("QA verifies read-only after two reworks and still reaches delivery", () => {
    publish();
    env.SCENARIO = "twice";
    const {jobs, summary} = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(summary.guard.crossStageReworks).toBe(2);
    expect(JSON.parse(jobs.find(j => j.skill_name === "qa")!.assignment).policy).toContain("Verify only; do not modify code");
    expect(summary.url).toBe(url);
}, 15000);

test("a recovered 503 counts the failed call once despite a clean final log", () => {
    publish();
    env.SCENARIO = "recover";
    const {first, jobs, runs, summary} = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    const step = jobs.find(job => job.skill_name === "implement")!;
    expect(runs.filter(call => call.job_id === step.id).map(call => call.status)).toEqual(["failed", "ok"]);
    expect(readFileSync(JSON.parse(step.result_summary_json!).stderrPath, "utf8")).toBe("");
    expect(summary.guard.technicalRetries).toBe(1);
    expect(run(0, "resume", first.id).summary.guard.technicalRetries).toBe(1);
}, 15000);

/**
 * 以无界面改动启动全自动评审，按需指定 Plan 回执事件
 * @param events 首步上报的事件
 */
function pilot(events?: object[]) {
    env.CHANGE = JSON.stringify({ui: false});
    if (events) {
        env.PLAN_EVENTS = JSON.stringify(events);
    }
    return ["orchestrate", "--mode", "autopilot", "--assignment", prompt];
}

const revision = {type: "plan_revision", gateVersion: 1};

test("autopilot records the network failure before reading an unpublished Plan", () => {
    env.SCENARIO = "unpublished";
    const {summary, runs} = run(1, ...pilot());
    expect(runs).toMatchObject([{status: "network_error"}]);
    expect(summary.reason).toBe(`UNREADABLE_PLAN: ${key}`);
    expect(summary.guard.technicalRetries).toBe(1);
});

test.each(["exclusions", "acceptanceCriteria"])("autopilot rejects proposals dropping formal %s", field => {
    const event = {type: "decision", reason: "Change scope", proposal: {[field]: []}};
    const {jobs, summary} = run(1, ...pilot([event]));
    expect(summary.guard.stop).toEqual({type: "drift_blocked"});
    expect(summary.guard.anchor).toEqual({rawPrompt: prompt, goals: [prompt], gateVersion: 1,
        exclusions: ["No API changes"], acceptanceCriteria: ["Exact matches first"]});
    expect(jobs).toHaveLength(2);
});

test("auto retains the process exit code when the managed receipt is malformed", () => {
    publish();
    env.SCENARIO = "malformed";
    const {jobs, runs, summary} = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(runs).toMatchObject([{status: "failed", exit_code: 7}]);
    expect(summary.reason).toContain("JSON");
    expect(JSON.parse(jobs.at(-1)!.result_summary_json!).reason).toBe(summary.reason);
});

test("auto retains trimmed scope lines when a review adds separate criteria and exclusions", () => {
    publish();
    const initial = scoped.replace("No API changes", "No API changes\n\n  No schema changes  ")
        .replace("Exact matches first", "Exact matches first\n  Keep titles intact");
    seedPlan(join(state, "projects/app"), key, initial, "feature");
    env.REVIEW_BODY = initial.replace("## Success Criteria", "No UI changes\n\n## Success Criteria")
        .replace("## Implementation Tasks", "Check the results\n\n## Implementation Tasks");
    const result = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(result.first.status).toBe("completed");
    expect(result.summary.guard.anchor).toMatchObject({exclusions: ["No API changes", "No schema changes"],
        acceptanceCriteria: ["Exact matches first", "Keep titles intact"]});
}, 15000);

test.each(["No API changes", "Exact matches first"])("autopilot rejects a substring-only match for %s", item => {
    env.REVIEW_BODY = scoped.replace(item, `${item} unless requested`);
    const {summary} = run(1, ...pilot());
    expect(summary.guard.stop).toEqual({type: "hard_stop", reason: "goal_conflict"});
}, 15000);

test("autopilot blocks a rewritten formal goal even when exclusions and criteria stay intact", () => {
    env.SCENARIO = "redirect";
    const {jobs, summary} = run(1, ...pilot());
    expect(summary.guard.stop).toEqual({type: "hard_stop", reason: "goal_conflict"});
    expect(jobs.at(-1)!.skill_name).toBe("plan-review");
});

test("a missing permission after a revision overrides a later signature", () => {
    const stop = {type: "hard_stop", reason: "missing_permission"};
    const {first, summary} = run(1, ...pilot([revision, stop]));
    expect(summary.guard.stop).toEqual(stop);
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    const resumed = run(1, "resume", first.id);
    expect(resumed.summary.guard.stop).toEqual(stop);
    expect(resumed.runs).toHaveLength(1);
});

test("signed changes update the formal goal and disclose the signature and remaining decision once", () => {
    const reason = "Use a stable ranking";
    const {first} = run(0, ...pilot([revision, {type: "decision", reason, proposal: {goals: ["Rank results"]}}]));
    seedPlan(join(state, "projects/app"), key, scoped.replace("Search", "Rank results"), "feature");
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    const {summary} = run(0, "resume", first.id);
    expect(summary.planScope.goals).toEqual(["Rank results"]);
    expect(summary.guard.anchor.rawPrompt).toBe(prompt);
    expect(summary.guard.anchor.goals).toEqual(["Rank results"]);
    expect(summary.audit.map((entry: {reason: string}) => entry.reason)).toEqual([reason, "Use the existing search index"]);
    const pr = readFileSync(join(home, "pr"), "utf8");
    const header = "## Autopilot (auto_policy, human_signed: plan_accept v2)";
    expect(pr).toStartWith(`${header}\n`);
    const lines = pr.split("\n");
    expect(lines.filter(line => line === header)).toHaveLength(1);
    expect(lines.filter(line => line === `- ${reason}`)).toHaveLength(1);
    expect(summary.url).toBe(url);
}, 15000);

test.each(["before", "after"])("a rework %s a signed review revision routes back to Implement", order => {
    const rework = {type: "cross_stage_rework"};
    env.REVIEW_EVENTS = JSON.stringify(order === "before" ? [rework, revision] : [revision, rework]);
    const waiting = run(0, ...pilot());
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.REVIEW_EVENTS;
    const {jobs, summary} = run(0, "resume", waiting.first.id);
    expect(jobs.slice(waiting.jobs.length).map(job => job.skill_name)).toEqual(delivery);
    expect(summary.guard.crossStageReworks).toBe(1);
}, 15000);

test("a hard stop after 503 recovery still counts the earlier technical retry", () => {
    env.SCENARIO = "recover-stop";
    const {summary} = run(1, ...pilot());
    expect(summary.guard.stop.reason).toBe("missing_permission");
    expect(summary.guard.technicalRetries).toBe(1);
}, 15000);

test("a 503 with a hard stop never launches a replacement call", () => {
    env.SCENARIO = "recover-gate";
    const {summary, jobs, runs} = run(1, ...pilot());
    expect(summary.guard.stop.reason).toBe("missing_permission");
    expect(summary.guard.technicalRetries).toBe(1);
    const step = jobs.at(-1)!;
    expect(step.skill_name).toBe("implement");
    expect(runs.filter(call => call.job_id === step.id).map(call => call.status)).toEqual(["failed"]);
}, 15000);

test("a signed Ship revision retains both the assumption and decision", () => {
    env.SCENARIO = "ship-revise";
    const {first, jobs, runs} = run(0, ...pilot());
    const ship = jobs.at(-1)!;
    const {qa} = JSON.parse(ship.result_summary_json!);
    expect(qa.action).toBe("reuse");
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.SCENARIO;
    const {summary, jobs: resumed, runs: continued} = run(0, "resume", first.id);
    expect(resumed.at(-1)).toMatchObject({id: ship.id, status: "completed"});
    expect(continued.slice(runs.length)).toMatchObject([{job_id: ship.id, run_kind: "step", cli_session_id: "session"}]);
    expect(JSON.parse(resumed.at(-1)!.result_summary_json!).qa.runId).toBe(qa.runId);
    expect(summary.guard.approvals.at(-1)).toMatchObject({gate: "autoplan_final_approve", gateVersion: 2});
    expect(summary.prHeader).toContain("- Existing branch is ready\n");
    expect(summary.prHeader).toContain("- Keep the PR title\n");
    expect(summary.url).toBe(url);
}, 15000);

test("a conflicting Ship decision blocks the body before submission", () => {
    env.SCENARIO = "ship-drift";
    const {summary} = run(1, ...pilot());
    expect(summary.guard.stop.type).toBe("drift_blocked");
    expect(existsSync(join(home, "pr"))).toBeFalse();
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
}, 15000);

test("Ship uses its latest assumptions and decisions in the sent and verified body", () => {
    env.SCENARIO = "ship-notes";
    const {summary, jobs} = run(0, ...pilot());
    const sent = readFileSync(join(home, "pr"), "utf8");
    expect(sent).toBe(`${summary.prHeader}## Summary\nSearch`);
    expect(sent).toContain("- Existing branch is ready\n### Automatic decisions");
    expect(sent).toContain("- Keep the PR title\n");
    expect(JSON.parse(jobs.at(-1)!.result_summary_json!).receipt.body).toBe(sent);
    expect(summary.url).toBe(url);
}, 15000);

test("Ship honors a hard stop in the PR receipt before recording delivery", () => {
    env.SCENARIO = "ship-stop";
    const {summary, first} = run(1, ...pilot());
    expect(summary.guard.stop.reason).toBe("missing_permission");
    appendEvent(state, "app", createDecision({source: "user", session: first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    expect(run(1, "resume", first.id).summary.guard.stop).toEqual(summary.guard.stop);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
}, 15000);

test.each(["stale-header", "stale-header-503", "stale-header-push-503"])("a platform match with the old header fails when Ship reports new decisions: %s", scenario => {
    env.SCENARIO = scenario;
    const {summary, first, jobs, runs} = run(1, ...pilot());
    expect(summary.reason).toBe("Missing verified PR or disclosure");
    expect(runs.at(-1)).toMatchObject({status: "failed", exit_code: scenario.endsWith("-503") ? 1 : 0});
    expect(summary.url).toBeUndefined();
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
    expect(summary.pending).toEqual(["ship"]);
    expect(summary.step).toBe(jobs.at(-1)!.id);
    expect(run(1, "resume", first.id).summary.reason).toBe(summary.reason);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
    const ship = jobs.at(-1)!;
    const path = JSON.parse(ship.result_summary_json!).receiptPath;
    const receipt = JSON.parse(readFileSync(path, "utf8"));
    const command: string[] = JSON.parse(ship.assignment).prHeaderCommand;
    const header = execFileSync(command[0]!, [...command.slice(1), path], {cwd: repo, env, encoding: "utf8"});
    receipt.body = `${header}## Summary\nSearch`;
    writeFileSync(path, JSON.stringify(receipt));
    writeFileSync(join(home, "pr"), receipt.body);
    const resumed = run(0, "resume", first.id);
    expect(resumed.summary.url).toBe(url);
    expect(resumed.runs).toHaveLength(runs.length);
    expect(resumed.jobs).toHaveLength(jobs.length);
    expect(resumed.summary.guard.technicalRetries).toBe(scenario.endsWith("-503") ? 1 : 0);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([{status: "shipped"}]);
}, 15000);

test("resume checks the archived Ship body after timeout before backfilling the ledger", () => {
    env.SCENARIO = "stale-header";
    const {first, jobs, runs, summary} = run(1, ...pilot());
    const ship = jobs.at(-1)!;
    const {receiptPath, ...saved} = JSON.parse(ship.result_summary_json!);
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
    const command: string[] = JSON.parse(ship.assignment).prHeaderCommand;
    const header = execFileSync(command[0]!, [...command.slice(1), receiptPath], {cwd: repo, env, encoding: "utf8"});
    // 超时结清后单路已归档回执，父控已登记本次决定
    summary.lastRun = runs.at(-1)!.id;
    summary.audit.push({stage: "ship", reason: receipt.events[0].reason, source: "auto_policy", timestamp: ship.updated_at});
    withParaxDb(state, db => {
        replaceJobSummary(db, first, JSON.stringify(summary));
        replaceJobSummary(db, ship, JSON.stringify({...saved, reason: "timeout", receipt}));
    });
    const blocked = run(1, "resume", first.id);
    expect(blocked.summary.reason).toBe("Missing verified PR or disclosure");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
    receipt.body = `${header}## Summary\nSearch`;
    writeFileSync(join(home, "pr"), receipt.body);
    withParaxDb(state, db => replaceJobSummary(db, blocked.jobs.at(-1)!, JSON.stringify({...saved, reason: "timeout", receipt})));
    const resumed = run(0, "resume", first.id);
    expect(resumed.summary.prHeader).toBe(header);
    expect(resumed.summary.url).toBe(url);
    expect(resumed.runs).toHaveLength(runs.length);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([{status: "shipped"}]);
}, 15000);

test("autopilot resumes a signed first Plan revision and blocks loss of its formal scope", () => {
    env.SCENARIO = "revise";
    const waiting = run(0, ...pilot());
    expect(waiting.summary.planPath).toBe(ref);
    checkBatchStatus(waiting);
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    env.SCENARIO = "drop";
    const result = run(1, "resume", waiting.first.id);
    expect(result.summary.guard.anchor.rawPrompt).toBe(prompt);
    expect(result.summary.planScope).toMatchObject({exclusions: ["No API changes"], acceptanceCriteria: ["Exact matches first"]});
    expect(result.summary.guard.stop.reason).toBe("goal_conflict");
    expect(result.jobs.at(-1)!.skill_name).toBe("plan-review");
});

test("autopilot rejects missing, empty and whitespace assignments before creating jobs", () => {
    for (const args of [[], ["--assignment", ""], ["--assignment", "   "]]) {
        const child = Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), "orchestrate", "--mode", "autopilot", ...args],
            {env, cwd: repo});
        expect(child.exitCode).toBe(1);
        expect(JSON.parse(child.stderr.toString())).toEqual({error: "Invalid automatic mode arguments"});
    }
    expect(withParaxDb(state, db => db.query("SELECT id FROM parax_jobs").all())).toEqual([]);
});

for (const change of [{ui: false}, {ui: true}, {}, {ui: null}]) {
    test(`autopilot locks the request, selects real stages and discloses decisions for ${JSON.stringify(change)}`, () => {
        env.CHANGE = JSON.stringify(change);
        const {first, jobs, summary} = run(0, "orchestrate", "--mode", "autopilot", "--assignment", prompt);
        expect(jobs.slice(1).map(j => j.skill_name)).toEqual(["plan", "plan-review", ...change.ui === false ? [] : ["plan-design-review" as const],
            "plan-case-review", "plan-eng-review", ...delivery]);
        const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
        expect(calls[0].config.anchor.rawPrompt).toBe(prompt);
        expect(calls.every(c => c.config.lane === "single")).toBeTrue();
        expect(summary.guard.approvals.map((a: {source: string}) => a.source)).toEqual(["auto_policy", "auto_policy"]);
        const pr = readFileSync(join(home, "pr"), "utf8");
        expect(pr.startsWith("## Autopilot (auto_policy, no human sign-off)\n### Assumptions\n- Use case-sensitive search")).toBeTrue();
        expect(pr.includes("- plan-design-review: No UI changes")).toBe(change.ui === false);
        expect(pr).toContain("Use the existing search index");
        expect(pr).toEndWith("## Summary\nSearch");
        expect(summary.url).toBe(url);
        expect(first.status).toBe("completed");
        expect(exec("git", "rev-list", "--count", "HEAD")).toBe("1");
        expect(exec("git", "tag")).toBe("");
    }, 15000);
}

/**
 * 让隔离外审命令返回有效的只读结论
 */
function mockReview() {
    writeFileSync(join(home, "codex"), `#!${process.execPath}
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Reviewed'}}));
console.log(JSON.stringify({type:'turn.completed'}));`, {mode: 0o755});
}

test.each(["plan", "review", "proposal"])("autopilot discloses an ordinary %s decision from before external review exactly once", scenario => {
    const skill = scenario === "plan" ? "plan" : "review";
    if (scenario === "proposal") {
        env.PROPOSAL = "1";
    }
    env.SCENARIO = skill === "plan" ? "plan-proposal" : "review-decision";
    mockReview();
    const reason = skill === "plan" ? "Rank exact titles first" : "Check exact titles first";
    const {summary, jobs, runs} = run(0, ...pilot(skill === "plan" ? [{type: "decision", reason}] : undefined));
    const step = jobs.slice(1).find(job => job.skill_name === skill)!;
    expect(runs.filter(row => row.job_id === step.id).map(row => row.run_kind)).toEqual(["step", "review", "step"]);
    expect(summary.audit.filter((entry: {reason: string}) => entry.reason === reason)).toMatchObject([{stage: skill, source: "auto_policy"}]);
    const pr = readFileSync(join(home, "pr"), "utf8");
    expect(pr).toBe(`${summary.prHeader}## Summary\nSearch`);
    expect(pr.split(`- ${reason}\n`)).toHaveLength(2);
}, 15000);

test.each([false, true])("resume collects an interrupted decision before external review, with proposal: %s", withProposal => {
    const {first, runs, step} = pendingRun("review", 2147483647);
    mockReview();
    const path = join(state, "projects/app/logs", `${runs.at(-1)!.id}.json`);
    const proposal = withProposal ? {goals: [prompt]} : undefined;
    writeFileSync(path, JSON.stringify({reviewPath: join(home, "calls"), events: [{type: "decision", reason: "Keep exact titles", proposal}]}));
    const resumed = run(0, "resume", first.id);
    expect(resumed.runs.slice(runs.length).filter(row => row.job_id === step.id).map(row => row.run_kind)).toEqual(["review", "step"]);
    expect(resumed.summary.audit.filter((entry: {stage: string}) => entry.stage === "review")).toMatchObject([{reason: "Keep exact titles"}]);
    expect(readFileSync(join(home, "pr"), "utf8").split("- Keep exact titles\n")).toHaveLength(2);
}, 15000);

test("resume recovers an external review decision after the parent audit write fails", () => {
    env.SCENARIO = "review-decision";
    mockReview();
    withParaxDb(state, db => db.run(`CREATE TRIGGER reject_audit BEFORE UPDATE ON parax_jobs
        WHEN NEW.job_no=1 AND json_extract(NEW.result_summary_json,'$.audit[#-1].stage')='review'
        BEGIN SELECT RAISE(ABORT,'audit refused'); END`));
    const waiting = run(1, ...pilot());
    expect(waiting.summary.reason).toBe("audit refused");
    expect(waiting.jobs.at(-1)).toMatchObject({skill_name: "review", status: "gate_pending"});
    withParaxDb(state, db => db.run("DROP TRIGGER reject_audit"));
    const resumed = run(0, "resume", waiting.first.id);
    expect(resumed.summary.audit.filter((entry: {stage: string}) => entry.stage === "review")).toMatchObject([{reason: "Check exact titles first"}]);
    expect(readFileSync(join(home, "pr"), "utf8").split("- Check exact titles first\n")).toHaveLength(2);
}, 15000);

test.each(["review-breaker", "repeat-review"])("a repair failure is counted before each external review handoff: %s", scenario => {
    publish();
    env.SCENARIO = scenario;
    mockReview();
    const result = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(result.summary.guard.tripped).toBe("same_defect_limit");
    const expected = scenario === "repeat-review" ? ["step", "review", "step", "review", "step"] : ["step", "review", "step"];
    expect(result.runs.map(r => String(r.run_kind))).toEqual(expected);
});

test("the first published Plan preserves its retry and repair counts when locking scope", () => {
    env.SCENARIO = "plan-retry";
    const result = run(1, ...pilot());
    expect(result.summary.guard.technicalRetries).toBe(1);
    expect(result.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(result.summary.lastRun).toBe(result.runs[0]!.id);
    delete env.SCENARIO;
    const resumed = run(0, "resume", result.first.id);
    expect(resumed.runs.slice(0, 2).map(row => row.job_id)).toEqual([result.summary.step, result.summary.step]);
    expect(resumed.summary.guard.technicalRetries).toBe(1);
    expect(resumed.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(resumed.summary.url).toBe(url);
}, 15000);

test("a 503 repair cannot backfill the failed attempt from its passing unit test", () => {
    env.SCENARIO = "tested-repair";
    const stopped = run(1, ...pilot());
    expect(stopped.jobs.at(-1)!.skill_name).toBe("implement");
    delete env.SCENARIO;
    const resumed = run(0, "resume", stopped.first.id);
    expect(resumed.runs[stopped.runs.length]).toMatchObject({job_id: stopped.summary.step, status: "ok"});
    expect(resumed.summary.guard.technicalRetries).toBe(1);
    expect(resumed.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(resumed.summary.url).toBe(url);
}, 15000);

test("a 503 with a repair event returns before any retry and accounts for it once", () => {
    env.SCENARIO = "recover-repair";
    const stopped = run(1, ...pilot());
    expect(stopped.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(stopped.runs.filter(r => r.job_id === stopped.summary.step)).toHaveLength(1);
    env.SCENARIO = "again";
    const result = run(1, "resume", stopped.first.id);
    expect(result.summary.guard.failures["S1::exact_match"]).toEqual([
        {patch: "one.patch", failureLog: "one.log"}, {patch: "two.patch", failureLog: "two.log"},
    ]);
    expect(result.summary.guard.technicalRetries).toBe(1);
}, 15000);

test.each(["auto", "autopilot"])("%s Ship returns a QA revision before launching PR preparation", mode => {
    env.SCENARIO = "ship-qa-revision";
    if (mode === "auto") {
        publish();
    }
    const result = run(0, ...mode === "auto" ? ["orchestrate", "--mode", "auto", "--accept", accept()] : pilot());
    expect(result.first.status).toBe("gate_pending");
    expect(result.summary.awaitingRevision).toBeTrue();
    expect(result.runs.filter(r => r.job_id === result.summary.step)).toHaveLength(1);
    expect(existsSync(join(home, "pr"))).toBeFalse();
    appendEvent(state, "app", createDecision({source: "user", session: result.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.SCENARIO;
    const resumed = run(0, "resume", result.first.id);
    expect(resumed.jobs.at(-1)).toMatchObject({id: result.summary.step, status: "completed"});
    expect(resumed.runs).toHaveLength(result.runs.length + 1);
    expect(resumed.summary.url).toBe(url);
}, 15000);

test("auto stops a drifting PR decision before writing shipped", () => {
    publish();
    env.SCENARIO = "auto-ship-drift";
    const result = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(result.summary.guard.stop.type).toBe("drift_blocked");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
}, 15000);

test("a design phase checkpoint still needs a review even if ui is false", () => {
    publish();
    env.SCENARIO = "design-checkpoint";
    env.OMIT = "plan-design-review";
    const result = run(1, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(result.summary.reason).toBe("Missing selected phase review");
    expect(result.jobs.at(-1)!.skill_name).toBe("plan-design-review");
});

test("auto excludes a not-applicable design review from engineering evidence", () => {
    publish();
    env.SCENARIO = "no-ui";
    const result = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(result.jobs[2]).toMatchObject({skill_name: "plan-design-review", status: "completed"});
    expect(JSON.parse(result.jobs[2]!.assignment).receipt).toContain("{ui:false}");
    expect(result.summary.reviews).toEqual(phases);
    expect(result.summary.url).toBe(url);
}, 15000);

test("an approved Implement branch switch reaches the parent and all subsequent stages", () => {
    env.SCENARIO = "switch";
    const result = run(0, ...pilot());
    expect(result.first.worktree_branch).toBe("topic");
    expect(result.jobs.slice(-4).map(j => j.worktree_branch)).toEqual(["topic", "topic", "topic", "topic"]);
    expect(result.summary.url).toBe(url);
}, 15000);

test.each(["parallel", "single"])("a signed revision after %s delivery rechecks engineering on its first Implement", lane => {
    publish(lane === "parallel");
    env.REVIEW_EVENTS = JSON.stringify([{...revision, changeType: "architecture"}]);
    const dispatch = lane === "parallel" ? ["--parallel", join(home, "dispatch"), "--approve"] : [];
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", accept(), ...dispatch);
    delete env.REVIEW_EVENTS;
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    env.SCENARIO = "queue-implement";
    const queued = run(0, "resume", waiting.first.id);
    expect(queued.jobs.at(-1)).toMatchObject({skill_name: "implement", status: "queued"});
    expect(queued.summary.lane).toBe("single");
    withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(2));
        db.run("UPDATE parax_reviews SET status='issues_open' WHERE kind='plan-eng-review'");
    });
    const result = run(1, "resume", waiting.first.id);
    expect(result.summary.reason).toBe("Current clean engineering review required");
    expect(result.runs).toEqual(queued.runs);
}, 15000);

test("a queued first Implement must still have clean engineering evidence at launch", () => {
    env.SCENARIO = "queue-implement";
    const waiting = run(0, ...pilot());
    expect(waiting.jobs.at(-1)).toMatchObject({skill_name: "implement", status: "queued"});
    withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(2));
        db.run("UPDATE parax_reviews SET status='issues_open' WHERE kind='plan-eng-review'");
    });
    const result = run(1, "resume", waiting.first.id);
    expect(result.summary.reason).toBe("Current clean engineering review required");
    expect(result.runs).toEqual(waiting.runs);
}, 15000);

test.each([
    ["scope", phases], ["design", ["plan-design-review", "plan-case-review", "plan-eng-review"]],
    ["behavior", ["plan-case-review", "plan-eng-review"]], ["architecture", ["plan-eng-review"]],
] as const)("a signed %s revision at Review reruns the affected phases and all delivery steps", (changeType, expected) => {
    publish();
    env.REVIEW_EVENTS = JSON.stringify([{...revision, changeType}, {type: "cross_stage_rework"}]);
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    const revised = changeType === "scope" ? scoped.replace("Search", "Rank results") : body.replace("## Implementation Tasks", "## Next Steps\nUpdate search\n\n## Implementation Tasks");
    seedPlan(join(state, "projects/app"), key, revised, "feature");
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.REVIEW_EVENTS;
    const result = run(0, "resume", waiting.first.id);
    expect(result.jobs.slice(waiting.jobs.length).map(j => j.skill_name)).toEqual([...expected, ...delivery]);
    expect(result.summary.guard.crossStageReworks).toBe(1);
    expect(result.jobs[waiting.jobs.length - 1]!.status).toBe("blocked");
    expect(result.summary.guard.approvals.at(-1)).toMatchObject({gate: "autoplan_final_approve", gateVersion: 2});
    expect(result.summary.url).toBe(url);
}, 15000);

test.each([false, true])("a no-UI scope revision keeps design review to remove approved references before Case, interrupted: %s", interrupted => {
    env.REVIEW_EVENTS = JSON.stringify([{...revision, changeType: "scope"}]);
    const waiting = run(0, ...pilot());
    delete env.REVIEW_EVENTS;
    const mockup = {screen: "Search", path: "/designs/search/variant-A.png", direction: "Compact", notes: "Inline"};
    seedPlan(join(state, "projects/app"), key, replaceApprovedMockups(scoped, {mockups: [mockup]}), "feature");
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    env.SCENARIO = "clear-mockups";
    if (interrupted) {
        env.INTERRUPT_DESIGN = "1";
        const paused = run(1, "resume", waiting.first.id);
        expect(paused.summary.pending[0]).toBe("plan-design-review");
        expect(JSON.parse(paused.jobs.at(-1)!.result_summary_json!).receipt).toEqual({ui: false});
        expect(readStoredPlan(state, ref).approvedMockups).toEqual([]);
    }
    const result = run(0, "resume", waiting.first.id);
    expect(result.runs.filter(call => call.job_id === result.jobs[waiting.jobs.length + 1]!.id)).toHaveLength(1);
    expect(result.jobs.slice(waiting.jobs.length).map(job => job.skill_name)).toEqual([
        "plan-review", "plan-design-review", "plan-case-review", "plan-eng-review", ...delivery,
    ]);
    expect(readStoredPlan(state, ref).approvedMockups).toEqual([]);
    expect(result.summary.reviews).toEqual([...phases, "qa"]);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT run_id FROM parax_phase_tasks WHERE phase='plan-design-review'").all())).toEqual([]);
    expect(result.summary.url).toBe(url);
}, 15000);

test("only a signed direct successor releases the old step and rewinds all reviews", () => {
    publish();
    env.REVIEW_EVENTS = JSON.stringify([{...revision, changeType: "architecture"}]);
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    delete env.REVIEW_EVENTS;
    const project = join(state, "projects/app");
    const unrelated = seedPlan(project, key.replace("123000", "123001"), body, "feature");
    const session = waiting.first.batch_id;
    appendEvent(state, "app", createDecision({source: "user", session, decision: `Plan Accept v2 ${unrelated}`}, {}));
    const pending = run(0, "resume", session);
    expect(pending.first.status).toBe("gate_pending");
    expect(pending.summary).toMatchObject({planPath: ref, awaitingRevision: true, step: waiting.summary.step});
    expect(pending.runs).toEqual(waiting.runs);
    const successor = seedPlan(project, key.replace("123000", "123003"), body.replace("Search", `Search\n\nSupersedes: ${key}`), "feature");
    appendEvent(state, "app", createDecision({source: "user", session, decision: `Plan Accept v2 ${successor}`}, {}));
    env.STOP_EVENT = JSON.stringify({type: "decision", reason: "Review the replacement"});
    const revised = run(0, "resume", session);
    expect(revised.summary.planPath).toBe(successor);
    expect(revised.summary.awaitingRevision).toBeUndefined();
    expect(revised.summary.pending).toEqual(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review", ...delivery]);
    expect(revised.jobs[waiting.jobs.length - 1]!.status).toBe("blocked");
    expect(revised.jobs.at(-1)!.skill_name).toBe("plan-review");
    expect(JSON.parse(revised.jobs.at(-1)!.result_summary_json!).planPath).toBe(successor);
}, 15000);

test("a changed Plan at Ship defaults to full review and waits for a new clean engineering result", () => {
    env.SCENARIO = "ship-revise";
    const waiting = run(0, ...pilot());
    seedPlan(join(state, "projects/app"), key, scoped.replace("Search", "Rank results"), "feature");
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    env.SCENARIO = "open-ui";
    const result = run(1, "resume", waiting.first.id);
    expect(result.summary.audit.at(-2)).toMatchObject({stage: "ship", reason: "Keep the PR title"});
    const phasesAfterRevision = result.jobs.slice(waiting.jobs.length);
    expect(phasesAfterRevision.map(j => j.skill_name)).toEqual(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"]);
    expect(JSON.parse(phasesAfterRevision[0]!.assignment).prHeader).toBeUndefined();
    expect(result.summary.reason).toBe("Current clean engineering review required");
    expect(result.summary.guard.approvals.at(-1)).toMatchObject({gate: "plan_accept", gateVersion: 2});
    expect(existsSync(join(home, "pr"))).toBeFalse();
}, 15000);

test("a failed parent checkpoint rolls back the revision, run cursor and pending events together", () => {
    publish();
    withParaxDb(state, db => db.run(`CREATE TRIGGER reject_revision BEFORE UPDATE ON parax_jobs
        WHEN NEW.job_no=1 AND json_extract(NEW.result_summary_json,'$.awaitingRevision')=1
        BEGIN SELECT RAISE(ABORT,'checkpoint refused'); END`));
    env.STOP_EVENT = JSON.stringify(revision);
    const child = Bun.spawnSync([process.execPath, join(root, "bin/parax.ts"), "orchestrate", "--mode", "auto", "--accept", accept()], {env, cwd: repo});
    expect(child.exitCode).toBe(1);
    const parent = run(0, "status");
    expect(parent.summary.guard.anchor.gateVersion).toBe(1);
    expect(parent.summary.lastRun).toBeUndefined();
    expect(parent.summary.remainingEvents).toBeUndefined();
    expect(parent.summary.remainingStage).toBeUndefined();
    expect(parent.summary.awaitingRevision).toBeUndefined();
    withParaxDb(state, db => db.run("DROP TRIGGER reject_revision"));
    const resumed = run(0, "resume", parent.first.id);
    expect(resumed.summary).toMatchObject({awaitingRevision: true, remainingEvents: [], lastRun: resumed.runs[0]!.id,
        guard: {planRevisions: 1, anchor: {gateVersion: 2}}});
    expect(resumed.runs).toHaveLength(1);
});

test("a failed Plan with an in-scope proposal waits before launching external review", () => {
    env.SCENARIO = "failed-proposal";
    mockReview();
    const waiting = run(0, ...pilot());
    expect(waiting.first.status).toBe("gate_pending");
    expect(waiting.runs).toMatchObject([{run_kind: "step", status: "failed", exit_code: 1}]);
    expect(waiting.summary.audit).toMatchObject([{stage: "plan", reason: "Use the existing search index"}]);
});

test("an initial Plan proposal dropping exclusions stops before external review", () => {
    env.SCENARIO = "plan-proposal";
    writeFileSync(join(home, "codex"), "#!/bin/sh\nexit 2\n", {mode: 0o755});
    const result = run(1, ...pilot([{type: "outside_review", proposal: {exclusions: []}}]));
    expect(result.summary.guard.stop.type).toBe("drift_blocked");
    expect(result.runs.map(r => r.run_kind)).toEqual(["step"]);
});

test("an unreadable first Plan still accounts for the hard stop and network interruption", () => {
    env.SCENARIO = "unpublished";
    const result = run(1, ...pilot([hardStop]));
    expect(result.summary.guard).toMatchObject({stop: hardStop, technicalRetries: 1});
    expect(result.summary.reason).toBe(`UNREADABLE_PLAN: ${key}`);
    expect(run(1, "resume", result.first.id).runs).toEqual(result.runs);
});

test("a deferred proposal is checked against the first Plan once publication completes", () => {
    env.SCENARIO = "unpublished";
    const waiting = run(1, ...pilot([{type: "decision", reason: "Change scope", proposal: {exclusions: []}}]));
    seedPlan(join(state, "projects/app"), key, scoped, "feature");
    const result = run(1, "resume", waiting.first.id);
    expect(result.summary.guard.stop).toEqual({type: "drift_blocked"});
    expect(result.summary.guard.technicalRetries).toBe(1);
    expect(result.runs).toEqual(waiting.runs);
});

test("a failed Review with a published result still returns to Implement exactly once", () => {
    env.SCENARIO = "failed-rework";
    env.REVIEW_EVENTS = JSON.stringify([{type: "cross_stage_rework"}]);
    const stopped = run(1, ...pilot());
    expect(stopped.summary.guard).toMatchObject({crossStageReworks: 1, technicalRetries: 1});
    delete env.SCENARIO;
    delete env.REVIEW_EVENTS;
    const result = run(0, "resume", stopped.first.id);
    expect(result.jobs.slice(stopped.jobs.length).map(j => j.skill_name)).toEqual(delivery);
    expect(result.summary.guard.crossStageReworks).toBe(1);
    expect(result.summary.url).toBe(url);
}, 15000);

test("a signed wording revision after an approved branch switch stays bound to the same Plan", () => {
    env.SCENARIO = "switch";
    env.REVIEW_EVENTS = JSON.stringify([{...revision, changeType: "wording"}]);
    const waiting = run(0, ...pilot());
    expect(waiting.first.worktree_branch).toBe("topic");
    delete env.REVIEW_EVENTS;
    appendEvent(state, "app", createDecision({source: "user", scope: "branch", branch: "topic", session: waiting.first.batch_id,
        decision: `Plan Accept v2 ${ref}`}, {}));
    const result = run(0, "resume", waiting.first.id);
    expect(result.jobs.slice(waiting.jobs.length).map(j => j.skill_name)).toEqual(["qa", "ship"]);
    expect(result.jobs[waiting.jobs.length - 1]).toMatchObject({id: waiting.jobs.at(-1)!.id, status: "completed"});
    expect(result.runs.filter(row => row.job_id === waiting.jobs.at(-1)!.id)).toHaveLength(1);
    const {evidence} = JSON.parse(result.jobs[waiting.jobs.length - 1]!.result_summary_json!);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT id FROM parax_reviews WHERE kind='review'").all())).toEqual([{id: evidence.reviewId}]);
    expect(result.summary.url).toBe(url);
}, 15000);

test.each(["dirty", "blocked"])("a completed parallel batch does not exempt a %s parent on resume", condition => {
    publish(true);
    env.REVIEW_EVENTS = JSON.stringify([{type: "cross_stage_rework"}]);
    env.SCENARIO = "failed-rework";
    const {first, summary, runs} = run(1, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", join(home, "dispatch"), "--approve");
    expect(summary.parallelBatch).toBeDefined();
    expect(summary.parallel).toBeUndefined();
    if (condition === "dirty") {
        writeFileSync(join(repo, "unknown"), "untracked");
    } else {
        delete summary.reworkPending;
        withParaxDb(state, db => replaceJobSummary(db, first, JSON.stringify(summary)));
    }
    const resumed = run(1, "resume", first.id);
    expect(resumed.runs).toEqual(runs);
    if (condition === "dirty") {
        expect(resumed.summary.guard.stop).toEqual({type: "hard_stop", reason: "unknown_dirty_tree"});
    } else {
        expect(resumed.summary).toEqual(summary);
    }
}, 15000);

test("resuming delivery after a completed parallel batch restores the parent monitor", () => {
    publish(true);
    env.REVIEW_EVENTS = JSON.stringify([revision]);
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", accept(), "--parallel", join(home, "dispatch"), "--approve");
    expect(waiting.summary.parallelBatch).toBeDefined();
    delete env.REVIEW_EVENTS;
    withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(1));
        db.run("UPDATE parax_user_configs SET monitor_enabled=1");
    });
    env.TMUX = "test";
    writeFileSync(join(home, "tmux"), '#!/bin/sh\nif [ "$1" = "display-message" ]; then echo "0 100 32"; fi\necho "$@" >> "$HOME/tmux.log"\n', {mode: 0o755});
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    expect(run(0, "resume", waiting.first.id).summary.url).toBe(url);
    expect(readFileSync(join(home, "tmux.log"), "utf8")).toContain(`--batch ${waiting.first.batch_id}`);
}, 15000);

test("an interrupted drifting proposal blocks both parent and exited step", () => {
    const {first, step, runs} = pendingRun("auto", 2147483647);
    const path = join(state, "projects/app/logs", `${runs.at(-1)!.id}.json`);
    writeFileSync(path, JSON.stringify({events: [{type: "outside_review", proposal: {goals: ["Change API"]}}]}));
    const result = run(1, "resume", first.id);
    expect(result.summary.guard.stop).toEqual({type: "drift_blocked"});
    expect(result.jobs.at(-1)).toMatchObject({id: step.id, status: "blocked"});
    expect(result.runs.at(-1)!.status).toBe("interrupted");
    expect(result.active).toBe(0);
}, 15000);

test("a signed Implement checkpoint backfills once without repeating its assumption", () => {
    env.SCENARIO = "implement-revision";
    const waiting = run(0, ...pilot());
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.SCENARIO;
    const result = run(0, "resume", waiting.first.id);
    expect(result.runs.filter(row => row.job_id === waiting.summary.step)).toHaveLength(1);
    const verification = JSON.parse(result.jobs.find(job => job.id === waiting.summary.step)!.result_summary_json!).evidence;
    expect(verification).toMatchObject({summary: "Feature tests passed; title matching covered.", testId: expect.any(String), cwd: "."});
    const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(calls.filter(call => call.verification)).toMatchObject([{skill: "review", verification}]);
    expect(result.summary.assumptions).toEqual(["Use case-sensitive search", "Use the tested tree"]);
    expect(result.summary.url).toBe(url);
}, 15000);

test.each(["auto", "autopilot"])("%s rejects a stale Ship proposal before recording shipped", mode => {
    env.REVIEW_EVENTS = JSON.stringify([revision]);
    if (mode === "auto") {
        publish();
    }
    const waiting = run(0, ...mode === "auto" ? ["orchestrate", "--mode", "auto", "--accept", accept()] : pilot());
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.REVIEW_EVENTS;
    env.SCENARIO = "old-proposal";
    const result = run(0, "resume", waiting.first.id);
    expect(result.first.status).toBe("gate_pending");
    expect(result.summary.guard.anchor.gateVersion).toBe(2);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
}, 15000);

test("an approved switch survives a repair failure in the same Implement receipt", () => {
    env.SCENARIO = "switch-repair";
    const result = run(0, ...pilot());
    expect(result.first.worktree_branch).toBe("topic");
    expect(result.jobs.filter(j => j.skill_name === "implement").map(j => j.worktree_branch)).toEqual(["topic", "topic"]);
    expect(result.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(result.summary.url).toBe(url);
}, 15000);

test("a repair failure does not release an unanswered gate", () => {
    publish();
    env.STOP_EVENT = JSON.stringify({type: "repair_failed", caseKey: "S1", failureKind: "Exact match", title: "Search", patch: "one.patch", failureLog: "one.log"});
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    const step = waiting.jobs.at(-1)!;
    expect(waiting.first.status).toBe("gate_pending");
    expect(step).toMatchObject({id: waiting.summary.step, status: "gate_pending"});
    expect(waiting.runs).toMatchObject([{status: "ok"}]);
    delete env.STOP_EVENT;
    const unanswered = run(0, "resume", waiting.first.id);
    expect(unanswered.runs).toEqual(waiting.runs);
    expect(unanswered.first.status).toBe("gate_pending");
    appendEvent(state, "app", createDecision({source: "user", session: step.id, decision: "Approve gate 1"}, {}));
    const result = run(0, "resume", waiting.first.id);
    expect(result.runs.filter(row => row.job_id === step.id)).toHaveLength(2);
    expect(result.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(result.summary.url).toBe(url);
}, 15000);

test("a signed revision with a repair failure requires another Implement before Review", () => {
    env.SCENARIO = "revision-repair";
    const waiting = run(0, ...pilot());
    expect(waiting.summary.remainingEvents).toMatchObject([{type: "repair_failed"}]);
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.SCENARIO;
    const result = run(0, "resume", waiting.first.id);
    expect(result.jobs.slice(waiting.jobs.length).map(j => j.skill_name)).toEqual(delivery);
    expect(result.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    expect(result.summary.url).toBe(url);
}, 15000);

test.each([
    ["review", "normal"], ["review", "interrupted"], ["plan-case-review", "normal"], ["plan-case-review", "interrupted"],
    ["implement", "normal"], ["qa", "normal"],
] as const)("an unclassified revision with the same published Plan continues unfinished %s after %s exit", (skill, exit) => {
    let waiting: ReturnType<typeof run>;
    if (exit === "interrupted") {
        const {first} = pendingRun(skill, 2147483647);
        waiting = run(0, "resume", first.id);
        expect(waiting.runs.at(-1)!.status).toBe("interrupted");
    } else {
        env.UNPUBLISHED = skill;
        env.UNPUBLISHED_EVENTS = JSON.stringify([revision]);
        waiting = run(0, ...pilot());
        delete env.UNPUBLISHED;
        delete env.UNPUBLISHED_EVENTS;
    }
    expect(waiting.summary.awaitingRevision).toBeTrue();
    expect(waiting.jobs.at(-1)!.skill_name).toBe(skill);
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    const result = run(0, "resume", waiting.first.id);
    expect(result.runs.filter(row => row.job_id === waiting.jobs.at(-1)!.id)).toHaveLength(exit === "normal" ? 2 : 3);
    const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(calls.findLast(call => call.skill === skill).args.slice(-2)).toEqual(["--resume", "session"]);
    expect(result.summary.url).toBe(url);
}, 15000);

test.each(["before-body", "prepared-body", "pending-update", "push", "commit"])("signed Ship resumes before PR disclosure verification: %s", scenario => {
    env.SCENARIO = scenario;
    const waiting = run(0, ...pilot());
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    env.SCENARIO = "empty-platform";
    const result = run(0, "resume", waiting.first.id);
    expect(result.jobs.at(-1)).toMatchObject({id: waiting.summary.step, status: "completed"});
    expect(result.summary.url).toBe(url);
    expect(readFileSync(join(home, "pr"), "utf8")).toContain("human_signed: plan_accept v2");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([{status: "shipped"}]);
}, 15000);

test.each(["pending-update", "prepared-body", "push", "commit"])("a platform match cannot backfill without the signed disclosure: %s", scenario => {
    env.SCENARIO = scenario;
    const waiting = run(0, ...pilot());
    const ship = waiting.jobs.at(-1)!;
    writeFileSync(join(home, "pr"), JSON.parse(ship.result_summary_json!).receipt.body);
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.SCENARIO;
    const result = run(1, "resume", waiting.first.id);
    expect(result.summary.reason).toBe("Missing verified PR or disclosure");
    expect(result.runs).toEqual(waiting.runs);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
}, 15000);

test("the Plan worker receives the signed anchor after external review", () => {
    env.SCENARIO = "plan-proposal";
    mockReview();
    const waiting = run(0, ...pilot([revision]));
    seedPlan(join(state, "projects/app"), key, scoped.replace("Search", "Rank results"), "feature");
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    const result = run(0, "resume", waiting.first.id);
    const calls = readFileSync(join(home, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(calls[1]).toMatchObject({skill: "plan", config: {anchor: {goals: ["Rank results"], gateVersion: 2,
        exclusions: ["No API changes"], acceptanceCriteria: ["Exact matches first"]}}});
    const plan = waiting.jobs[1]!;
    expect(result.runs.filter(row => row.job_id === plan.id).map(row => row.run_kind)).toEqual(["step", "review", "step"]);
    expect(result.summary.url).toBe(url);
}, 15000);

test("a second Plan proposal uses the bound Plan before another external review", () => {
    env.SCENARIO = "repeat-proposal";
    mockReview();
    const result = run(1, ...pilot());
    expect(result.summary.guard.stop.type).toBe("drift_blocked");
    expect(result.runs.map(row => row.run_kind)).toEqual(["step", "review", "step"]);
});

test("a signed no-UI design exit needs no second call or published batch", () => {
    publish();
    env.SCENARIO = "no-ui";
    env.DESIGN_EVENTS = JSON.stringify([revision]);
    const waiting = run(0, "orchestrate", "--mode", "auto", "--accept", accept());
    expect(waiting.jobs.at(-1)!.skill_name).toBe("plan-design-review");
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    delete env.DESIGN_EVENTS;
    const result = run(0, "resume", waiting.first.id);
    expect(result.runs.filter(row => row.job_id === waiting.summary.step)).toHaveLength(1);
    expect(result.summary.reviews).toEqual(phases);
    expect(result.summary.url).toBe(url);
}, 15000);

test("a signed substantive revision after a switch requires fresh reviews on the approved branch", () => {
    env.SCENARIO = "switch";
    env.REVIEW_EVENTS = JSON.stringify([revision]);
    const waiting = run(0, ...pilot());
    delete env.REVIEW_EVENTS;
    seedPlan(join(state, "projects/app"), key, scoped.replace("Search", "Rank results"), "feature");
    appendEvent(state, "app", createDecision({source: "user", scope: "branch", branch: "topic", session: waiting.first.batch_id,
        decision: `Plan Accept v2 ${ref}`}, {}));
    const result = run(0, "resume", waiting.first.id);
    const later = result.jobs.slice(waiting.jobs.length);
    expect(later.map(job => job.skill_name)).toEqual([...phases, ...delivery]);
    expect(later.every(job => job.worktree_branch === "topic")).toBeTrue();
    expect(result.summary.guard.approvals.at(-1)).toMatchObject({gate: "autoplan_final_approve", gateVersion: 2});
    expect(result.summary.url).toBe(url);
}, 15000);

test.each(["review", "qa"])("a gated %s rework waits for approval and returns to the prior stage once", skill => {
    env.GATED_REWORK = skill;
    const waiting = run(0, ...pilot());
    delete env.GATED_REWORK;
    const step = waiting.jobs.at(-1)!;
    expect(step).toMatchObject({skill_name: skill, status: "gate_pending"});
    expect(waiting.summary.guard.crossStageReworks).toBe(1);
    expect(run(0, "resume", waiting.first.id).runs).toEqual(waiting.runs);
    appendEvent(state, "app", createDecision({source: "user", session: step.id, decision: "Approve gate 1"}, {}));
    const result = run(0, "resume", waiting.first.id);
    expect(result.jobs.slice(waiting.jobs.length).map(job => job.skill_name)).toEqual(skill === "review" ? delivery : delivery.slice(1));
    expect(result.runs.filter(row => row.job_id === step.id)).toHaveLength(1);
    expect(result.summary.guard.crossStageReworks).toBe(1);
    expect(result.summary.url).toBe(url);
}, 15000);

test("a mismatched Plan cannot drop an accompanying hard stop", () => {
    env.SCENARIO = "wrong-plan";
    const stopped = run(1, ...pilot());
    expect(JSON.parse(stopped.jobs.at(-1)!.result_summary_json!).reason).toBe("Selected Plan changed");
    expect(stopped.summary.guard.stop).toEqual(hardStop);
    expect(run(1, "resume", stopped.first.id).runs).toEqual(stopped.runs);
}, 15000);

test("a missing gate draft blocks while counting its repair failure once", () => {
    env.SCENARIO = "missing-draft";
    const stopped = run(1, ...pilot());
    expect(stopped.summary.reason).toContain("ENOENT");
    expect(stopped.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
    const resumed = run(1, "resume", stopped.first.id);
    expect(resumed.runs).toEqual(stopped.runs);
    expect(resumed.summary.guard.failures["S1::exact_match"]).toHaveLength(1);
}, 15000);

test("an architecture revision before final approval restores the first missing review", () => {
    env.UNPUBLISHED = "plan-eng-review";
    env.UNPUBLISHED_EVENTS = JSON.stringify([{...revision, changeType: "architecture"}]);
    const waiting = run(0, ...pilot());
    expect(waiting.jobs.at(-1)!.skill_name).toBe("plan-eng-review");
    withParaxDb(state, db => expect(db.run("DELETE FROM parax_reviews WHERE kind='plan-case-review'").changes).toBe(1));
    delete env.UNPUBLISHED;
    appendEvent(state, "app", createDecision({source: "user", session: waiting.first.batch_id, decision: `Plan Accept v2 ${ref}`}, {}));
    const result = run(0, "resume", waiting.first.id);
    expect(result.jobs.slice(waiting.jobs.length).map(job => job.skill_name)).toEqual(["plan-case-review", "plan-eng-review", ...delivery]);
    expect(result.summary.guard.approvals.at(-1)).toMatchObject({gate: "autoplan_final_approve", gateVersion: 2});
    expect(result.summary.url).toBe(url);
}, 15000);

test.each(["interrupted", "timeout"])("a recovered %s revision follows the approved switch before checking signatures", exit => {
    const {first, step, runs} = pendingRun("autopilot", 2147483647);
    appendEvent(state, "app", createDecision({source: "user", session: step.id, decision: "Switch to topic"}, {}));
    exec("git", "switch", "-qc", "topic");
    exec("git", "-C", join(home, "origin.git"), "branch", "topic", "HEAD");
    const last = runs.at(-1)!;
    const receipt = {events: [revision]};
    if (exit === "timeout") {
        withParaxDb(state, db => {
            finishJobRun(db, last, {status: "timeout", exit_code: null});
            transitionJobStatus(db, step.id, "running", "blocked", JSON.stringify({planPath: ref, receipt, eventRun: last.id, reason: "timeout"}));
        });
    } else {
        writeFileSync(join(state, "projects/app/logs", `${last.id}.json`), JSON.stringify(receipt));
    }
    const waiting = run(0, "resume", first.id);
    expect(waiting.summary.awaitingRevision).toBeTrue();
    expect(waiting.first.worktree_branch).toBe("topic");
    expect(waiting.jobs.at(-1)!.worktree_branch).toBe("topic");
    appendEvent(state, "app", createDecision({source: "user", scope: "branch", branch: "feature", session: first.batch_id,
        decision: `Plan Accept v2 ${ref}`}, {}));
    expect(run(0, "resume", first.id).runs).toEqual(waiting.runs);
    appendEvent(state, "app", createDecision({source: "user", scope: "branch", branch: "topic", session: first.batch_id,
        decision: `Plan Accept v2 ${ref}`}, {}));
    expect(run(0, "resume", first.id).summary.url).toBe(url);
}, 15000);
