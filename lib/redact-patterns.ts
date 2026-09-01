/*
 * @fileoverview 定义决定日志敏感信息扫描使用的固定模式
 */

export type SensitiveTier = "HIGH" | "MEDIUM" | "LOW";

export interface SensitivePattern {
    id: string;
    tier: SensitiveTier;
    regex: RegExp;
    validate?: (span: string, match: RegExpExecArray) => boolean;
    nearRegex?: RegExp;
    nearWindow?: number;
}

// 环境变量名称需要具备凭证语义
const ENV_NAME = /^[ \t]*(?:export[ \t]+)?["']?([A-Za-z0-9_.-]*?(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|DSN|AUTH|COOKIE|SESSION|PRIVATE))["']?[ \t]*[:=]/i;
const ENV_SUFFIX = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|DSN|AUTH|COOKIE|SESSION|PRIVATE)$/i;
const CREDENTIAL_PREFIX = /(api|auth|access|secret|private|app|client|server|master|admin|signing|encryption|session|csrf|jwt|oauth|bearer)$/i;
const STRUCTURAL_PLACEHOLDERS = [/^your[_-]/i, /^<[^>]*>$/, /^\*+$/, /^x{6,}$/i];
const WORD_PLACEHOLDERS = [
    /example/i,
    /^pass(word)?$/i,
    /^changeme$/i,
    /^redacted/i,
    /^placeholder/i,
    /^dummy/i,
    /^fake/i,
    /test[_-]?(key|token|secret)/i,
];
const URL_PASSWORD_PLACEHOLDERS = new Set([
    "PASSWORD",
    "PASS",
    "PASSWD",
    "YOUR_PASSWORD",
    "DB_PASSWORD",
    "MY_PASSWORD",
    "CHANGEME",
    "CHANGE_ME",
    "PLACEHOLDER",
    "REDACTED",
    "EXAMPLE",
]);
const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const PARCEL = /\b\d{2}-\d{4,8}[.\-]\d{3,4}\b/g;

/**
 * 判断匹配内容是否为示例占位符
 * @param span 匹配内容
 * @returns 是否为占位符
 */
export function isPlaceholderSpan(span: string): boolean {
    if (STRUCTURAL_PLACEHOLDERS.some((regex) => regex.test(span))) {
        return true;
    }
    const compound = span.includes("://") || span.includes("@");
    return !compound && WORD_PLACEHOLDERS.some((regex) => regex.test(span));
}

/**
 * 计算字符串的香农熵
 * @param value 待计算内容
 * @returns 每个字符的熵值
 */
function shannonEntropy(value: string): number {
    if (value.length === 0) {
        return 0;
    }
    const frequencies = new Map<string, number>();
    for (const character of value) {
        frequencies.set(character, (frequencies.get(character) ?? 0) + 1);
    }
    let result = 0;
    for (const count of frequencies.values()) {
        const probability = count / value.length;
        result -= probability * Math.log2(probability);
    }
    return result;
}

/**
 * 判断环境变量名称是否表达凭证含义
 * @param fullMatch 完整赋值文本
 * @returns 名称是否符合凭证语义
 */
function isCredentialEnvName(fullMatch: string): boolean {
    const name = ENV_NAME.exec(fullMatch)?.[1];
    if (!name) {
        return false;
    }
    const suffix = ENV_SUFFIX.exec(name)?.[1];
    if (!suffix) {
        return false;
    }
    const prefix = name.slice(0, name.length - suffix.length);
    return prefix.length === 0
        || /[_.\-]$/.test(prefix)
        || !/[a-z]/.test(name)
        || CREDENTIAL_PREFIX.test(prefix);
}

/**
 * 判断网址密码是否为明确占位内容
 * @param span 带认证信息的网址
 * @returns 密码是否为占位内容
 */
function urlPasswordIsPlaceholder(span: string): boolean {
    const password = span.match(/:\/\/[^:]+:([^@]+)@/)?.[1] ?? "";
    return password.length === 0
        || /^(\$\{.+\}|\$[A-Z_][A-Z0-9_]*)$/.test(password)
        || URL_PASSWORD_PLACEHOLDERS.has(password)
        || STRUCTURAL_PLACEHOLDERS.some((regex) => regex.test(password));
}

/**
 * 校验信用卡号码的 Luhn 校验位
 * @param span 待校验号码
 * @returns 校验位是否有效
 */
function luhnValid(span: string): boolean {
    const digits = span.replace(/[ \-]/g, "");
    if (!/^\d{13,19}$/.test(digits)) {
        return false;
    }
    let sum = 0;
    let alternate = false;
    for (let index = digits.length - 1; index >= 0; index--) {
        let digit = Number(digits[index]);
        if (alternate) {
            digit *= 2;
            if (digit > 9) {
                digit -= 9;
            }
        }
        sum += digit;
        alternate = !alternate;
    }
    return sum % 10 === 0;
}

/**
 * 判断地址是否为公网 IPv4
 * @param span 待校验地址
 * @returns 是否为公网地址
 */
function isPublicIpv4(span: string): boolean {
    const octets = span.split(".").map(Number);
    if (octets.length !== 4 || octets.some((value) => value > 255)) {
        return false;
    }
    const [first, second] = octets;
    return first !== 0
        && first !== 10
        && first !== 127
        && !(first === 169 && second === 254)
        && !(first === 172 && second! >= 16 && second! <= 31)
        && !(first === 192 && second === 168)
        && !(first === 100 && second! >= 64 && second! <= 127)
        && first! < 224;
}

/**
 * 判断匹配内容是否完全位于 UUID 内
 * @param match 正则匹配结果
 * @returns 是否位于 UUID 内
 */
function insideUuid(match: RegExpExecArray): boolean {
    const span = match[1] ?? match[0];
    const relative = match[1] === undefined ? 0 : Math.max(0, match[0].indexOf(match[1]));
    const start = match.index + relative;
    const end = start + span.length;
    const from = Math.max(0, start - 40);
    const window = (match.input ?? "").slice(from, end + 40);
    UUID.lastIndex = 0;
    let uuid: RegExpExecArray | null;
    while ((uuid = UUID.exec(window)) !== null) {
        const uuidStart = from + uuid.index;
        if (start >= uuidStart && end <= uuidStart + uuid[0].length) {
            return true;
        }
    }
    return false;
}

/**
 * 判断号码是否为紧凑时间戳
 * @param span 待校验号码
 * @returns 是否为有效时间戳形状
 */
function isCompactTimestamp(span: string): boolean {
    if (!/^\d{14}$/.test(span)) {
        return false;
    }
    const values = [
        Number(span.slice(0, 4)),
        Number(span.slice(4, 6)),
        Number(span.slice(6, 8)),
        Number(span.slice(8, 10)),
        Number(span.slice(10, 12)),
        Number(span.slice(12, 14)),
    ];
    const [year, month, day, hour, minute, second] = values;
    return year! >= 1900 && year! <= 2999
        && month! >= 1 && month! <= 12
        && day! >= 1 && day! <= 31
        && hour! <= 23 && minute! <= 59 && second! <= 59;
}

/**
 * 判断号码是否为地块编号
 * @param span 待校验号码
 * @param match 正则匹配结果
 * @returns 是否为地块编号
 */
function isParcelId(span: string, match: RegExpExecArray): boolean {
    if (/^\d{2}-\d{4,8}\.\d{3,4}$/.test(span)) {
        return true;
    }
    if (!/^\d{10,14}$/.test(span)) {
        return false;
    }
    const relative = match[1] === undefined ? 0 : Math.max(0, match[0].indexOf(match[1]));
    const start = match.index + relative;
    const window = (match.input ?? "").slice(Math.max(0, start - 400), start + span.length + 400);
    PARCEL.lastIndex = 0;
    let parcel: RegExpExecArray | null;
    while ((parcel = PARCEL.exec(window)) !== null) {
        if (parcel[0].replace(/\D/g, "") === span) {
            return true;
        }
    }
    return false;
}

/**
 * 判断加密货币地址是否具备有效形状
 * @param span 待校验地址
 * @returns 地址形状是否有效
 */
function looksLikeWallet(span: string): boolean {
    if (/^0x[a-fA-F0-9]{40}$/.test(span)) {
        return !/^(.)\1{39}$/.test(span.slice(2).toLowerCase());
    }
    return span.length >= 26 && span.length <= 62;
}

export const SENSITIVE_PATTERNS: readonly SensitivePattern[] = [
    {id: "aws.access_key", tier: "HIGH", regex: /\b(AKIA[0-9A-Z]{16})\b/},
    {id: "aws.secret_key", tier: "HIGH", regex: /\b([A-Za-z0-9/+=]{40})\b/, nearRegex: /aws.{0,3}secret.{0,3}access.{0,3}key/i, nearWindow: 100},
    {id: "github.pat", tier: "HIGH", regex: /\b(ghp_[A-Za-z0-9]{36})\b/},
    {id: "github.oauth", tier: "HIGH", regex: /\b(gho_[A-Za-z0-9]{36})\b/},
    {id: "github.server", tier: "HIGH", regex: /\b(ghs_[A-Za-z0-9]{36})\b/},
    {id: "github.fine_grained", tier: "HIGH", regex: /\b(github_pat_[A-Za-z0-9_]{82})\b/},
    {id: "gitlab.token", tier: "HIGH", regex: /\b(gl(?:pat|ptt|dt)-[A-Za-z0-9_-]{20,})\b/},
    {id: "huggingface.token", tier: "HIGH", regex: /\b(hf_[A-Za-z0-9]{30,})\b/},
    {id: "npm.token", tier: "HIGH", regex: /\b(npm_[A-Za-z0-9]{36})\b/},
    {id: "digitalocean.token", tier: "HIGH", regex: /\b(dop_v1_[a-f0-9]{64})\b/},
    {id: "gcp.service_account", tier: "HIGH", regex: /("private_key"\s*:\s*"-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)/, nearRegex: /"private_key_id"/, nearWindow: 300},
    {id: "anthropic.key", tier: "HIGH", regex: /\b(sk-ant-[A-Za-z0-9_\-]{20,})\b/},
    {id: "openai.key", tier: "HIGH", regex: /\b(sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,})\b/},
    {id: "sendgrid.key", tier: "HIGH", regex: /\b(SG\.[A-Za-z0-9_\-]{22}\.[A-Za-z0-9_\-]{43})\b/},
    {id: "stripe.secret", tier: "HIGH", regex: /\b(sk_live_[A-Za-z0-9]{24,})\b/},
    {id: "slack.token", tier: "HIGH", regex: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/},
    {id: "slack.webhook", tier: "HIGH", regex: /(https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{24})/},
    {id: "discord.webhook", tier: "HIGH", regex: /(https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/[0-9]{17,20}\/[A-Za-z0-9_\-]{60,})/},
    {id: "twilio.auth_token", tier: "HIGH", regex: /\b([a-f0-9]{32})\b/, nearRegex: /\bAC[a-f0-9]{32}\b/, nearWindow: 200},
    {id: "google.oauth_client_secret", tier: "HIGH", regex: /\b(GOCSPX-[A-Za-z0-9_-]{20,40})(?![A-Za-z0-9_-])/, validate: (span) => !isPlaceholderSpan(span)},
    {id: "telegram.bot_token", tier: "HIGH", regex: /\b([0-9]{6,16}:A[A-Za-z0-9_-]{34})(?![A-Za-z0-9_-])/, validate: (span) => !isPlaceholderSpan(span)},
    {id: "pem.private_key", tier: "HIGH", regex: /(-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----)/},
    {id: "db.url_with_password", tier: "HIGH", regex: /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/@]+:[^@\s/]+@[^\s/]+)/, validate: (span) => !urlPasswordIsPlaceholder(span)},
    {id: "creds.basic_auth_url", tier: "HIGH", regex: /(https?:\/\/[^:\s/@]+:[^@\s/]+@[^\s/]+)/, validate: (span) => !urlPasswordIsPlaceholder(span)},
    {id: "stripe.publishable", tier: "MEDIUM", regex: /\b(pk_live_[A-Za-z0-9]{24,})\b/},
    {id: "google.api_key", tier: "MEDIUM", regex: /\b(AIza[0-9A-Za-z\-_]{35})\b/},
    {id: "jwt", tier: "MEDIUM", regex: /\b(eyJ[A-Za-z0-9_\-]{8,}\.eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,})\b/},
    {id: "env.kv", tier: "MEDIUM", regex: /^[ \t]*(?:export[ \t]+)?["']?[A-Za-z0-9_.-]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|DSN|AUTH|COOKIE|SESSION|PRIVATE)["']?[ \t]*[:=][ \t]*["']?([^\s'"]{8,})["']?/i, validate: (span, match) => isCredentialEnvName(match[0]) && !isPlaceholderSpan(span) && !/^\$\{?[A-Za-z_]/.test(span) && shannonEntropy(span) >= 3},
    {id: "auth.bearer", tier: "MEDIUM", regex: /\bBearer[ \t]+([A-Za-z0-9._~+/=-]{20,})\b/, nearRegex: /authorization/i, nearWindow: 80, validate: (span) => !isPlaceholderSpan(span) && !/^\$\{?[A-Za-z_]/.test(span) && shannonEntropy(span) >= 3},
    {id: "pii.email", tier: "MEDIUM", regex: /\b([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})\b/},
    {id: "pii.phone.e164", tier: "MEDIUM", regex: /(?<![\w.])(\+?[1-9]\d{0,2}[ \-.]?\(?\d{2,4}\)?[ \-.]?\d{3,4}[ \-.]?\d{3,4})(?![\w.])/, validate: (span, match) => !insideUuid(match) && span.replace(/\D/g, "").length >= 10 && !isCompactTimestamp(span) && !isParcelId(span, match)},
    {
        id: "pii.ssn",
        tier: "MEDIUM",
        regex: /\b(\d{3}-\d{2}-\d{4})\b/,
        validate: (span) => {
            const [area, group, serial] = span.split("-");
            return area !== "000"
                && group !== "00"
                && serial !== "0000"
                && area !== "666"
                && area?.[0] !== "9";
        },
    },
    {id: "pii.cc", tier: "MEDIUM", regex: /\b((?:\d[ \-]?){13,19})\b/, validate: (span, match) => !insideUuid(match) && luhnValid(span)},
    {id: "pii.ip_public", tier: "MEDIUM", regex: /\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/, validate: (span) => isPublicIpv4(span)},
    {id: "pii.wallet", tier: "MEDIUM", regex: /\b(0x[a-fA-F0-9]{40}|bc1[a-z0-9]{25,39}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})\b/, validate: (span) => looksLikeWallet(span)},
    {id: "internal.hostname", tier: "MEDIUM", regex: /\b([a-z0-9][a-z0-9\-]*\.(?:internal|corp|local|lan|prod|staging))\b/i},
    {id: "internal.url_private", tier: "MEDIUM", regex: /(https?:\/\/(?:localhost|127\.0\.0\.1):\d{2,5}\/[^\s)]+)/},
    {id: "legal.nda_marker", tier: "MEDIUM", regex: /\b(CONFIDENTIAL|UNDER NDA|ATTORNEY[- ]CLIENT|PRIVILEGED|DO NOT DISTRIBUTE|EYES ONLY)\b/},
    {id: "legal.named_criticism", tier: "MEDIUM", regex: /\b(incompetent|negligent|fraudulent|fraud|fired|terminated|harassed|underperforming)\b/i, nearRegex: /\b[A-Z][a-z]+ [A-Z][a-z]+\b/, nearWindow: 80},
    {id: "internal.user_path", tier: "LOW", regex: /(\/(?:Users|home)\/[a-z][a-z0-9_\-]+\/[^\s)]*)/},
    {id: "hygiene.todo", tier: "LOW", regex: /\b(TODO\([^)]+\))/},
];
