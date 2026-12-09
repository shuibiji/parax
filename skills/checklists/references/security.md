# Security Checklist

applies-to: write-time — the plan touches auth, frontend, or a backend change expected to
exceed 100 lines; review-time — SCOPE_AUTH=true OR SCOPE_FRONTEND=true OR
(SCOPE_BACKEND=true AND diffLines > 100)

These checks use OWASP Top 10:2025 and the 2025 CWE Top 25. Apply the relevant
items to the confirmed task or the code and configuration under review. Cite
`file:line` for each finding. A source or configuration
change can prove a security defect; missing deployment or runtime facts must be
reported as a limit, not treated as proof that the configuration is safe or unsafe.

## Injection (untrusted input reaches an interpreter or sensitive sink)

- **SQL injection** — input built into a query string instead of parameterized. [CWE-89; OWASP A05]
- **OS command injection** — untrusted input can change the command the program executes. [CWE-78]
- **Code injection** — input dynamically evaluated/executed as code. [CWE-94]
- **Template injection** — input embedded into a template the engine evaluates as expressions/directives. [CWE-1336]
- **LDAP injection** — input built into an LDAP query without neutralizing special elements. [CWE-90]
- **Header injection / response splitting** — input containing CR/LF written into outgoing HTTP headers. [CWE-113]
- **Path traversal** — input used in a file path without bounds checking. [CWE-22]
- **SSRF** — untrusted input can direct a server-side request to a destination the caller should not reach. [CWE-918]
- **Open redirect** — a user-controlled link used as a redirect target. [CWE-601]
- **XXE** — an XML parser that resolves external entities on untrusted documents. [CWE-611]
- **XSS** — untrusted content rendered to a client without contextual encoding, including framework escape hatches: Rails `html_safe`/`raw`, React `dangerouslySetInnerHTML`, Vue `v-html`, Django `safe`/`mark_safe`, and direct `innerHTML` assignment. Check the actual data path and sanitization. [CWE-79; OWASP A05]

## Input validation (untrusted data enters)

- **Unvalidated input** — data crossing a trust boundary used without validation; validation failure not rejected. [CWE-20]
- **Unvalidated LLM/AI output** — values, URLs, text, or structured data from a model used downstream (DB or vector-store write, retrieval context, outbound request, rendered output, code) without validation or sanitization; treat model output as untrusted input. [OWASP LLM05:2025; CWE-1426]
- **Mass assignment** — request fields bulk-bound to an object without controlling which attributes are settable. [CWE-915]

## Access control & authentication (the code guards a resource)

- **Missing/incorrect authorization** — a request path not checked; default-allow instead of default-deny; IDOR (access another user's object by its id/key). [CWE-862, CWE-863, CWE-639; OWASP A01]
- **Improper privilege management** — privileges wrongly assigned, tracked, or checked; a user can modify their own role/permissions. [CWE-269]
- **Missing authentication for a critical function** — sensitive operation reachable without auth. [CWE-306]
- **Improper authentication** — auth check that can be bypassed; failure reveals which part was wrong. [CWE-287; OWASP A07]
- **CSRF** — a state-changing endpoint does not verify the request was intentionally made by the user (no token/origin check). [CWE-352]
- **Weak or fixated session** — session id not sufficiently random, or not invalidated/regenerated on authentication. [CWE-330, CWE-384]
- **Session/token expiration not enforced** — an expired session or token still accepted; expiry never checked. [CWE-613]
- **Missing signature verification** — a webhook payload, token, or signed blob trusted without verifying its signature. [CWE-347]

## Cryptography & secrets (the code handles crypto or secrets)

- **Broken/risky crypto algorithm** — deprecated or home-grown algorithm. [CWE-327; OWASP A04]
- **Weak or unsalted password hash** — MD5/SHA1 for sensitive data; a password hashed without salt or with a fast non-adaptive scheme. [CWE-328, CWE-759, CWE-916; OWASP A04]
- **Randomness and IV misuse** — a predictable generator supplies a security-sensitive value, or an initialization vector (IV) is fixed or reused when the encryption mode requires unpredictability or uniqueness. [CWE-330; CWE-329; OWASP A04]
- **Non-constant-time secret comparison** — a secret/token/digest compared with ordinary equality, so timing reveals information. [CWE-208]
- **Disabled certificate validation** — TLS/certificate verification turned off or hostname/expiry checks skipped. [CWE-295]
- **Hardcoded credentials** — secret/password/connection string in source. [CWE-798]

## Data exposure (the code logs/returns/handles sensitive data)

- **Sensitive info exposure** — secrets or PII in logs, error responses, or output. Check whether credentials in a URL's query or user information are exposed when the URL is logged or forwarded. [CWE-200, CWE-532]
- **Cleartext storage of sensitive data** — sensitive information stored unencrypted where unauthorized users or processes can read it. [CWE-312]
- **Error response leaks internals** — stack traces / SQL / system details returned to the client. [CWE-209]

## Unsafe deserialization, untrusted code & memory (the relevant operation occurs)

- **Unsafe deserialization** — a deserializer can instantiate unsafe types or invoke code selected by untrusted data. [CWE-502; OWASP A08]
- **Untrusted code download** — code fetched from a remote location and executed without an integrity check (signature/checksum/pin). [CWE-494]
- **Memory safety** — buffer over-read/write, use-after-free (manual-memory languages: C/C++/unsafe). [CWE-787, CWE-125, CWE-416]
- **Dangerous file upload** — accepting untrusted file types, excessive sizes, or unsafe content without the restrictions needed at storage and execution boundaries. [CWE-434; CWE-400]
