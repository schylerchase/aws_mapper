const {test,expect}=require('./support/browser-test');
const {AxeBuilder}=require('@axe-core/playwright');
const {BASE,loadDemo,openDashTab,clickSubnet}=require('./helpers');
const fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
const {cases}=require('./support/map-topology-truth.cjs');
const {textContrast}=require('./support/text-contrast.cjs');
const {diagramContrast}=require('./support/diagram-contrast.cjs');

function describe(nodes){
  return nodes.map(node=>({target:node.target.join(' '),element:node.html.slice(0,120),
    reason:node.failureSummary,colors:node.any[0]?.data}));
}

async function axeScan(page){
  const {violations,incomplete,passes}=await new AxeBuilder({page}).setLegacyMode(!!process.env.MAPPER_EXE_UI).withRules(['color-contrast']).analyze();
  const failed=violations.flatMap(v=>describe(v.nodes));
  const review=incomplete.flatMap(v=>describe(v.nodes));
  const passed=passes.reduce((n,v)=>n+v.nodes.length,0);
  return {passed,failed,review};
}

async function scan(page,screen,selector,root){
  await expect(page.locator(selector).first(),screen).toBeVisible();
  const {passed,failed,review}=root?await page.locator(root).evaluate(textContrast):await axeScan(page);
  if(!root){
    const surface=screen.startsWith('tab-')?'#udashBody':screen==='exports'?'#exportChoices':selector;
    const local=await page.locator(surface).evaluate(textContrast);
    expect.soft(local.passed,screen+' text inside '+surface).toBeGreaterThan(0);
    failed.push(...local.failed);
    review.push(...local.review);
  }
  const file=test.info().outputPath(screen+'.json');
  await fs.writeFile(file,JSON.stringify({screen,passed,failed,review},null,2));
  expect.soft(passed,screen+' measured text').toBeGreaterThan(0);
  expect.soft(failed.slice(0,3),screen+' contrast failures: '+failed.length).toEqual([]);
}

async function setTheme(page,theme){
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
}

async function workspace(page,theme){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await setTheme(page,theme);
  if(page.archived)await expect(page.locator('#kitChooseFolder')).toBeVisible();
  else await expect(page.locator('.landing-card').last()).toHaveCSS('opacity','1');
  await scan(page,'landing','#landingDash');
  if(page.archived){
    await page.locator('#landingDemo').click();
    await page.getByRole('button',{name:'Expand sidebar'}).click();
  }
  await page.locator('#settingsGear').click();
  await scan(page,'settings','#settingsPopover');
  await page.locator('#settingsGear').click();
  if(page.archived)await page.getByRole('button',{name:'Collapse sidebar'}).click();
  else await page.evaluate(()=>document.getElementById('loadDemo').click());
  await page.locator('.vpc-group').first().waitFor({state:'attached'});
  await scan(page,'workspace','#bottomToolbar');
  await page.locator('#helpBtn').click();
  await scan(page,'help','#helpOverlay','#helpOverlay');
  await page.locator('#helpClose').click();
  await page.locator('#ebToggle').click();
  await scan(page,'exports','#expTerraform');
  await page.locator('#expTerraform').click();
  await scan(page,'infrastructure','#iacModal');
  await page.locator('#iacClose').click();
  await clickSubnet(page);
  await scan(page,'details','#detailPanel.open');
}

async function reports(page,theme){
  await loadDemo(page);
  await setTheme(page,theme);
  await openDashTab(page,'classification');
  const tabs=page.locator('#udashTabs button');
  const views=await tabs.evaluateAll(els=>els.map(el=>el.dataset.view));
  expect(views).toHaveLength(9);
  for(const view of views){
    await page.locator('#udashTabs [data-view="'+view+'"]').click();
    await scan(page,'tab-'+view,'#udashTabs [data-view="'+view+'"][aria-pressed=true]');
  }
  await openDashTab(page,'reports');
  await scan(page,'preview','#rptPreviewContent .rpt-section','#rptPreviewContent');
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#rptExportHTML').click()]);
  const standalone=await page.context().newPage();
  try{
    await standalone.setContent(await fs.readFile(await file.path(),'utf8'));
    await scan(standalone,'saved-report','#s-exec-summary','body');
  }finally{await standalone.close();}
}

test('contrast detector distinguishes unreadable, translucent, hidden and empty text',async({page})=>{
  if(page.archived){
    await page.goto(BASE);
    await expect(page.locator('#landingDash')).toBeVisible();
    const sample=await page.locator('#landingDash').evaluate(textContrast);
    expect(sample.passed).toBeGreaterThan(0);
    page=await page.context().newPage();
  }
  await page.setContent('<main style="background:white"><span style="color:#888">faint</span>'+
    '<b style="opacity:.2">washed out</b><b hidden>hidden</b><strong>clear</strong><div></div></main>');
  const result=await page.locator('main').evaluate(textContrast);
  expect(result.failed.map(x=>x.target)).toEqual(['SPAN','B']);
  expect(result.passed).toBe(1);
  expect((await page.locator('div').evaluate(textContrast)).passed).toBe(0);
});

for(const theme of ['light','dark'])test.describe('App contrast '+theme,()=>{
  test.use({colorScheme:theme,reducedMotion:'reduce',viewport:{width:1536,height:776}});
  for(const [layout,name] of [['executive','Executive'],['grid','Grid'],['landingzone','Hub-Spoke']]){
  // Covers: src/modules/executive-layout.js src/modules/report-html.js src/styles/main.css src/app-core.js index.html
  test(name+' map, preview and saved report have readable labels',async({page})=>{
    await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
    await page.goto(pathToFileURL('out/web/index.html').href);
    await setTheme(page,theme);
    await page.locator('#loadProjectInput').setInputFiles({name:'known.awsmap',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(cases[0].project))});
    await page.locator('.vpc-group').first().waitFor();
    if(layout!=='grid')await page.locator('#zoomLayoutSel [data-layout='+layout+']').click();
    if(layout==='executive')await expect(page.locator('.exec-card')).toHaveCount(3);
    await page.locator('#reportsBtn').click();
    await page.locator('#rptPreviewContent .diagram-img').waitFor();
    const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#rptExportHTML').click()]);
    const png=await page.evaluate(s=>new DOMParser().parseFromString(s,'text/html').querySelector('.diagram-img').src,
      await fs.readFile(await file.path(),'utf8'));
    expect(png).toMatch(/^data:image\/png;base64,/);
    const result=await page.evaluate(diagramContrast,png);
    expect(result.failures,'live, preview, downloaded PNG ratios').toEqual([]);
    expect(result.previewLabels,'visible preview labels').toEqual(result.labels);
    expect(result.labels).toEqual(expect.arrayContaining(cases[0].expected.vpcs));
    if(layout!=='executive'){
      expect(result.labels).toEqual(expect.arrayContaining(['PUBLIC','PRIVATE','No resources mapped']));
      return;
    }
    expect(result.labels).toEqual(expect.arrayContaining([
      'vpc-hub','vpc-spoke','vpc-isolated','tgw-transit','tgw-backup','3 listed'
    ]));
    expect(result.labels.filter(name=>name==='TGW')).toHaveLength(3);
    const blank=await page.evaluate(()=>{
      const c=document.createElement('canvas');
      const label=document.querySelector('.exec-card text');
      label.style.fill=getComputedStyle(document.querySelector('.exec-card rect')).fill;
      return c.toDataURL();
    });
    const broken=await page.evaluate(diagramContrast,blank);
    expect(broken.failures.some(f=>Number(f.ratios[0])<4.5)).toBe(true);
    expect(broken.failures.filter(f=>Number(f.ratios[2])<4.5)).toHaveLength(result.labels.length);
  });
  }
  // Covers: src/modules/dom-helpers.js
  test('notification contrast',async({page})=>{
    await page.goto(BASE);
    await setTheme(page,theme);
    await page.evaluate(()=>window.AppModules.showToast('Contrast sample',10000));
    const toast=await page.getByText('Contrast sample',{exact:true}).evaluate(textContrast);
    expect(toast.passed).toBe(1);
    expect(toast.failed).toEqual([]);
  });
  for(const check of [workspace,reports]){
    test(check.name,async({page})=>{
      test.setTimeout(240000);
      await check(page,theme);
    });
  }
});
