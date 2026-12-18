## Implementation tests

- For shipped changes, record the old and new versions and why the change is a patch, feature or breaking change.

- List each changed behavior, its expected result, the test that asserts it and how you saw it fail before the fix or with a deliberate fault.
- Check each `// Covers:` path against the assertion. Include error cases, both themes for UI changes, and the saved artifact when an export changes. Record unmeasured states.

## Report accuracy

- What should the source data show? Include a worked example with account, region, IDs, state and totals.
- Which screens and downloaded files did you check? Record actual results for empty, failed and partial data, repeated IDs and scope changes where relevant.
- Which regression test failed before the fix? Explain any changed expected values.

## Usability

- Record automated UI results, including keyboard use, small screens and recovery after errors.
- If someone tried [the optional engineer exercise](../blob/main/tests/fixtures/REPORT-CHECK.md), record their observations separately from automated results.

## Release evidence

- Include NASA's mutation results and link each new survivor to its regression test or individual review. List any unresolved changes that block release.

List the revision, platform, passed and failed checks, skipped cases and remaining risks.
For a Windows candidate, record the archive and portable EXE hashes, the NASA Windows x64 result from `npm run rc:verify`, and the separate Windows x64 build run. Identify simulated checks and any missing coverage.
Use synthetic examples and omit sensitive data.
