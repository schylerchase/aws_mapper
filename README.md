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
  <img src="https://img.shields.io/badge/version-2.8.35-blue" alt="Version">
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

### Automatic local checks

In a trusted checkout containing `.githooks`, use Node.js 22.12 or newer, install dependencies with `npm ci`, and install Chromium with `npx playwright install chromium`. Run `npm run hooks:install` once per checkout. It sets this repository's `core.hooksPath` to `.githooks`, replacing any previous local hook path. Check that both hook files are present when switching to an older branch.

- **Commit** checks staged whitespace, builds the staged web app and runs all unit tests, including report accuracy.
- **Push** runs `npm run test:all` for each distinct outgoing file tree. This includes report downloads, account changes, simulated display scaling and strict UI checks. It also runs the simulated collector for the host (Bash with jq on macOS and Linux, PowerShell 7 on Windows) and the recovery-estimate mutation test. A nonzero exit blocks the operation. Surviving mutations are reported for review. Deletion-only pushes need no build.

Tests use temporary copies and the checkout's installed dependencies. Refresh dependencies when the lockfile changes. On failure, inspect the printed folder for test results, correct the files, then retry. For a failed push, include the correction in a commit before retrying. To run just the staged checks manually, use `git hook run pre-commit`.

GitHub still runs independent Linux and Windows checks, including Terraform validation and packaged Windows tests. Before distributing to engineers, verify the exact portable file on a managed PC, observe the [report exercise](tests/fixtures/REPORT-CHECK.md), and reconcile an approved live collection with the expected resources.

### Verifying a local build

Run `npm run test:web:full` from the checkout to build the web app, run the unit tests, and exercise the synthetic workflows in Playwright. The strict browser run compares against saved screenshots with updates disabled. On Windows the visual suite includes all nine dashboard tabs, a selected database in its hosting subnet, and the load balancer drawer.

Open `test-results/ui-coverage/control-outcomes.md` to see each control, expected result, passing scenario and assertion location. The gate requires the control’s own action before its expected assertion and reports unverified outcomes individually. `test-results/ui-coverage/feature-verification.md` summarizes the broader workflows. `test-results/ui-coverage/control-coverage.json` contains the detailed evidence. `controls` lists interactions. `outcomes.workflows` names the expected user-visible result and its passing test. `outcomes.placements` checks each expanded card family in Grid and Hub-Spoke. `outcomes.visuals` lists the screenshot comparisons. Failed browser tests also retain a screenshot and Playwright action trace in the output directory. A new dashboard or a declared or observed map card family without an outcome check fails the strict run.

For map selection changes, put the same resource in two subnets and use separate records with the same display name. Click each placement and check the visible highlight, the full record, and where Back returns. For a visual failure, inspect the expected, actual, and diff images before accepting a reference change.

### Windows release candidates

Use `npm run test:release:win` on Windows x64 with PowerShell 7 for the web tests, a fresh build, portable launch and unpacked desktop workflows. `npm run build:win` and the generic Windows build also test the portable EXE. Keep older EXEs out of `dist`. To retest just one portable file, put it in a folder by itself and run `npm run test:portable -- "<folder>"`.

Windows CI opens the versioned portable EXE, checks for a responsive window and clean exit, then relaunches it to check the synthetic report across accounts. The release job repeats this on its own build and compares the downloaded file with the Windows SHA-256 in `portable.sha256` before publishing. This does not exercise the Setup installer.

For an encrypted handoff, run `npm run test:handoff -- "<folder>"` on Windows before sending. The folder must contain `Send/<folder-name>.7z` and `Private/password.txt`. Install 7-Zip or set `SEVEN_ZIP` to its executable path. On macOS or Linux, append the SHA-256 from a passing Windows run for the exact EXE. This local comparison cannot qualify a new build. Keep the archive and password private.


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
- Auto-update via GitHub Releases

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
