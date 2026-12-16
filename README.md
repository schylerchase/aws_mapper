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
  <img src="https://img.shields.io/badge/version-2.8.38-blue" alt="Version">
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

The rule compares the index before commit, each destination before push (new branches use the common ancestor with local `origin/main`), and the PR against its common ancestor with the target branch. GitHub also checks pushes to the main branches against their prior revision. It recognizes top-level browser specs, unit tests, the two collector tests and the packaged desktop suite. Test fixtures, test helpers, documentation, static image/font assets, generated JS bundles and the lockfile cannot satisfy the rule by themselves. The Windows runner under `tests/parallels` is implementation code.

Run `npm run test:contrast` for both themes. The suite checks the landing page, settings, workspace, help, export menus, infrastructure options, details, all dashboard tabs, report preview and saved HTML. It also measures Grid, Hub-Spoke and Executive diagrams and their exported labels. Check the per-screen JSON in Playwright output for measurements and inconclusive results. Manually inspect images, overlays and states that automation cannot measure.

- **Commit** checks staged whitespace, builds the staged web app and runs all unit tests, including report accuracy.
- **Push** runs `npm run test:all` for each distinct outgoing file tree. This includes report downloads, account changes, simulated display scaling and strict UI checks. It also runs the simulated collector for the host (Bash with jq on macOS and Linux, PowerShell 7 on Windows) and the recovery-estimate mutation test. A nonzero exit blocks the operation. Surviving mutations are reported for review. Deletion-only pushes need no build.

Tests use temporary copies and the checkout's installed dependencies. Refresh dependencies when the lockfile changes. On failure, inspect the printed folder for test results, correct the files, then retry. For a failed push, include the correction in a commit before retrying. To run just the staged checks manually, use `git hook run pre-commit`.

GitHub runs independent Linux and Windows checks, including Terraform validation and packaged Windows tests. Before distributing to engineers, run the automated usability and report checks with synthetic data and verify the exact portable EXE in the handoff on Windows x64. See [Windows release candidates](#windows-release-candidates).

Use the [engineer exercise](tests/fixtures/REPORT-CHECK.md) for an optional usability walkthrough with the synthetic project.

### Local Windows checks on an Apple silicon Mac

Use a dedicated, trusted Windows 11 ARM VM named `Windows 11 Dev` with Parallels Tools, a signed-in desktop and network access for test dependencies. The runner copies its own files to the guest temporary directory and does not require a shared folder. If you use a share, keep it separate from credentials and release archives. In a trusted checkout, install the local hooks described above. Find the Dev UUID with `prlctl list -a -o uuid,name,status` and replace the entire example value below, keeping the braces. These settings apply only to this checkout.

```sh
git config --local mapper.parallelsVm '{DEV-VM-UUID}'
npm run test:parallels
```

The manual command builds a temporary unsigned x64 portable EXE from the working copies of Git-tracked inputs. Stage new inputs before testing. It downloads a checksum-pinned Windows Node runtime, uses the locked npm dependencies and transfers a temporary bundle through Parallels. It prints the launcher SHA-256, verifies the running program and app archive, checks launch and relaunch, runs the packaged desktop workflows, and tests a focused set of browser scenarios against the same build's staged web files. These cover report scope, downloads, file feedback, editable diagrams and display scaling in both themes. Test folders are removed after each run. No handoff archive or password is needed.

To require this check on every outgoing tree after the host checks, enable the following options. The first line permits starting a stopped Dev VM. Leave it out if you prefer to start Windows yourself. Sign in if prompted. A VM that was already running stays running. For a VM started by the test, the runner requests a normal shutdown only when it can confirm a single idle session and no visible app windows.

```sh
git config --local mapper.parallelsAutoStart true
git config --local mapper.parallelsPrePush true
```

The check blocks the push on a missing or mismatched VM, setup failure, failed test or missing required evidence. To return to manual Windows checks, run `git config --local mapper.parallelsPrePush false`. The host suite still runs. Keep both GitHub PR checks and the final native x64 test. Windows 11 Dev runs the x64 app under ARM emulation.

### Verifying a local build

Run `npm run test:web:full` from the checkout to build the web app, run the unit tests, and exercise the synthetic workflows in Playwright. The strict browser run compares against saved screenshots with updates disabled. On Windows the visual suite includes all nine dashboard tabs, a selected database in its hosting subnet, and the load balancer drawer.

Open `test-results/ui-coverage/control-outcomes.md` to see each control, expected result, passing scenario and assertion location. The gate requires the control’s own action before its expected assertion and reports unverified outcomes individually. `test-results/ui-coverage/feature-verification.md` summarizes the broader workflows. `test-results/ui-coverage/control-coverage.json` contains the detailed evidence. `controls` lists interactions. `outcomes.workflows` names the expected user-visible result and its passing test. `outcomes.placements` checks each expanded card family in Grid and Hub-Spoke. `outcomes.visuals` lists the screenshot comparisons. Failed browser tests also retain a screenshot and Playwright action trace in the output directory. A new dashboard or a declared or observed map card family without an outcome check fails the strict run.

For map selection changes, put the same resource in two subnets and use separate records with the same display name. Click each placement and check the visible highlight, the full record, and where Back returns. For a visual failure, inspect the expected, actual, and diff images before accepting a reference change.

### Windows release candidates

Every portable candidate must pass on the pinned **Windows 11 Dev** VM. From the Mac, choose one command.

- `npm run rc:create -- "<new-folder>"` builds and encrypts a new candidate in a temporary directory. Supply a versioned EXE as the second argument to package an existing Windows x64 build. The destination appears only after all checks pass.
- `npm run test:handoff -- "<existing-folder>"` tests the EXE extracted from `Send/<folder-name>.7z` using `Private/password.txt`. The equivalent command is `npm run test:release:win -- "<existing-folder>"`. Keep the password on the Mac.
- `npm run rc:verify -- "<folder>"` reopens the archive and verifies the signed result in `Private/Windows-Dev.json`. Requalify after a change to the archive, app or tests. Only share the encrypted archive with the intended recipients. Keep the private folder and local signing key private.

The Mac runs the project suite. Dev starts the extracted portable EXE with an isolated profile and default graphics settings. It checks Windows dialogs, saved files, reopening, display scale, theme persistence, warnings and reports in both themes. Additional checks run against the packaged app extracted by the launcher, including an offline PowerShell collection with simulated AWS responses. Browser checks cover additional screens, contrast and injected failures. Browser events, scripted clicks and indirect observations are counted separately. These checks do not certify every button, a live account, or the Setup installer.

A pre-push build, `npm run test:portable`, and the hosted `npm run test:win:x64` are separate checks. For publication, use the Windows build from the successful original GitHub workflow run on the release commit. Qualify that EXE inside the archive locally. Configure `MAPPER_DEV_PUBLIC_KEY` from the **public** verification file under the local Git directory's `mapper-dev-qa` folder. Dispatch the release workflow from the corresponding tag with the original run ID and the compact signed JSON. The job verifies the public signature and exact portable hash before publishing original artifacts. Never submit the password, archive, signing key or private logs.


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
