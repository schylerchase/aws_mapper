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
Use synthetic examples and omit sensitive data.
