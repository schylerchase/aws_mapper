const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {test,expect}=require('./support/browser-test');
const {BASE}=require('./helpers');
const {verifyEditable}=require('./support/editable-map-truth.cjs');
const JSZip=require('../libs/jszip.min.js');
const {cases,attachmentOnly,edgeTypes}=require('./support/map-topology-truth.cjs');

async function openDiagram(page,fixture,mode){
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'topology.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(fixture.project))});
  await expect(page.locator('.vpc-group').first()).toBeAttached();
  await page.locator('#zoomLayoutSel [data-layout="'+mode+'"]').click();
  await expect(page.locator(mode==='executive'?'.exec-card':'.vpc-group').first()).toBeAttached();
  await page.locator('#ebToggle').click();
}

async function downloadBytes(page,selector){
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  assert.equal(await file.failure(),null);
  return fs.readFile(await file.path());
}

for(const fixture of [...cases,attachmentOnly,edgeTypes])for(const mode of ['grid','landingzone','executive']){
  test('editable map topology: '+fixture.name+' / '+mode,async({page})=>{
    await openDiagram(page,fixture,mode);
    await verifyEditable(page,selector=>downloadBytes(page,selector),fixture,mode);
  });
}

test('downloaded diagrams retain an attachment without routes and distinguish loaded from reported inventory',async({page})=>{
  const fixture=structuredClone(cases[0]),input=fixture.project.textareas;
  const table=input.in_rts.RouteTables.find(rt=>rt.RouteTableId==='rtb-app');
  table.Routes=table.Routes.filter(r=>r.TransitGatewayId!=='tgw-backup');
  fixture.expected.routes=fixture.expected.routes.filter(([,id])=>id!=='tgw-backup');
  input.in_vpces.VpcEndpoints.push({...input.in_vpces.VpcEndpoints[0],VpcEndpointId:'vpce-other'});
  input.in_r53={HostedZones:[{Id:'/hostedzone/ZTEST',Name:'example.test.',Config:{PrivateZone:true},ResourceRecordSetCount:4}]};
  input.in_r53records={ResourceRecordSets:[{HostedZoneId:'ZTEST',Name:'app.example.test.',Type:'A',ResourceRecords:[{Value:'192.0.2.1'}]}]};
  await openDiagram(page,fixture,'grid');
  let lucid;
  await verifyEditable(page,async(selector,ext)=>{
    const bytes=await downloadBytes(page,selector);
    if(ext==='lucid')lucid=JSON.parse(await (await JSZip.loadAsync(bytes)).file('document.json').async('string'));
    return bytes;
  },fixture,'grid');
  const shapes=lucid.pages[0].shapes;
  const details=shapes.map(s=>Object.fromEntries((s.customData||[]).map(p=>[p.key,p.value])));
  expect(details.find(s=>s['VPC ID']==='vpc-spoke')['VPC Endpoints']).toBe('2');
  expect(shapes.some(s=>s.text.includes('VPCE (2)'))).toBe(true);
  expect(details.find(s=>s['Zone ID']==='ZTEST').Records).toBe('1 loaded / 4 reported');
});

// Covers: src/exports/exports-lucid.js src/exports/exports-visio.js
test('overlapping network identities withhold both editable downloads until a single inventory is opened',async({page})=>{
  const fixture=cases[0],owner='222222222222',other=structuredClone(fixture.project.textareas);
  for(const row of [...other.in_vpcs.Vpcs,...other.in_subnets.Subnets])row.OwnerId=owner;
  const accounts=[fixture.project.textareas,other].map((textareas,i)=>({id:i?owner:'111111111111',label:'Fixture '+i,
    region:'us-east-1',folderRegion:'us-east-1',textareas}));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const load=project=>page.locator('#loadProjectInput').setInputFiles({name:'scope.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(project))});
  await load({_format:'awsmap',_version:'2.0',multiViewMode:true,textareas:{},accounts});
  await expect(page.locator('#mapSvg')).toContainText(/relationships.*withheld/i);
  const files=[];
  page.on('download',file=>files.push(file.suggestedFilename()));
  await page.locator('#ebToggle').click();
  const warning=page.getByText(/Select one account or region to export resources with overlapping IDs/);
  for(const id of ['expVsdx','expLucidDl']){
    await page.locator('#'+id).click();
    await page.evaluate(()=>window.AppModules.showToast('Loaded 2 accounts in merge view'));
    await expect(warning).toBeVisible();
    if(id==='expVsdx')await expect(warning).toHaveCount(0,{timeout:8000});
  }
  assert.deepEqual(files,[]);
  await load(fixture.project);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(3);
  if(!await page.locator('#expLucidDl').isVisible())await page.locator('#ebToggle').click();
  await verifyEditable(page,sel=>downloadBytes(page,sel),fixture,'grid');
  assert.equal(files.length,2);
});

for(const mode of ['grid','landingzone']){
  test('CloudFront origins match exact load-balancer hostnames once in '+mode+' and its Lucid file',async({page})=>{
    const fixture=structuredClone(cases[0]),inputs=fixture.project.textareas,host='orders-lb.example.test';
    const lb={VpcId:'vpc-spoke',LoadBalancerName:'orders',LoadBalancerArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/app/orders/1234',
      DNSName:host,Scheme:'internal',Type:'application',AvailabilityZones:[{SubnetId:'subnet-app',ZoneName:'us-east-1a'}]};
    inputs.in_albs={LoadBalancers:[lb]};
    const distribution=(Id,DomainName,hosts)=>({Id,DomainName,Origins:{Items:hosts.map((h,i)=>({Id:'origin-'+i,DomainName:h}))}});
    inputs.in_cf={DistributionList:{Items:[distribution('D1','exact.test',[host.toUpperCase()+'.',host]),
      distribution('D2','near.test',[host+'.other.test','other-'+host])]}};
    await openDiagram(page,fixture,mode);
    await page.locator('#btnExpand').click();
    await page.locator('#btnExpand').click();
    const card=page.locator('#mapSvg .res-node').filter({hasText:'orders'});
    await expect(card).toHaveCount(1);
    await expect(card.locator('text').filter({hasText:'exact.test'})).toHaveCount(1);
    await expect(card).not.toContainText('near.test');
    if(!await page.locator('#expLucidDl').isVisible())await page.locator('#ebToggle').click();
    const bytes=await downloadBytes(page,'#expLucidDl');
    const doc=JSON.parse(await (await JSZip.loadAsync(bytes)).file('document.json').async('string'));
    const cards=doc.pages[0].shapes.filter(s=>s.text.includes('ALB: orders'));
    expect(cards).toHaveLength(1);
    expect(cards[0].text.match(/exact\.test/g)).toHaveLength(1);
    expect(cards[0].text).not.toContain('near.test');
  });
}

for(const mode of ['grid','landingzone','executive']){
  test('editable '+mode+' diagram distinguishes all known load balancer types and missing type',async({page})=>{
    const fixture=structuredClone(cases[0]);
    const expected=[['app','application','ALB'],['stream','network','NLB'],['inspection','gateway','GWLB'],['unspecified',undefined,'LB']];
    fixture.project.textareas.in_albs={LoadBalancers:expected.map(([name,Type])=>({
      Type,LoadBalancerName:name,LoadBalancerArn:'arn:aws:elasticloadbalancing:us-east-1:111111111111:loadbalancer/'+name,
      VpcId:'vpc-spoke',AvailabilityZones:[{SubnetId:'subnet-app',ZoneName:'us-east-1a'}]
    }))};
    await openDiagram(page,fixture,mode);
    const zip=await JSZip.loadAsync(await downloadBytes(page,'#expLucidDl'));
    const doc=JSON.parse(await zip.file('document.json').async('string'));
    const fields=s=>Object.fromEntries((s.customData||[]).map(p=>[p.key,p.value]));
    if(mode==='executive'){
      const card=doc.pages[0].shapes.map(fields).find(s=>s['VPC ID']==='vpc-spoke');
      expect(card['Load Balancers']).toBe('4');
      expect(card.ALBs).toBeUndefined();
    }else for(const [name,,label] of expected){
      const card=doc.pages[0].shapes.find(s=>fields(s).Name===name);
      expect(card.text).toContain(label+': '+name);
      expect(fields(card).Type).toBe(label);
    }
    const vsdx=await JSZip.loadAsync(await downloadBytes(page,'#expVsdx'));
    const xml=await vsdx.file('visio/pages/page1.xml').async('string');
    const label=await page.evaluate(xml=>{
      const doc=new DOMParser().parseFromString(xml,'application/xml');
      return [...doc.querySelectorAll('Shapes > Shape')].find(shape=>
        [...shape.querySelectorAll('Cell[N="Value"]')].some(c=>c.getAttribute('V')==='subnet-app'))?.querySelector('Text')?.textContent;
    },xml);
    for(const [,,type] of expected)expect(label).toContain('1 '+type);
    expect(label).not.toContain('4 ALB');
  });
}
