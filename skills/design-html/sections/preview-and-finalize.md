<!-- AUTO-GENERATED from design-html/sections/preview-and-finalize.md.tmpl — do not edit directly -->
## Preview, interaction, and finalization proof

For standalone HTML, run the production inliner and reject missing or duplicate sentinels. Confirm the
output contains one `data-parax-pretext="0.0.8"` script, `var Pretext=`, and no Pretext CDN, module
import, or external script source. Use only the current 0.0.8 signatures and line fields.

Load the output through `parax-browser.ts load-html`. Exercise the primary interaction with the same
browser CLI used by Design Review. Check accessibility snapshot, Console, network, and relevant DOM
or CSS values. Then capture responsive evidence at exactly 375, 768, 1024, and 1440. A missing width,
failed browser launch, skipped interaction, Console error, external Pretext request, clipped content,
or horizontal overflow is a failed preview, not an unchecked pass.

At each width verify:

- positive operational Pretext line count and height for measured text;
- line-height arithmetic and rendered-height agreement within rounding tolerance;
- non-increasing wrapping as width grows;
- no clipped controls or content overflow;
- focus, labels, primary action, loading/error/empty state behavior, and responsive navigation.

Fix the staged artifact and repeat the complete affected checks. Keep all evidence inside the exact
run or its declared evidence directory. Do not copy the staged output into application source.

Before finalization, compare the current file with the frozen source and acceptance checks. The final
approval identifies this exact file, output type, and run. Framework finalization must leave a valid
`dependencies.json` containing only `@chenglou/pretext: 0.0.8`; standalone finalization must not
require a package dependency.
