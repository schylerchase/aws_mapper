<p align="center">
  <img src="logo-cropped.png" alt="AWS Mapper" width="300">
</p>

<h1 align="center">AWS Network Mapper</h1>

<p align="center">
  Interactive topology visualization, compliance auditing, and infrastructure reporting for AWS environments.
</p>

<p align="center">
  <a href="https://awsmapper.vercel.app/">Live Demo</a> &middot;
  <a href="https://github.com/schylerchase/aws_mapper/releases/latest">Download Desktop App</a> &middot;
  <a href="#quick-start">Quick Start</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-2.8.46-blue" alt="Version">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="License">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Browser-lightgrey" alt="Platform">
</p>

---

## What It Does

Paste AWS CLI JSON exports (or scan directly from the desktop app) and get an interactive network map with compliance scoring, traffic flow tracing, governance rules, and exportable reports. Zero backend, zero dependencies for the browser version.

---

## Features

### Visualization
- D3.js SVG canvas with VPCs, public/private subnets, gateways, peering, transit gateways, and 25+ resource types
- Three layout modes: **Grid** (columns), **Landing Zone** (hub-spoke), **Executive Overview**
- Traffic flow tracing with SG/NACL/route table evaluation and flow analysis dashboard
- Blast radius analysis for any resource
- Multi-account and multi-region side-by-side view with region column gaps and boundary badges
- **Design Mode**: build infrastructure from scratch with a drag-and-drop palette

### Multi-Region Support
- Import multi-region AWS export folders (PowerShell `-AllRegions` output) in one click
- Automatic region detection from folder structure, ARNs, and availability zones
- Region columns with 120px gaps and pill-badge labels showing VPC counts
- Works in both the desktop app (native folder picker) and browser (File System Access API)
- Backward compatible: single-region data renders identically to before

### Compliance Engine
89 controls across 7 frameworks, evaluated against every applicable resource:

| Framework | Controls | Coverage |
|-----------|----------|----------|
| CIS Benchmarks | 7 | Network ACLs, security groups, routing |
| SOC 2 | 16 | CC6/CC7/CC8, availability, confidentiality |
| PCI DSS 4 | 15 | Network segmentation, encryption, access control |
| IAM Security | 13 | Overprivileged principals, policy analysis |
| AWS Architecture | 22 | Best practices, HA, fault tolerance |
| BUDR | 12 | Backup, uptime, disaster recovery |
| WAF | 4 | Web application firewall rules |

Full compliance dashboard with severity filtering, framework breakdowns, and remediation guidance.

### Governance Rules Engine
- Custom governance rules with visual editor
- Severity levels, auto-fix suggestions, and real-time evaluation
- Governance dashboard with per-rule pass/fail breakdown

### Backup & Disaster Recovery (BUDR)
- RTO/RPO assessment across RDS, EC2, ECS, Lambda, ElastiCache, Redshift, ALB, S3, EBS
- Three tiers: Protected, Partial, At Risk
- Export as CSV, JSON, or XLSX

### Report Builder
Modular report generator with drag-to-reorder sections, live preview, and standalone HTML export:
- Executive Summary
- Architecture Diagram (embedded SVG/PNG)
- Compliance Findings
- BUDR Assessment
- Resource Inventory
- Action Plan
- IaC Recommendations

### Flow Analysis
- Ingress/egress path mapping for all resources
- Bastion host detection and access tier classification
- Flow analysis dashboard with filtering, sorting, and pagination
- One-click trace launch from any flow entry

### Export Formats

| Format | Description |
|--------|-------------|
| PNG | Map screenshot |
| Visio (.vsdx) | Import into Visio/Lucidchart |
| Lucidchart (.lucid) | Native Lucidchart format |
| Terraform HCL / JSON | Download a single `.tf` or `.tf.json` file, or select **Modular** for a ZIP containing a root and `modules/network`. Import mode targets the generated resource addresses (Terraform 1.5+). |
| CloudFormation | YAML/JSON templates |
| HTML Report | Standalone compliance/assessment report |
| CSV / XLSX | Compliance findings and BUDR assessments |
| .awsmap | Full project save/restore |

### App versions

Use `npm run version:bump -- patch --production` for fixes.
Use `minor` for a feature and `major` for a breaking change.
Rerunning tests on unchanged files does not need a new version.

Bump once per change to the shipped app and stage the updated package, lockfile, index and README together. The earlier `preview:iteration` command already includes a patch increase. The hooks check the staged version and reject mismatches. A conventional `feat` message requires at least a minor increment. A breaking change marked with `!` or a `BREAKING CHANGE` footer requires a major increment. Keep test-only and documentation changes at the current version. A release candidate needs fresh checks against its actual EXE after a version change.

### Automatic local checks

In a trusted checkout containing `.githooks`, use a current Node.js 22 release, install dependencies with `npm ci`, and install Chromium with `npx playwright install chromium`. Run `npm run hooks:install` once per checkout. It sets this repository's `core.hooksPath` to `.githooks`, replacing any previous local hook path. Check that all three hook files are present when switching to an older branch.

Every implementation change needs a new or updated automated test in the same change. Put a line such as `// Covers: src/modules/report-html.js src/styles/main.css` immediately above the relevant `test(...)`. Name exact repository paths separated by spaces. Add or change a direct `assert` or Playwright `expect` check inside a runnable `test(...)` callback. Document the expected outcome and show that breaking it fails the test. A reviewer checks that the assertion actually exercises each named change.

The rule compares the index before commit, each destination before push (new branches use the common ancestor with local `origin/main`), and the PR against its common ancestor with the target branch. GitHub also checks pushes to the main branches against their prior revision. It recognizes top-level browser specs, unit tests, the two collector tests and the packaged desktop suite. Test fixtures, test helpers, documentation, static image/font assets, generated JS bundles and the lockfile cannot satisfy the rule by themselves. The candidate runner under `tests/rc` is implementation code.

Run `npm run test:contrast` for both themes. The suite checks the landing page, settings, workspace, help, export menus, infrastructure options, details, all dashboard tabs, report preview and saved HTML. It also measures Grid, Hub-Spoke and Executive diagrams and their exported labels. Check the per-screen JSON in Playwright output for measurements and inconclusive results. Manually inspect images, overlays and states that automation cannot measure.

- **Commit** checks staged whitespace, test links and version consistency.
- **Transfer** uses a dedicated `qa/nasa-*` branch. The hook checks the outgoing changes, then allows this destination to carry the unqualified revision. This push alone does not start Windows. Direct Codex Remote to run that exact commit in NASA's isolated workspace. There is no polling service.
- **Other pushes** require an imported NASA signature for each exact outgoing commit. Version tags must match the signed version. A missing result or changed revision blocks the push. Deletion-only updates do not require a build. GitHub's independent Linux and Windows PR checks still apply.

Keep the public Ed25519 verification value from NASA's `verification.pub` in this checkout's `mapper.nasaPublicKey` Git setting and the GitHub repository variable `MAPPER_NASA_PUBLIC_KEY`. Import only the signed result with `npm run qa:import -- "<path-to-NASA.json>"` or through standard input. Never copy the private signing key. The Dev VM is for manual use only.

Use the [engineer exercise](tests/fixtures/REPORT-CHECK.md) for an optional walkthrough with the synthetic project.

### Inspecting NASA checks

If an archived EXE run fails, inspect the failure categories in the progress log and compare them with the per-case results and exit records. Stop on a repeat failure and diagnose it before launching more work. NASA writes `blocked.json` for failed EXE stages. As long as the result is retained, the same revision with the same EXE or archive cannot start another qualification.

The next corrected candidate first replays surviving failed IDs, new cases and enough distinct cases for at least three rounds at the requested worker count. Check `replay/selection.json` for any renamed or removed IDs. Replay uses the extracted EXE, verifies visits and stops on failure. Its results stay separate. Only the full suites and subsequent signature verification qualify the candidate.

Windows desktop comparisons use the reviewed SHA-256 values in `tests/rc/desktop-reference.json`. The welcome screen must match its exact hash. For the seven dashboard tabs and selected subnet, keep the reviewed PNGs under `%LOCALAPPDATA%\NasaQA\VisualReferences\<sha256>.png` on NASA. After a version or layout change, compare the captured pixels and labels with the previous desktop references before changing a hash. A missing or modified reference blocks qualification. Browser comparisons keep their own images.

NASA builds the web app and runs unit, collector, Terraform, mutation and Playwright checks. For every Windows release candidate, the runner repeats the entire discovered UI suite inside the portable EXE extracted from the encrypted 7z. The desktop pass has no web server. Playwright attaches to the packaged window in a fresh profile per case. The runner compares test IDs, launcher, child process and app.asar fingerprints and saves per-case results in `exe-scenarios.json`. Missing, skipped, duplicated, failed, retried or mismatched cases block the signed result. Earlier receipts do not qualify.

The parallel desktop tests supply file selections, use isolated offline test data and inspect written files. Injected scenarios (including offline scans and update failures) and collector kit checks are recorded separately. The additional native run drives the real Windows dialogs and menu, checks cancellation and overwrite, and exercises the unmodified file path. The portable launch and packaged desktop checks remain mandatory.

 The strict browser run compares against saved screenshots with updates disabled. On Windows the visual suite includes all nine dashboard tabs, a selected database in its hosting subnet, and the load balancer drawer.

During the run, open `test-results/ui-coverage/control-outcomes.md` to see each control, expected result, passing scenario and assertion location. The gate requires the control’s own action before its expected assertion and reports unverified outcomes individually. `test-results/ui-coverage/feature-verification.md` summarizes the broader workflows. `test-results/ui-coverage/control-coverage.json` contains the detailed evidence. `controls` lists interactions. `outcomes.workflows` names the expected user-visible result and its passing test. `outcomes.placements` checks each expanded card family in Grid and Hub-Spoke. `outcomes.visuals` lists the screenshot comparisons. Failed browser tests also retain a screenshot and Playwright action trace in the output directory. A new dashboard or a declared or observed map card family without an outcome check fails the strict run.

For map selection changes, put the same resource in two subnets and use separate records with the same display name. Click each placement and check the visible highlight, the full record, and where Back returns. For a visual failure, inspect the expected, actual, and diff images before accepting a reference change.

### Review surviving mutations

Run `npm run test:mutation` on NASA in the isolated checkout with locked dependencies. Stryker runs the focused Node tests against temporary changes to production code with 24 workers. [The scope](tests/rc/mutation-scope.cjs) includes recovery estimates, reporting math, compliance scoring and priority, inventory counts, account filtering, application tiers, Word and Excel summaries, and CloudFormation security group rules. These checks supplement the full browser and archived EXE suites.

The release check compares Stryker's planned edits with the completed report. Each targeted function must have a detected change. Missing results, unexpected statuses, timeouts and unreviewed survivors block signing. The signed receipt includes the plan digest, per-function detections and exact survivor keys. Verification checks the review policy again before promotion.

1. Open `mutation-review.json` in the NASA job's evidence folder or `test-results/mutation` for a standalone run. Check each new key against the original expression, replacement and affected output. The key binds the file and its normalized contents, location, operator and replacement.
2. For any change that can affect output, add an independent assertion for the affected value or saved file. Leave unresolved cases blocked.
3. For equivalent behavior, record the exact key, reviewer and a specific reason in [mutation-reviews.json](tests/rc/mutation-reviews.json). Keep the decision in Git. Remove obsolete reviews. Never accept a whole report based on its score.
4. Rerun the mutation check on NASA after changes. A standalone pass does not issue a release receipt. Qualify the exact archived candidate on its release revision.

### Windows release candidates

Every portable candidate must pass on **NASA**, the designated Windows x64 desktop. Use the signed-in account with PowerShell 7, Windows PowerShell, Git for Windows with Bash, jq, Node.js, Terraform and 7-Zip. The per-user `%LOCALAPPDATA%\NasaQA` folder holds the trusted cleanup wrapper `Invoke-NasaQa.ps1`, protected signing keys and a reviewed copy of `tests/rc/nasa.ps1` named `Invoke-MapperRelease.ps1`. Install updates from the approved transfer commit and check the script against that revision before use.

```powershell
$runner = Join-Path $env:LOCALAPPDATA 'NasaQA\Invoke-MapperRelease.ps1'
& $runner -Commit $commit -Mode create -Folder $folder -Workers 24
& $runner -Commit $commit -Mode verify -Folder $folder
```

Use the full approved commit hash and a new local folder outside the temporary job. Use 24 workers for both UI suites on a dedicated host or 12 when shared. Each run clones the pinned commit in a disposable directory. Automatic cleanup removes temporary dependencies, test profiles, extracted files and build outputs on success or failure. The wrapper retains evidence separately. Only a successful run followed by cleanup places `Private\NASA.json` in the candidate folder.

- `npm run rc:create -- "<new-folder>"` builds and encrypts a new candidate from the pinned checkout on NASA. An optional second argument supplies an existing portable EXE instead of rebuilding it.
- `npm run test:handoff -- "<folder>"` or `npm run test:release:win -- "<folder>"` runs the full suite again on the existing encrypted archive. The installed command uses `-Mode qualify`.
- `npm run rc:verify -- "<folder>"` reopens `Send\<folder-name>.7z` and checks its contents against the signature and revision. A folder or archive alone never means QA passed. Run this final check before distribution. Keep the archive, password and signing key on NASA during QA.

The browser and archived EXE runs must cover the same set of at least 605 UI cases. The browser run records control coverage. The archived EXE uses the same worker count as the browser. Qualification checks Playwright’s actual worker counts against the selected 24 or 12 and signs both counts. Inspect `exe-scenarios.json` in the protected run evidence for each case.

The desktop UI suite automates file choices and captures external link requests. It identifies cases that inject offline AWS, update or file errors and cases that exercise the collection kit. The offline viewer opens the supplied ZIP after checking its contents against the running app. Both download tests require the app to save that same ZIP. Separate checks exercise real Windows dialogs, the update menu, relaunch, scale, theme persistence and exported reports. Additional desktop tests use the unpacked payload. The collector uses synthetic AWS responses.

To recheck an existing archive on NASA, set `$folder` to its existing candidate directory and run the following command. Wait for successful qualification and cleanup before running verification.

```powershell
& $runner -Commit $commit -Mode qualify -Folder $folder -Workers 24
```

For publication, use `-SourceExe` with the original portable EXE from the successful GitHub build of the release commit. Qualify that exact file inside the archive on NASA. Dispatch the release workflow from the corresponding tag with the original run ID and the compact signed JSON as `nasa_receipt`. It verifies the public signature and exact portable hash before publishing the original artifacts. Never submit the password, archive, private key or private logs.


`npm run test:findings` checks known healthy, failing and unavailable evidence through folder import, the live findings and posture screens, and downloaded reports. It also replaces a successful synthetic collection with an access-denied run and then restores it. The collector uses a local simulated AWS CLI.

`npm run test:terraform` validates single-file and modular exports in both HCL and JSON using the Terraform CLI and AWS provider. The first run needs access to the public provider registry or a trusted provider mirror. Validation runs in a temporary directory with the backend disabled.

### Other Capabilities
- **Light/dark theme** with toggle button and `Ctrl+Shift+L` shortcut (persists via localStorage, respects OS preference)
- Landing dashboard with feature overview and quick-start CTAs
- IAM detail panel links directly to governance dashboard IAM tab
- Snapshot timeline: capture, browse, and compare historical infrastructure states
- Diff/change detection between snapshots with dashboard
- Firewall editor dashboard (SG/NACL management)
- Annotations: pin searchable notes to any resource
- Auto-save to browser every 30 seconds

---

## Quick Start

### Browser (no install)

1. Open the [live demo](https://awsmapper.schylerryan.com/) or `index.html` locally
2. Select **Explore Demo** to open a sample network or **Import Your Data** to load an inventory.
3. Click **Render Map** after pasting AWS CLI JSON

### Desktop App (Electron)

Download from [Releases](https://github.com/schylerchase/aws_mapper/releases/latest). Available for macOS (.dmg), Windows (.exe), and Linux (.AppImage).

The desktop app adds:
- **Scan AWS** runs the metadata collector for your selected profile and region.
- Native file save/open/export dialogs
- **Import Folder** for bulk JSON loading (including multi-region folders)
- BUDR XLSX export
- Installed builds with update support check GitHub Releases. To update the portable Windows app, close AWS Mapper and replace the EXE with the newer copy.

### Export AWS Data

1. Choose **Download collection scripts** on the landing page. Extract the entire `aws-mapper-export-kit.zip` to a writable folder. The build also produces the ZIP in `dist/`.
2. Open `AWS-Mapper.html` and select **Collection instructions**, or read `START-HERE.txt`. Have your account ID, read-only role, AWS CLI profile and target region ready. Open a terminal in the extracted folder. Sign in and verify your identity before collecting.
3. Run **one** of the commands in the guide. Use PowerShell 7 or Bash with Python 3. Both collectors use the same inventory catalog.
4. Check the terminal and `_export-log.json` for missing permissions or failed calls. Resolve gaps before reporting. Drag the `aws-export-*` folder onto the offline viewer or click **Choose export folder**. If you have an export already, start here. Keep profile and region subfolders together.
5. Confirm the account and resource counts. Keep exports and reports private. Share only the original ZIP.

Two export scripts are included for extracting data from your AWS accounts:

**Bash** (macOS / Linux):
```bash
./export-aws-data.sh
./export-aws-data.sh -p my-profile -r us-west-2
./export-aws-data.sh -p my-profile -a              # all regions
```

**PowerShell** (Windows / Cross-platform):
```powershell
.\export-aws-data.ps1
.\export-aws-data.ps1 -Profile my-profile -Region us-west-2
.\export-aws-data.ps1 -Profile my-profile -AllRegions
.\export-aws-data.ps1 -Profiles prod,staging,dev -AllRegions
```

Interactive profile onboarding:

```powershell
.\scripts\onboard-aws-profile.ps1
.\scripts\onboard-aws-profile.ps1 -Profile my-profile-mfa -SourceProfile my-profile -Region us-east-1 -Mfa
```

Optional permission preflight:

```powershell
.\scripts\enumerate-aws-permissions.ps1 -Profile my-profile -Region us-east-1 -Quick
.\scripts\enumerate-aws-permissions.ps1 -Profile my-profile -AllRegions -OutputPath .\aws-permission-report.json
```

Create a separate AWS CLI profile first if you do not want the exporter to use
your currently logged-in/default account:

```powershell
aws configure --profile my-profile
```

For AWS SSO accounts:

```powershell
aws configure sso --profile my-profile
aws sso login --profile my-profile
```

Create one profile per account, then run the exporter with `-Profile my-profile`
or `-Profiles prod,staging,dev`. If MFA is required, name the usable profile
accordingly, such as `my-profile-mfa`; `onboard-aws-profile.ps1` keeps any
long-term keys in `-SourceProfile` and writes temporary MFA session credentials
to `-Profile`.

If the profile has no default region, use `-AllRegions`, pass a region with
`-Region us-east-1`, or set one:

```powershell
aws configure set region us-east-1 --profile my-profile
```

The profile must also have read-only inventory permissions in the target
account. If the export shows `UnauthorizedOperation`, `AccessDenied`, or
`AccessDeniedException`, the profile is logged in but the selected AWS role or
SSO permission set cannot read the account. Use a role with `ReadOnlyAccess` or
equivalent `Describe*`, `List*`, and `Get*` permissions. See
[AWS Export Permissions](AWS_EXPORT_PERMISSIONS.md) for the exact action list.

The `-AllRegions` flag exports all active regions into subfolders. The PowerShell `-Profiles` flag exports multiple AWS profiles into profile subfolders, each with region subfolders when combined with `-AllRegions`. The mapper auto-detects all folder structures on import.

---

## Supported AWS Resources

| Category | Resources |
|----------|-----------|
| Network | VPCs, Subnets, Route Tables, NACLs, ENIs |
| Gateways | Internet GW, NAT GW, VPC Endpoints, Transit GW |
| Compute | EC2, Lambda, ECS Services/Tasks, ElastiCache, Redshift |
| Database | RDS |
| Load Balancing | ALB/NLB, Target Groups |
| Connectivity | VPC Peering, VPN, Transit GW Attachments |
| Storage | S3, EBS Volumes, Snapshots |
| DNS/CDN | Route 53, CloudFront |
| Security | Security Groups, WAF, IAM |

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `/` | Search resources |
| `D` | Toggle Design Mode |
| `F` | Zoom to fit |
| `N` | Notes / Annotations |
| `H` | Snapshot timeline |
| `?` | Help overlay |
| `Shift+A` | Accounts panel |
| `Shift+B` | BUDR Assessment |
| `Shift+C` | Compliance Dashboard |
| `Shift+D` | Compare / Diff |
| `Shift+R` | Report Builder |
| `Shift+T` | Traffic Trace |
| `Shift+F` | Firewall Editor |
| `Shift+G` | Governance Dashboard |
| `Ctrl+S` | Save project |
| `Ctrl+Shift+L` | Toggle light/dark mode |
| `+` / `-` | Zoom in / out |

---

## See Also

- **[Azure Network Mapper](https://github.com/schylerchase/azure_mapper)** maps VNets, NSGs, Azure Firewall, and other Azure resources.

---

## Changelog

### v2.7.1
- Compliance and recovery findings now include account and region for more than 25 resource types, up from 12. If the resource has no account ID, the report uses the primary account.
- Excel sheets show account names alongside the selected account context.
- The compliance export dialog opens above the dashboard.
- Excel reports include App Summary even if you haven’t opened that tab.
- Downloads work in browsers that require the file link to appear on the page, including the GitHub Pages version.
- App Summary shows each account once per application.
- Single-account imports no longer show “default” as the account name.

### v2.7.0
- Select an account to filter Compliance, Classification, App Summary, IAM, Firewall, BUDR, and Inventory.
- **Account indicator pills** on all dashboard tab rows showing which account each resource belongs to
- The sidebar counts, report footer, and Excel summary use the selected account.
- Reports start with the account you selected in the dashboard.
- **Detail panel fullscreen icon** replaced with SVG expand/collapse arrows (was rendering as a confusing second X)
- The full-screen detail view uses a grid to keep columns aligned.
- Each flow-analysis step describes its role, such as path selection or stateless filtering.

### v2.6.4
- Priority tier classification for compliance finding counts
- Consistent count filtering across dashboard, exports, and reports
- Account pill counts on grouped compliance tables
- Report import with legacy HTML parser
- Export bar layout fix for overlapping controls

---

## License

MIT
