const {test,expect}=require('./support/browser-test');
const {openSample,sample,upload,vpc,subnet,target}=require('./map-workflow-fixture.cjs');

function diffExample() {
  const current=sample('North'),data=current.textareas,other='vpc-secondary';
  data.in_vpcs.Vpcs.push({VpcId:other,OwnerId:'111111111111',CidrBlock:'10.19.0.0/16',Tags:[{Key:'Name',Value:'South'}]});
  data.in_subnets.Subnets[1].VpcId=other;
  const baseline=structuredClone(current);
  data.in_subnets.Subnets[0].CidrBlock='10.12.20.0/24';
  data.in_subnets.Subnets.push({...data.in_subnets.Subnets[0],SubnetId:'subnet-added',CidrBlock:'10.12.30.0/24'});
  baseline.textareas.in_subnets.Subnets.push({...baseline.textareas.in_subnets.Subnets[0],SubnetId:'subnet-removed',CidrBlock:'10.12.31.0/24'});
  return {current,baseline,other};
}

function columnValues(rows,key) {
  return rows.evaluateAll((elements,key)=>elements.map(row=>{
    if(key==='status')return row.dataset.ddCat;
    if(key==='key')return row.dataset.ddKey;
    if(key==='changes')return [...row.cells[5].textContent.matchAll(/\d+/g)].reduce((sum,m)=>sum+Number(m[0]),0);
    return row.cells[{type:1,name:2,vpc:4}[key]].textContent;
  }),key);
}

test('comparison category controls and sort headers return the expected resources in order',async({page})=>{
  const {current,baseline,other}=diffExample();
  await openSample(page,current);
  await page.locator('#diffFileInput').setInputFiles(upload('before.awsmap',baseline));
  const dash=page.locator('#diffDash.open'), rows=dash.locator('tr[data-dd-key]');
  const fixed=[vpc,other,target,'igw-map-fixture','rtb-map-fixture','i-map-fixture','sg-map-fixture','acl-map-fixture'];
  const expected={added:['subnet-added'],modified:[subnet],removed:['subnet-removed'],unchanged:fixed};
  expected.all=Object.values(expected).flat();
  for(const cat of ['added','removed','modified','unchanged','all']){
    await test.step('Filter comparison '+cat,async()=>{
      await dash.locator('#diffDashPills [data-cat="'+cat+'"]').click();
      expect((await columnValues(rows,'key')).sort()).toEqual([...expected[cat]].sort());
    });
  }
  const rank={added:0,removed:1,modified:2,unchanged:3};
  for(const key of ['status','type','name','key','vpc','changes']){
    await test.step('Sort comparison '+key,async()=>{
      const header=dash.locator('th[data-sort-col="'+key+'"]');
      const sortable=values=>key==='status'?values.map(v=>rank[v]):key==='vpc'?values.map(v=>v==='Unknown'?'':v):values;
      const baseline=sortable(await columnValues(rows,key));
      expect(new Set(baseline).size).toBeGreaterThan(1);
      const ascending=baseline.slice().sort((a,b)=>typeof a==='number'?a-b:a.localeCompare(b));
      const initialAscending=await header.evaluate(el=>el.classList.contains('dd-sort-asc'));
      for(const desc of [initialAscending,!initialAscending]){
        await header.click();
        expect(sortable(await columnValues(rows,key))).toEqual(desc?[...ascending].reverse():ascending);
      }
    });
  }
});
