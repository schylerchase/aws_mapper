const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const name='Chooser fixture',vpc='vpc-example-chooser';
const vpcs={Vpcs:[{VpcId:vpc,CidrBlock:'10.61.0.0/16',Tags:[{Key:'Name',Value:name}]}]};
const file=(name,data)=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});

async function start(page){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
}
async function choose(page,id,files){
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#'+id).click()]);
  await chooser.setFiles(files);
}
test('landing and sidebar JSON choosers load the selected resource files',async({page})=>{
  await start(page);await choose(page,'landingImport',file('vpcs.json',vpcs));
  await expect(page.locator('.vpc-group')).toHaveText(new RegExp(name));
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  await choose(page,'uploadBtn',file('subnets.json',{Subnets:[{VpcId:vpc,SubnetId:'subnet-chooser',AvailabilityZone:'us-east-1b',CidrBlock:'10.61.1.0/24'}]}));
  await expect(page.locator('.subnet-node[data-subnet-id="subnet-chooser"]')).toBeVisible();
});
for(const id of ['landingImportReport','ctaLoadReport']){
  test(id+' opens an actual selected offline report',async({page})=>{
    await start(page);
    const contents={_rptFormat:'awsmapper-report',enabledModules:['inventory'],inventoryData:[{id:vpc,name,type:'VPC'}]};
    const report={name:'synthetic.html',mimeType:'text/html',buffer:Buffer.from('<script id="rpt-embedded-data" type="application/json">'+JSON.stringify(contents)+'</script>')};
    await choose(page,id,report);
    await expect(page.locator('#udash')).toHaveClass(/open/);
    await page.locator('#udashTabs').getByRole('button',{name:'Inventory',exact:true}).click();
    await expect(page.locator('#udashBody')).toContainText(name);
  });
}
test('browser folder chooser can be cancelled, reopened and used for a real selection',async({page},info)=>{
  const fs=require('node:fs/promises'),path=require('node:path'),dir=info.outputPath('example-folder');
  await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'vpcs.json'),JSON.stringify(vpcs));
  await start(page);
  const pending=page.waitForEvent('filechooser');await page.locator('#ctaImportFolder').click();
  await pending; // The host may dismiss the system picker without a change event.
  await expect(page.locator('#folderImportDialog')).toBeVisible();
  await choose(page,'folderImportChoose',dir);
  await expect(page.locator('.vpc-group')).toContainText(name);
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  await page.getByRole('button',{name:'View import summary'}).click();
  await expect(page.locator('#sidebarSummary')).toContainText('1 VPC');
  await page.locator('#summaryEditBtn').click();await expect(page.locator('#sidebarBody')).toBeVisible();
});

async function desktopBridge(page){
  await page.addInitScript(()=>{
    const events={},calls=[];
    window.fixtureBridge={events,calls};
    const api={isElectron:true,checkCli:async()=>true,
      exportFile:async(bytes,name)=>{window.fixtureBridge.saved={name,bytes:Array.from(bytes)};return name},openFolder:async()=>{calls.push(['folder']);return null},
      abortScan:()=>calls.push(['stop']),scanAWS:async args=>{calls.push(['scan',args])},
      downloadUpdate:()=>calls.push(['download']),installUpdate:()=>calls.push(['install'])};
    for(const key of ['ScanProgress','ScanComplete','ScanError','MenuSave','MenuOpen','MenuScanAWS','MenuToggleTheme',
      'FileOpened','UpdateAvailable','UpdateDownloadProgress','UpdateDownloaded','UpdateError']){
      api['on'+key]=callback=>{events[key]=callback;return ()=>delete events[key]};
    }
    window.electronAPI=api;
  });await start(page);
}
async function guidedDesktop(page) {
  await page.setViewportSize({width:1080,height:700});
  await desktopBridge(page);
  await page.addInitScript(()=>{
    localStorage.removeItem('aws_mapper_onboarded');
    window.electronAPI.scanProfiles=async()=>['example'];
    window.electronAPI.discardScanIdentity=()=>window.fixtureBridge.calls.push(['discard']);
    window.electronAPI.checkScanIdentity=async({mode,profile,region})=>{
      window.fixtureBridge.calls.push(['check',mode,profile,region]);
      return {account:'111122223333',principal:'user/Reader'};
    };
  });
  await page.reload();
  await expect(page.locator('#landingScan')).toBeInViewport();
  await expect(page.locator('#kitChooseFolder')).toBeInViewport();
  await expect(page.locator('#onboardOverlay')).toBeHidden();
  await page.screenshot({path:test.info().outputPath('desktop-start.png')});
}

test('scan help opens the documented setup destinations',async({page,context})=>{
  await guidedDesktop(page);
  await context.route('https://**/*',route=>route.fulfill({contentType:'text/html',body:'Setup'}));
  await page.click('#landingScan');
  for(const summary of await page.locator('#scanModal summary').all())await summary.click();
  await expect(page.locator('#scanModal details[open]')).toHaveCount(2);
  const destinations=[
    'https://docs.aws.amazon.com/IAM/latest/UserGuide/access-key-self-managed.html',
    'https://awscli.amazonaws.com/AWSCLIV2-User.msi',
    'https://learn.microsoft.com/en-us/powershell/scripting/install/install-powershell-on-windows'
  ];
  for(const url of destinations){
    const popup=page.waitForEvent('popup');
    await page.locator('#scanModal a[href="'+url+'"]').click();
    const help=await popup;
    await expect(help).toHaveURL(url);
    await help.close();
  }
});

test('desktop Design is accessible from an empty workspace',async({page})=>{
  await guidedDesktop(page);
  await page.locator('#landingDash').getByRole('button',{name:'Design',exact:true}).click();
  await expect(page.locator('#emptyDesignBtn')).toBeVisible();
});

test('first screen offers native folder import without any AWS setup',async({page})=>{
  await guidedDesktop(page);
  await page.locator('#kitChooseFolder').click();
  expect(await page.evaluate(()=>window.fixtureBridge.calls)).toEqual([['folder']]);
  await expect(page.locator('#scanModal')).toBeHidden();
});

test('desktop confirms account before scan, clears keys and opens the map and reports',async({page})=>{
  await guidedDesktop(page);
  await page.locator('#landingScan').click();
  await expect(page.locator('#scanMethod')).toHaveValue('keys');
  await expect(page.locator('#scanToken')).toHaveAccessibleName('Session token (optional)');
  await expect(page.locator('#scanTokenHelp')).toBeVisible();
  await expect(page.locator('#scanTokenHelp')).toHaveText('Leave blank if you only received an access key ID and secret access key. Required for temporary credentials.');
  await page.screenshot({path:test.info().outputPath('desktop-scan.png')});
  for(const id of ['scanKey','scanSecret','scanToken']){
    const input=page.locator('#'+id);
    await expect(input).toHaveAttribute('type','password');
    await input.fill('synthetic-only');
  }
  await page.locator('#scanRegion').fill('us-east-1');
  await page.getByRole('button',{name:'Check account'}).click();
  await expect(page.locator('#scanIdentity')).toContainText('111122223333');
  for(const id of ['scanKey','scanSecret','scanToken'])await expect(page.locator('#'+id)).toHaveValue('');
  expect(await page.evaluate(()=>window.fixtureBridge.calls.length)).toBe(1);
  await page.getByRole('button',{name:'Start scan'}).click();
  expect(await page.evaluate(() => window.fixtureBridge.calls.at(-1)))
    .toEqual(['scan', {region:'us-east-1'}]);
  await page.evaluate(vpcs=>window.fixtureBridge.events.ScanComplete({files:{'vpcs.json':JSON.stringify(vpcs)},
    collectionLog:[{file:'vpcs.json',count:1,status:'OK'}]}),vpcs);
  await expect(page.locator('.vpc-group')).toContainText(name);
  await page.locator('#reportsBtn').click();
  await expect(page.locator('#rptExportHTML')).toBeVisible();
});

test('saved profile and SSO recheck after a region change',async({page})=>{
  await guidedDesktop(page);
  await page.locator('#landingScan').click();
  for(const mode of ['profile','sso']){
    await page.locator('#scanMethod').selectOption(mode);
    await expect(page.locator('#scanKey')).toBeHidden();
    await page.locator('#scanProfile').fill('example');
    await page.locator('#scanRegion').fill('us-east-1');
    await page.locator('#scanStart').click();
    await expect(page.locator('#scanStart')).toHaveText('Start scan');
    expect(await page.evaluate(()=>window.fixtureBridge.calls.at(-1))).toEqual(['check',mode,'example','us-east-1']);
    await page.locator('#scanRegion').fill('us-west-2');
    await expect(page.locator('#scanStart')).toHaveText('Check account');
    await expect(page.locator('#scanIdentity')).toBeEmpty();
  }
});

test('desktop scan renderer supports cancel, stop, retry and ignores late results after stopping',async({page})=>{
  await desktopBridge(page);
  await page.locator('#loadProjectInput').setInputFiles(file('project.awsmap',{_format:'awsmap',textareas:{in_vpcs:vpcs}}));
  await expect(page.locator('.vpc-group')).toContainText(name);
  await page.locator('#scanAwsBtn').click();await expect(page.locator('#scanProfile')).toBeVisible();await page.locator('#scanCancel').click();
  await expect(page.locator('#scanModal')).toBeHidden();await page.locator('#scanAwsBtn').click();
  await page.locator('#scanProfile').fill('fictional-profile');await page.locator('#scanRegion').fill('us-west-2');
  await page.locator('#scanStart').click();
  expect(await page.evaluate(()=>window.fixtureBridge.calls.at(-1))).toEqual(['scan',{profile:'fictional-profile',region:'us-west-2'}]);
  await page.evaluate(()=>window.fixtureBridge.events.ScanProgress('Reading sample region'));
  await expect(page.locator('#scanLog')).toContainText('Reading sample region');
  await page.locator('#scanAbort').click();await expect(page.locator('#scanStatus')).toHaveText('Scan stopped');
  await page.evaluate(()=>window.fixtureBridge.events.ScanComplete({files:{}}));
  await page.locator('#scanEdit').click();await expect(page.locator('#scanProfile')).toBeEditable();await page.locator('#scanStart').click();
  await page.evaluate(()=>window.fixtureBridge.events.ScanError('fixture declined'));
  await expect(page.locator('#scanLog')).toContainText('fixture declined');await page.locator('#scanDone').click();await expect(page.locator('#scanModal')).toBeHidden();
  await expect(page.locator('.vpc-group')).toContainText(name);
  if(await page.locator('#sidebarToggle').getAttribute('aria-expanded')==='false')await page.locator('#sidebarToggle').click();
  await page.locator('#importFolderBtn').click();expect(await page.evaluate(()=>window.fixtureBridge.calls.at(-1))).toEqual(['folder']);
});

test('desktop recovery export sends the selected assessment in an actual XLSX payload to IPC',async({page})=>{
  await desktopBridge(page);
  await page.locator('#loadProjectInput').setInputFiles(file('project.awsmap',{_format:'awsmap',textareas:{
    in_vpcs:vpcs,in_subnets:{Subnets:[{SubnetId:'subnet-test-db',VpcId:vpc,AvailabilityZone:'us-east-1a',CidrBlock:'10.61.0.0/24'}]},
    in_rds:{DBInstances:[{DBInstanceIdentifier:'fixture-recovery-db',Engine:'postgres',DBInstanceClass:'db.t3.micro',
      DBSubnetGroup:{VpcId:vpc,Subnets:[{SubnetIdentifier:'subnet-test-db'}]},BackupRetentionPeriod:0,MultiAZ:false}]}
  }}));
  await page.locator('#statsBar .compliance-chip').filter({hasText:'BUDR'}).click();
  await page.locator('#budrExportXLSX').click();
  await expect.poll(()=>page.evaluate(()=>window.fixtureBridge.saved?.name||'')).toMatch(/\.xlsx$/);
  const zip=await require('../libs/jszip.min.js').loadAsync(Buffer.from(await page.evaluate(()=>window.fixtureBridge.saved.bytes)));
  const sheets=Object.keys(zip.files).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  expect(sheets).toHaveLength(4);
  const contents=await Promise.all(sheets.map(n=>zip.file(n).async('string')));
  expect(contents.join('')).toContain('fixture-recovery-db');
});

test('update banner routes progress, errors, dismissal and restart to a simulated desktop bridge',async({page})=>{
  await desktopBridge(page);
  const announce=()=>page.evaluate(()=>window.fixtureBridge.events.UpdateAvailable({version:'9.0.0',currentVersion:'2.0.0'}));
  const banner=page.locator('#updateBanner');
  await announce();await banner.getByRole('button',{name:'Download',exact:true}).click();
  await page.evaluate(()=>window.fixtureBridge.events.UpdateDownloadProgress({percent:35}));
  await expect(banner).toContainText('35%');await page.evaluate(()=>window.fixtureBridge.events.UpdateError('fixture offline'));
  await expect(banner).toHaveCount(0);await announce();await banner.getByRole('button').last().click();await expect(banner).toHaveCount(0);
  await announce();await page.evaluate(()=>window.fixtureBridge.events.UpdateDownloaded());
  await banner.getByRole('button',{name:'Later'}).click();await expect(banner).toHaveCount(0);
  await announce();await page.evaluate(()=>window.fixtureBridge.events.UpdateDownloaded());
  await banner.getByRole('button',{name:'Restart & Install'}).click();
  expect(await page.evaluate(()=>window.fixtureBridge.calls)).toEqual([['download'],['install']]);
});
