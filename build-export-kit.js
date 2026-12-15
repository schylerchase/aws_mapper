const fs = require('node:fs');
const JSZip = require('./libs/jszip.min.js');

// Package only published runtime assets, never the current workspace or imported data.
const assets = [
  'logo.png', 'src/styles/main.css', 'src/styles/dashboard.css',
  ...fs.readdirSync('libs/fonts').filter(f => f.endsWith('.woff2')).map(f => 'libs/fonts/' + f),
  'libs/d3.custom.min.js', 'libs/jszip.min.js', 'libs/xlsx.bundle.min.js',
  'dist/app.bundle.js', 'dist/core.bundle.js', 'dist/app-core.js',
];

const guide = `AWS Mapper ${require('./package.json').version} | Engineer export kit

Windows shortcut: if you have the AWS Mapper EXE, open it and choose Scan AWS
or Upload folder. You can skip all terminal instructions below.

UPLOAD FOLDER | You already have an AWS inventory
Open AWS-Mapper.html or the desktop app. Choose Upload folder or drop a previously collected aws-export-* folder.
Choose the folder containing JSON files and _export-log.json. Keep any region
or profile subfolders intact. No sign-in or command-line tools are needed.
The files are read locally. If you received a ZIP, extract it first.

SCAN AWS | Optional Windows desktop app, distributed separately
1. Install AWS CLI v2 and PowerShell 7 using the Windows installers if needed.
   AWS CLI     https://awscli.amazonaws.com/AWSCLIV2-User.msi
   PowerShell  https://learn.microsoft.com/en-us/powershell/scripting/install/install-powershell-on-windows
   Restart Mapper. The app runs the tools for you. No terminal is needed.
2. Ask the AWS administrator for the expected 12-digit account ID, the
   intended region and approved read-only access to the services in scope.
   Choose Scan AWS and one of these sign-in options.
   * Access keys. SSO and app registration are unnecessary. Enter the access
     key ID and secret access key. For temporary access, which is preferred,
     include the session token. Never use root keys. Never send credentials
     by email, paste them into the viewer or include them in reports.
     If authorized to create keys for your IAM user, open the AWS console,
     choose your account menu > Security credentials > Access keys >
     Create access key > Command Line Interface (CLI). Follow the prompts.
     Show the secret when prompted. It is only shown once. If unavailable,
     ask the administrator. Do not delete a key used by another application.
     https://docs.aws.amazon.com/IAM/latest/UserGuide/access-key-self-managed.html
   * Saved AWS profile. Choose an existing profile on this computer.
   * Single sign-on. Choose a configured SSO profile. Complete the browser
     sign-in when prompted. The AWS CLI manages that sign-in session.
3. Choose or enter the region. Click Check account. Compare the ID and
   user or role with what the administrator supplied. Cancel on a mismatch.
   This verifies identity only. It cannot confirm inventory permissions.
4. Choose Start scan. The map opens automatically after successful collection.
   Scan each required region separately. Save each project before switching.
   If a scan fails, check the log, resolve missing permissions and try again.
   The previous map may still be displayed. Do not report it as a new scan.

MAP AND REPORT
Review the account, region, resource counts and any collection warnings.
The collector covers supported services, not every AWS resource. Missing or
denied data does not mean zero resources or a passing control. Open Reports,
confirm the scope, select sections and export HTML, Excel or Word. Full
Assessment in Compliance includes all accounts. Protect exports, projects,
reports and local temporary inventory files as sensitive account information.
Remove one-time IAM keys through your administrator after use.

STANDALONE SCRIPTS | Use when the desktop app is unavailable
1. Extract the entire ZIP to a writable folder. Keep the files together.
2. Open a terminal in that folder. Use an authorized AWS CLI profile with read
   access to the intended account. Sign in first if the profile uses SSO.
   Have the expected account ID, role, AWS CLI profile and region ready.
   Replace my-profile and us-east-1 in the following commands.
   Both scripts use the same AWS inventory catalog. Run one script.
   Check the tools and profile names in that terminal:
   aws --version
   aws configure list-profiles

   For a new SSO profile, ask for the SSO start URL, SSO region, account ID
   and read-only role. Choose a new profile name and run once with AWS CLI v2:
   aws configure sso --profile my-profile

   If your profile uses SSO:
   aws sso login --profile my-profile

   Confirm identity:
   aws sts get-caller-identity --profile my-profile --region us-east-1
   Stop if the Account or role in Arn is unexpected. Never paste keys or
   credentials into the viewer. Open Collection instructions in AWS-Mapper.html
   for commands tailored to your profile and region. Run ONE of these commands.

   macOS or Linux (Bash and Python 3)
   bash ./export-aws-data.sh -p my-profile -r us-east-1

   Windows, macOS or Linux (PowerShell 7+)
   pwsh -NoProfile -File ./export-aws-data.ps1 -Profile my-profile -Region us-east-1

3. Check the account, region, collector output and _export-log.json for failed
   calls. Missing permissions can leave gaps. Resolve errors before reporting.
4. Double-click AWS-Mapper.html to open the offline viewer in a desktop browser.
   Drop the generated aws-export-* folder on it or click Upload folder.
   To use existing data, skip the collector and open your export folder directly.
   For multiple regions or profiles, keep the directory structure intact.
   Choose the output folder, not the folder containing the application.
5. Check the resource counts and account selection before exporting a report.

In this ZIP only the terminal runs the collector. The viewer needs no AWS credentials or
local server. It may store sessions locally in this browser. Protect the output
and any saved reports as account data. Do not redistribute a populated kit.
`;

module.exports = async function buildExportKit(html) {
  const viewer = html.replace('<html lang="en">', '<html lang="en" data-export-kit>')
    .replace(/<script defer src="dist\/edge-tests\.js[^\n]+/, '')
    .replace(/connect-src [^"]+/, "connect-src 'none'");
  const zip = new JSZip();
  zip.file('AWS-Mapper.html', viewer);
  zip.file('START-HERE.txt', guide);
  for (const file of assets) zip.file(file, fs.readFileSync(file));
  for (const name of ['export-aws-data.sh', 'export-aws-data.ps1']) {
    zip.file(name, fs.readFileSync('scripts/' + name));
  }
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync('dist/aws-mapper-export-kit.zip', bytes);
  console.log('Engineer kit: dist/aws-mapper-export-kit.zip');
};

