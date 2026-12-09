# API Contract Checklist

applies-to: write-time — the plan touches an API / public interface (routes, endpoints,
exported functions/classes and their signatures, serialized payloads);
review-time — SCOPE_API=true

Does this change break an existing consumer — an API caller, an older client that
cannot force-update, a webhook subscriber, or code importing a public interface?
Grounded in Semantic Versioning, RFC 9457, and the Azure REST guidelines'
compatibility principle ("already-running customer workloads must not break").
Check the interface in scope and cite `file:line` for each finding.

## Breaking changes

- **Removed or renamed** — a field, endpoint, or public function/parameter that existing callers still use. [SemVer 8; Azure]
- **Changed shape or type** — response/return type changed (string→number, object→array), serialization format changed. [SemVer 8]
- **New required input** — a required parameter/field added to an existing operation; existing callers omit it. [Azure: introducing required fields]
- **Removed or narrowed enum values** — a value consumers still send or must handle disappears. [Azure: removing values from enumerations]
- **Changed method, success code, or auth requirement** — the same operation now requires a different verb or authentication, or returns a different success status. [Azure principle]
- **Narrowed input constraints** — validation tightened (range, length, format) so input that used to be accepted is now rejected. [SemVer 8; Azure principle]
- **Changed defaults or omitted-input behavior** — a default value, sort, filter, or mode silently changes what existing callers get. [Azure principle]
- **Same-schema semantic change** — a field keeps its shape but changes meaning: units, timezone, precision, ordering. [Azure principle]
- **Pagination/limit change that strands old clients** — offset→cursor switch or default page-size change without a compatible path. [Azure principle]

## Versioning

- **Breaking change outside the version contract** — an incompatible change violates the project's established versioning policy; under SemVer, an incompatible public API change requires a major version increment when X > 0 in X.Y.Z. [SemVer 8]
- **Inconsistent version handling** — routing, headers, query parameters, and version-specific behavior disagree with the established strategy. [Azure: API versioning]
- **Incomplete deprecation** — a removed or deprecated operation lacks the required sunset notice and migration path. [Azure: Deprecation]

## Error contract

- **Inconsistent error shape** — a new/changed endpoint returns an error format different from the API's own established one, or changes machine-readable error identifiers (problem `type`, error code) that consumers key on. [RFC 9457]
- **Status contradicts the payload** — a success status carrying an error body, or a status inconsistent with the error, so clients handle it incorrectly. [RFC 9457]
- **Internal information exposed** — errors disclose stack traces, queries, or sensitive implementation details to callers. [CWE-209]

## Rate limits and pagination

- **Missing established limit** — a new comparable endpoint omits the rate limit required by the API's existing contract. [Azure: Throttling]
- **Incomplete pagination contract** — changed defaults, limits, cursors, next-page information, or total counts break a consumer or disagree with documentation. Require the fields this interface actually promises. [Azure: Pagination]

## Spec & doc drift (API description artifacts)

- **Spec or example drift** — OpenAPI, schema, proto, API documentation, or request/response examples omit a new operation or still describe the old interface. Verify examples against the actual contract. [Google: Documentation]

## Non-HTTP consumers

- **Event/webhook payload changed** — subscribers still parse the old shape; message-queue or event consumers break on the new one. Check required subscriber notification and migration. [Azure principle]
- **Client adaptation missing** — older clients, clients that cannot be force-upgraded, or supported SDKs cannot use the changed interface without an unprovided adaptation. Public exported types and functions are consumer contracts too. [SemVer 8; Azure compatibility principle]
