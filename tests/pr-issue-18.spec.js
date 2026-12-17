const { test, expect } = require('./support/browser-test');
const BASE = process.env.AWS_MAPPER_TEST_URL || 'http://localhost:8377/index.html';
async function openApp(page) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof _loadProjectData === 'function');
}
function project(id, extra = {}) {
  return { _format: 'awsmap', textareas: { in_vpcs: { Vpcs: [{ VpcId: id, CidrBlock: '10.0.0.0/16', OwnerId: '111111111111' }] } }, ...extra };
}
async function recoverFolder(page,ids){
  if(page.archived)await require('./rc/exe-inputs.cjs').reopen(page);
  else{
    await expect.poll(()=>page.evaluate(()=>Boolean(sessionStorage.getItem('aws_mapper_session')))).toBe(true);
    await page.reload();
    await page.getByRole('button',{name:'Restore',exact:true}).click();
  }
  await expect.poll(()=>page.locator('#mapSvg .vpc-group').evaluateAll(nodes=>nodes.map(n=>n.dataset.vpcId).sort())).toEqual(ids);
  return require('./map-workflow-fixture.cjs').jsonDownload(page,()=>page.locator('#saveProjectBtn').click());
}

test('ordinary folder imports write recovery data without input events', async ({ page }) => {
  await openApp(page);
  await page.evaluate(data => importFolder({ _structure: 'flat', files: { 'vpcs.json': data } }), project('vpc-folder').textareas.in_vpcs);
  const saved=await recoverFolder(page,['vpc-folder']);
  expect(saved.textareas.in_vpcs.Vpcs.map(v=>v.VpcId)).toEqual(['vpc-folder']);
});
test('merged folder recovery restores both regions and the west Lambda without manual input', async ({ page }) => {
  await openApp(page);
  await page.evaluate(data => importFolder(data), { _structure: 'multi-region', regions: {
    'us-east-1': { 'vpcs.json': project('vpc-east').textareas.in_vpcs },
    'us-west-2': { 'vpcs.json': { Vpcs: [{ VpcId: 'vpc-west', CidrBlock: '10.1.0.0/16', OwnerId: '111111111111' }] }, 'lambda.json': { Functions: [{ FunctionName: 'recovery-function', FunctionArn: 'arn:aws:lambda:us-west-2:111111111111:function:recovery-function', Runtime: 'python3.12', VpcConfig: { VpcId: 'vpc-west', SubnetIds: [], SecurityGroupIds: [] } }] } }
  } });
  const saved=await recoverFolder(page,['vpc-east','vpc-west']);
  expect(saved.textareas.in_vpcs.Vpcs.map(v=>v.VpcId).sort()).toEqual(['vpc-east','vpc-west']);
  expect(saved.textareas.in_lambda.Functions.map(fn=>fn.FunctionName)).toEqual(['recovery-function']);
  expect(saved.accounts.map(account=>account.folderRegion).sort()).toEqual(['us-east-1','us-west-2']);
  const west=saved.accounts.find(account=>account.folderRegion==='us-west-2');
  const lambda=west.textareas.in_lambda;
  expect((typeof lambda==='string'?JSON.parse(lambda):lambda).Functions[0].VpcConfig.VpcId).toBe('vpc-west');
});
