## Implementation tests

- For shipped changes, record the old and new versions and why the change is a patch, feature or breaking change.

- List each changed behavior, its expected result, the test that asserts it and how you saw it fail before the fix or with a deliberate fault.
- Check each `// Covers:` path against the assertion. Include error cases, both themes for UI changes, and the saved artifact when an export changes. Record unmeasured states and any missing human checks.

## Report accuracy

- What should the source data show? Include a worked example with account, region, IDs, state and totals.
- Which screens and downloaded files did you check? Record actual results for empty, failed and partial data, repeated IDs and scope changes where relevant.
- Which regression test failed before the fix? Explain any changed expected values.

## Usability

- Record automated UI results, including keyboard use, small screens and recovery after errors.
- For release candidates, use [the engineer exercise](../blob/main/tests/fixtures/REPORT-CHECK.md). Record unassisted completion, wrong interpretations, help needed and retest results. Mark human testing unverified if nobody participated.

## Release evidence

List the revision, platform, passed and failed checks, skipped cases and remaining risks.
Keep simulated collection, live AWS validation and portable Windows execution separate.
For a Windows candidate, record the portable EXE SHA-256, passing run and any archive comparison. Record managed-PC results separately.
Use synthetic examples and omit sensitive data.
