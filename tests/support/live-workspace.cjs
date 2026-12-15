const {expect,test}=require('@playwright/test');

async function recordLiveWorkspace(description){
  if(process.env.AWS_MAPPER_UI_COVERAGE==='1'){
    await test.info().attach('mapper-live-workspace',{body:description,contentType:'text/plain'});
  }
}

const demoAccounts=[
  {id:'111122223333',vpcs:['production','staging','development','qaautomation','sharedservices','dataplatform']},
  {id:'444455556666',vpcs:['security','drrecovery','edgeservices','management','sandbox','pcicompliant']}
];

async function expectVisibleVpcs(page,ids){
  const cards=page.locator('#mapSvg .vpc-group,#mapSvg .exec-card');
  await expect.poll(()=>cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.vpcId).sort()),
    {message:'Visible VPC identities match the synthetic input'}).toEqual([...ids].sort());
}

async function setWorkspaceLayout(page,mode){
  await page.locator('#zoomLayoutSel [data-layout="'+mode+'"]').click();
  await expect(page.locator('#layoutMode')).toHaveValue(mode);
  const drawing={grid:'.struct-group',landingzone:'.lz-overlay',executive:'.exec-cards'};
  await expect(page.locator('#mapSvg '+drawing[mode])).toBeAttached();
  await expect(page.locator('#loadingOverlay')).toBeHidden();
}

async function checkDemoTransitions(page){
  const ids=accounts=>accounts.flatMap(a=>a.vpcs.map(slug=>'vpc-'+slug));
  const [first,second]=demoAccounts;
  const chip=account=>page.locator('#mergeAcctChips .merge-acct-chip').filter({hasText:account.id});
  await chip(second).click();
  await expectVisibleVpcs(page,ids([first]));
  await setWorkspaceLayout(page,'landingzone');
  await expectVisibleVpcs(page,ids([first]));
  await chip(second).click();
  await chip(first).click();
  await expectVisibleVpcs(page,ids([second]));
  await setWorkspaceLayout(page,'executive');
  await expectVisibleVpcs(page,ids([second]));
  await chip(first).click();
  await setWorkspaceLayout(page,'grid');
  await expectVisibleVpcs(page,ids(demoAccounts));
  await recordLiveWorkspace('Both demo accounts, each alone and both restored across three layouts');
}

async function checkFlatAccountReturn(page,ids){
  const alternate='vpc-retained-comparison';
  const openAccounts=async()=>{
    await page.locator('#tbOverflowBtn').click();
    await page.locator('#tbOverflowMenu').getByRole('button',{name:'Accounts',exact:true}).click();
  };
  await openAccounts();
  await page.locator('#captureCurrentBtn').click();
  const current=page.locator('#accountPanel .account-card').first();
  await expect(current).toBeVisible();
  const textareas={in_vpcs:{Vpcs:[{VpcId:alternate,OwnerId:'933333333333',CidrBlock:'10.233.0.0/16'}]}};
  const file={accountLabel:'Retained comparison',textareas};
  const chooser=page.waitForEvent('filechooser');
  await page.locator('#addAccountBtn').click();
  await (await chooser).setFiles({name:'comparison.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await expect(page.locator('#accountPanel .account-card')).toHaveCount(2);
  await page.locator('#mergeViewBtn').click();
  await expectVisibleVpcs(page,[...ids,alternate]);
  await current.getByText('Hide',{exact:true}).click();
  await page.locator('#accountPanelClose').click();
  await expectVisibleVpcs(page,[alternate]);
  await setWorkspaceLayout(page,'landingzone');
  await expectVisibleVpcs(page,[alternate]);
  await page.locator('#mergeExitBtn').click();
  await expectVisibleVpcs(page,ids);
  await openAccounts();
  for(let i=0;i<2;i++)await page.locator('#accountPanel .account-card').last().getByText('Remove',{exact:true}).click();
  await page.locator('#accountPanelClose').click();
}
async function checkProjectLayouts(page,project){
  const scopes=project.multiViewMode?project.accounts.filter(a=>a.visible!==false):[project];
  const ids=scopes.flatMap(scope=>{
    const raw=scope.textareas?.in_vpcs;
    const data=typeof raw==='string'?JSON.parse(raw):raw;
    return (data?.Vpcs||[]).map(v=>v.VpcId);
  });
  if(!ids.length)return;
  if(!project.accounts?.length)await checkFlatAccountReturn(page,[...new Set(ids)]);
  for(const layout of ['landingzone','executive',project.layout||'grid']){
    await setWorkspaceLayout(page,layout);
    await expectVisibleVpcs(page,[...new Set(ids)]);
  }
  await recordLiveWorkspace(project.accounts?.length?'Project layouts':'Account comparison, Exit Merge and layout changes');
}

module.exports={checkDemoTransitions,checkProjectLayouts,expectVisibleVpcs,setWorkspaceLayout};
