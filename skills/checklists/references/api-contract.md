# API Contract Checklist

applies-to: write-time — the plan touches an API / public interface (routes, endpoints,
exported functions/classes and their signatures, serialized payloads);
review-time — SCOPE_API=true

Does this change break an existing consumer — an API caller, an older client that
cannot force-update, a webhook subscriber, or code importing a public interface?
Grounded in Semantic Versioning, RFC 9457, and the Azure REST guidelines'
compatibility principle ("already-running customer workloads must not break").
For each item whose scenario the diff touches, cite `file:line`.

## Breaking changes (the diff alters a public interface)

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

- **Breaking change without a version bump** — an incompatible change ships inside the same major version / api-version. [SemVer 8: "MAJOR version MUST be incremented if any backward incompatible changes are introduced"]

## Error contract

- **Inconsistent error shape** — a new/changed endpoint returns an error format different from the API's own established one, or changes machine-readable error identifiers (problem `type`, error code) that consumers key on. [RFC 9457]
- **Status contradicts the payload** — a success status carrying an error body, so clients keying on status miss the failure. [RFC 9457]

## Spec & doc drift (API description artifacts)

- **Spec not updated** — OpenAPI/GraphQL schema/proto or equivalent still describes the old interface after this change (general README drift belongs to the engineering checklist). [Google: Documentation]

## Non-HTTP consumers

- **Event/webhook payload changed** — subscribers still parse the old shape; message-queue or event consumers break on the new one. [Azure principle]
