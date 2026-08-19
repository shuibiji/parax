export function captureFinalizationFailure(
    failure: unknown,
    checks: () => void,
): unknown {
    try {
        checks();
        return failure;
    } catch (error) {
        return failure ?? error;
    }
}
