const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {browserSave}=require('./support/rule-report-checks.cjs');
const fs=require('node:fs');
const vm=require('node:vm');
const XLSX=vm.runInNewContext(fs.readFileSync(require.resolve('../libs/xlsx.bundle.min.js'),'utf8')+'\nXLSX');

const red={id:'111111111111',label:'Red Network',key:'red',octet:11};
const blue={id:'222222222222',label:'Blue Network',key:'blue',octet:12};
const green={id:'333333333333',label:'Green Network',key:'green',octet:13};

function savedProject(accounts) {
  const entries=accounts.map(({id,label,key,octet,region='us-east-1'})=>({
    id,label,visible:true,folderRegion:region,textareas:{
      in_vpcs:{Vpcs:[{OwnerId:id,VpcId:'vpc-'+key,CidrBlock:'10.'+octet+'.0.0/16',Tags:[{Key:'Name',Value:label}]}]},
      in_subnets:{Subnets:[{OwnerId:id,VpcId:'vpc-'+key,SubnetId:'subnet-'+key,CidrBlock:'10.'+octet+'.1.0/24',AvailabilityZone:region+'a'}]}
    }
  }));
  const project={_format:'awsmap',_version:'2.0',textareas:entries.length===1?entries[0].textareas:{},accounts:entries,multiViewMode:entries.length>1};
  return {name:'synthetic-'+accounts[0].key+'.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))};
}

async function openProject(page,accounts,first=false) {
  if(first) {
    await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
    await page.goto(BASE);
    await page.locator('#loadProjectInput').setInputFiles(savedProject(accounts));
  } else {
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#loadProjectBtn').click()]);
    await picker.setFiles(savedProject(accounts));
  }
  await expect(page.locator('[data-vpc-id="vpc-'+accounts[0].key+'"].vpc-group')).toBeVisible();
  await page.locator('#reportsBtn').click();
}

async function readOutputs(page,key) {
  const preview=page.locator('#rptPreviewContent #s-architecture img');
  const getMapIds=image=>{
    const svg=atob(image.src.split(',')[1]);
    return Array.from(new DOMParser().parseFromString(svg,'image/svg+xml').querySelectorAll('.vpc-group'),node=>node.dataset.vpcId);
  };
  await expect.poll(()=>preview.evaluate(getMapIds)).toEqual(['vpc-'+key]);
  const html=(await browserSave(page,'#rptExportHTML')).toString();
  const embedded=await page.evaluate(text=>{
    const doc=new DOMParser().parseFromString(text,'text/html');
    return JSON.parse(doc.querySelector('#rpt-embedded-data').textContent);
  },html);
  const book=XLSX.read(await browserSave(page,'#rptExportXLSX'),{type:'buffer'});
  const inventoryIds=rows=>rows.map(row=>row.ID||row.id).filter(id=>/^(subnet|vpc)-/.test(id)).sort();
  expect(inventoryIds(XLSX.utils.sheet_to_json(book.Sheets.Inventory))).toEqual(['subnet-'+key,'vpc-'+key]);
  expect(inventoryIds(embedded.inventoryData)).toEqual(['subnet-'+key,'vpc-'+key]);
  return {html,embedded,book};
}

test('hiding an account removes it from downloaded report context and visible inventory',async({page})=>{
  await openProject(page,[red,blue],true);
  await page.locator('#rptAccountFilter').selectOption(blue.id);
  const selected=await readOutputs(page,blue.key);
  expect(selected.embedded.contexts.map(c=>c.accountId)).toEqual([blue.id]);
  await page.locator('#udashClose').click();
  await page.locator('#mergeBanner .merge-acct-chip').filter({hasText:blue.label}).click();
  await expect(page.locator('.vpc-group[data-vpc-id="vpc-blue"]')).toHaveCount(0);
  await page.locator('#reportsBtn').click();
  const visible=await readOutputs(page,red.key);
  expect.soft(visible.embedded.contexts.map(c=>c.accountId)).toEqual([red.id]);
  expect.soft(visible.html.includes(blue.label)).toBe(false);
  await expect(page.locator('#rptAccountFilter option[value="'+blue.id+'"]')).toHaveCount(0);
});

test('opening another project resets client-specific report metadata in the exported file',async({page})=>{
  await openProject(page,[red,blue],true);
  await page.locator('#rptAccountFilter').selectOption(red.id);
  await page.locator('#rptTitle').fill('Red client confidential review');
  await page.locator('#rptAuthor').fill('Red client reviewer');
  await page.locator('#rptDate').fill('2021-05-03');
  await page.locator('#rptLogoInput').setInputFiles(require.resolve('../build/icon.iconset/icon_16x16.png'));
  await expect(page.locator('#rptLogoPreview img')).toBeVisible();
  await page.locator('#rptPresets [data-preset="diagram"]').click();
  const first=await readOutputs(page,red.key);
  expect(first.html).toContain('<div class="rpt-logo"><img');
  expect(first.embedded.enabledModules).toEqual(['architecture','inventory']);
  expect(first.book.Sheets.Summary.B1.v).toBe('Red client confidential review');
  expect(first.embedded).toMatchObject({title:'Red client confidential review',author:'Red client reviewer',date:'2021-05-03'});
  await page.locator('#udashClose').click();
  await openProject(page,[green]);
  const second=await readOutputs(page,green.key);
  expect.soft(second.embedded.title).toBe('AWS Infrastructure Assessment');
  expect.soft(second.embedded.author).toBe('');
  expect.soft(second.embedded.date).not.toBe('2021-05-03');
  expect.soft(second.html.includes('<div class="rpt-logo"><img')).toBe(false);
  expect.soft(second.embedded.enabledModules).toContain('exec-summary');
  expect.soft(second.book.Sheets.Summary.A1.v).toBe('AWS Infrastructure Assessment');
  expect(second.html.includes('Red client')).toBe(false);
});

test('a selected account report includes only its visible regions',async({page})=>{
  const west={...red,label:'Red West',key:'red-west',octet:14,region:'us-west-2'};
  await openProject(page,[red,west,blue],true);
  await expect.soft(page.locator('#rptAccountFilter option[value="'+red.id+'"]')).toHaveCount(1);
  await page.locator('#udashClose').click();
  await page.locator('#mergeBanner .merge-acct-chip').filter({hasText:west.label}).click();
  await expect(page.locator('.vpc-group[data-vpc-id="vpc-red-west"]')).toHaveCount(0);
  await page.locator('#reportsBtn').click();
  await page.locator('#rptAccountFilter').selectOption(red.id);
  const scoped=await readOutputs(page,red.key);
  expect(scoped.embedded.contexts.map(c => c.region)).toEqual(['us-east-1']);
  expect(scoped.html.includes(west.label)).toBe(false);
  expect(scoped.html.includes(blue.label)).toBe(false);
});


async function importRegionalFolder(page,info,account) {
  const path=require('node:path');
  const root=info.outputPath('collector');
  const folder=path.join(root,account.label,'us-east-1');
  const {textareas}=JSON.parse(savedProject([account]).buffer);
  await fs.promises.mkdir(folder,{recursive:true});
  for(const [filename,contents] of [['vpcs.json',textareas.in_vpcs],['subnets.json',textareas.in_subnets]]) {
    await fs.promises.writeFile(path.join(folder,filename),JSON.stringify(contents));
  }
  const expand=page.getByRole('button',{name:'Expand sidebar',exact:true});
  if(await expand.isVisible())await expand.click();
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#importFolderBtn':'#importFolderBrowser')).click()]);
  await picker.setFiles(root);
  await expect(page.locator('.vpc-group[data-vpc-id="vpc-'+account.key+'"]')).toBeVisible();
}

test('first regional folder after a flat project replaces client report edits and saved notes',async({page},info)=>{
  const flat=JSON.parse(savedProject([red]).buffer);
  delete flat.accounts;
  flat.annotations={'vpc-red':[{text:'Red confidential note',author:'Red reviewer',category:'owner'}]};
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'flat.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(flat))});
  await expect(page.locator('.vpc-group[data-vpc-id="vpc-red"]')).toBeVisible();
  const before=JSON.parse(await browserSave(page,'#saveProjectBtn'));
  expect(before.annotations['vpc-red'][0].text).toBe('Red confidential note');
  expect(before.accounts||[]).toHaveLength(0);
  await page.locator('#reportsBtn').click();
  await page.locator('#rptTitle').fill('Red confidential report');
  await page.locator('#udashClose').click();
  await importRegionalFolder(page,info,green);
  await page.locator('#reportsBtn').click();
  const report=await readOutputs(page,green.key);
  await page.locator('#udashClose').click();
  const saved=JSON.parse(await browserSave(page,'#saveProjectBtn'));
  expect.soft(report.embedded.title).toBe('AWS Infrastructure Assessment');
  expect.soft(report.book.Sheets.Summary.A1.v).toBe('AWS Infrastructure Assessment');
  expect.soft(saved.accounts.map(a=>a.id)).toEqual([green.id]);
  expect(saved.annotations).toEqual({});
});

