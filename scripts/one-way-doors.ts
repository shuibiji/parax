/**
 * @fileoverview 判断一个问题是不是"单向门"——做了就回不了头的那种。
 *
 * 为什么要判:用户可以设置"这个问题以后别问了,直接按我上次的答案办"。
 * 但有些决定做错了撤不回来——删库、强推、改数据模型。这类问题**不许**替
 * 用户自动答,必须当面问。所以得先认出哪些是这类。
 *
 * 怎么判,三步,前面的赢:
 * 1. 问题带编号,且花名册(question-registry.ts)里登记过 → 直接用登记的
 *    单向门标记。这是最准的,人工登记过的说了算。
 * 2. 没编号、或者花名册里没有 → 拿问题的摘要去碰关键词。碰上删库、强推、
 *    改 schema、破坏性变更这类词 → 当单向门。
 * 3. 都不沾 → 当成可撤回的,放行。
 *
 * 第 2 步是兜底,不是主力:关键词只能猜个大概,漏判在所难免。真正可靠的是
 * 第 1 步。这里宁可多拦——把可撤回的误判成单向门,顶多多问用户一次;
 * 反过来漏判,用户就可能被自动答掉一个撤不回的决定。
 *
 * 谁在用:bin/parax-question-preference.ts —— 决定"这个问题能不能替用户
 * 自动答"之前,先来这里问一句。
 */
import { getQuestion } from './question-registry';

const DESTRUCTIVE_PATTERNS: RegExp[] = [
  /\brm\s+-rf\b/i,
  /\bdelete\b/i,
  /\bremove\s+(directory|folder|files?)\b/i,
  /\bwipe\b/i,
  /\bpurge\b/i,
  /\btruncate\b/i,
  /\bdrop\s+(table|database|schema|index|column)\b/i,
  /\bdelete\s+from\b/i,
  /\bforce[- ]push\b/i,
  /\boverwrite\b/i,
  /\bpush\s+--force\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bcheckout\s+--\b/i,
  /\brestore\s+\.\b/i,
  /\bclean\s+-f\b/i,
  /\bbranch\s+-D\b/i,
  /\bkubectl\s+delete\b/i,
  /\bterraform\s+destroy\b/i,
  /\brollback\b/i,
  /\brevoke\s+[\w\s]*\b(api key|token|credential|access key|password)\b/i,
  /\breset\s+[\w\s]*\b(api key|token|password|credential)\b/i,
  /\brotate\s+[\w\s]*\b(api key|token|secret|credential|access key|password)\b/i,
  /\barchitectur(e|al)\s+(change|fork|shift|decision)\b/i,
  /\bdata\s+model\s+change\b/i,
  /\bschema\s+migration\b/i,
  /\bbreaking\s+change\b/i,
];

export interface ClassifyInput {
  question_id?: string;
  summary?: string;
}

export interface ClassifyResult {
  oneWay: boolean;
  reason: 'registry' | 'keyword' | 'default-two-way';
  matched?: string;
}

export function classifyQuestion(input: ClassifyInput): ClassifyResult {
  if (input.question_id) {
    const registered = getQuestion(input.question_id);
    if (registered) {
      return { oneWay: registered.door_type === 'one-way', reason: 'registry' };
    }
  }
  if (input.summary) {
    for (const pattern of DESTRUCTIVE_PATTERNS) {
      if (pattern.test(input.summary)) {
        return { oneWay: true, reason: 'keyword', matched: pattern.toString() };
      }
    }
  }
  return { oneWay: false, reason: 'default-two-way' };
}

export function isOneWayDoor(input: ClassifyInput): boolean {
  return classifyQuestion(input).oneWay;
}
