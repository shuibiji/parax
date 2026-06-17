# Security Checklist

applies-to: always (each item triggers only when the diff touches its scenario)

Language-agnostic security defects, grounded in OWASP Top 10:2025, OWASP Secure
Coding Practices, and CWE Top 25. For each item whose scenario the diff touches,
cite `file:line`. Skip items the diff does not touch. (Deployment/config concerns
— TLS, CORS, key rotation, MFA policy — are out of scope here; they are not
judgeable from a diff.)

## Injection (untrusted input reaches an interpreter)

- **SQL injection** — input built into a query string instead of parameterized. [CWE-89; OWASP A05]
- **OS command injection** — input passed to a shell/command. [CWE-78]
- **Code injection** — input dynamically evaluated/executed as code. [CWE-94]
- **Path traversal** — input used in a file path without bounds checking. [CWE-22]
- **SSRF** — input used to construct a request URL. [CWE-918]
- **XSS** — untrusted content rendered to a client without contextual encoding. [CWE-79; OWASP A05]

## Input validation (untrusted data enters)

- **Unvalidated input** — data from an untrusted source used without validation; validation failure not rejected. [CWE-20; OWASP Input Validation]

## Access control & authentication (the code guards a resource)

- **Missing/incorrect authorization** — a request path not checked; default-allow instead of default-deny; IDOR (access another user's object by id). [CWE-862, CWE-863; OWASP A01]
- **Missing authentication for a critical function** — sensitive operation reachable without auth. [CWE-306]
- **Improper authentication** — auth check that can be bypassed; failure reveals which part was wrong. [CWE-287; OWASP A07]
- **Weak session token** — session id not sufficiently random, or not regenerated on auth. [CWE-330; OWASP Session Management]

## Cryptography & secrets (the code handles crypto or secrets)

- **Broken/risky crypto algorithm** — deprecated or home-grown algorithm. [CWE-327; OWASP A04]
- **Weak hash** — MD5/SHA1 (or unsalted) for sensitive data. [CWE-328; OWASP A04]
- **Insufficient randomness** — predictable RNG in a security context. [CWE-330; OWASP A04]
- **Hardcoded credentials** — secret/password/connection string in source. [CWE-798; OWASP A04]

## Data exposure (the code logs/returns/handles sensitive data)

- **Sensitive info exposure** — secrets or PII in logs, error responses, or output. [CWE-200, CWE-532; OWASP A09]
- **Error response leaks internals** — stack traces / SQL / system details returned to the client. [OWASP Error Handling]

## Unsafe deserialization & memory (the relevant operation occurs)

- **Unsafe deserialization** — deserializing untrusted data. [CWE-502; OWASP A08]
- **Memory safety** — buffer over-read/write, use-after-free (manual-memory languages: C/C++/unsafe). [CWE-787, CWE-125, CWE-416]
- **Dangerous file upload** — accepting an executable/dangerous file type. [CWE-434]
