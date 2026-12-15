const {test,expect}=require('./support/browser-test');
const {BASE,openDashTab}=require('./helpers');
const {browserSave}=require('./support/rule-report-checks.cjs');
const {cases}=require('./support/map-topology-truth.cjs');
const {chooseLayout,verifyPixels}=require('./support/map-image-checks.cjs');

const selected='111111111111',other='222222222222',fixture=cases[0];
const accounts=[{id:selected,label:'Network',textareas:fixture.project.textareas},
  {id:other,label:'Separate',textareas:{in_vpcs:{Vpcs:[{VpcId:'vpc-separate',OwnerId:other,CidrBlock:'10.8.0.0/16'}]},
    in_igws:{InternetGateways:[{InternetGatewayId:'igw-separate',Attachments:[{VpcId:'vpc-separate',State:'available'}]}]},
    in_rts:{RouteTables:[{VpcId:'vpc-separate',RouteTableId:'rtb-separate',Associations:[{Main:true}],Routes:[
      {DestinationCidrBlock:'0.0.0.0/0',GatewayId:'igw-separate',State:'active'}]}]},
    in_subnets:{Subnets:[{SubnetId:'subnet-separate',VpcId:'vpc-separate',OwnerId:other,CidrBlock:'10.8.1.0/24',AvailabilityZone:'us-east-1a'}]}}}
].map(a=>({...a,region:'us-east-1',folderRegion:'us-east-1',visible:true}));

function readPreview(img){
  const xml=new TextDecoder().decode(Uint8Array.from(atob(img.src.split(',')[1]),c=>c.charCodeAt(0)));
  const doc=new DOMParser().parseFromString(xml,'image/svg+xml'),svg=doc.documentElement;
  const pairs=(selector,keys)=>[...svg.querySelectorAll(selector)].map(n=>keys.map(k=>n.dataset[k]).join(' ')).sort();
  const w=Number(svg.getAttribute('width')),h=Number(svg.getAttribute('height')),scale=Math.min(2,8000/w,8000/h);
  return {xml,width:Math.round(w*scale),height:Math.round(h*scale),
    vpcs:pairs('.vpc-group,.exec-card',['vpcId']), peers:pairs('.peering-line,.summary-peer',['pcxId','sourceVpc','targetVpc']),
    routes:pairs('path.route-line[data-sid]',['sid','gid']), transit:pairs('.summary-transit',['vid','gid']),
    internet:pairs('[data-net-vert]',['gid']),count:svg.querySelector('[data-internet-count]')?.textContent,
    bus:svg.querySelectorAll('[data-net-line]').length};
}

test.use({reducedMotion:'reduce'});
for(const mode of ['grid','landingzone','executive']){
  test('account-filtered report diagram includes exactly its own network: '+mode,async({page})=>{
    await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
    await page.goto(BASE);
    const project={_format:'awsmap',_version:'2.0',textareas:{},multiViewMode:true,accounts};
    await page.locator('#loadProjectInput').setInputFiles({name:'scoped-map.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
    await expect(page.locator('#mergeBanner')).toBeVisible();
    await chooseLayout(page,mode);
    await openDashTab(page,'reports');
    for(const account of [selected,other]){
      const own=account===selected,e=fixture.expected;
      await page.locator('#rptAccountFilter').selectOption(account);
      const img=page.locator('#rptPreviewContent #s-architecture img');
      await expect.poll(async()=>(await img.evaluate(readPreview)).vpcs).toEqual(own?[...e.vpcs].sort():['vpc-separate']);
      const view=await img.evaluate(readPreview);
      expect(view.peers).toEqual(own?e.peerings.map(p=>p.join(' ')).sort():[]);
      if(mode==='grid'){
        expect(view.routes).toEqual(own?e.routes.map(p=>p.join(' ')).sort():['subnet-separate igw-separate']);
        expect(view.count).toBe('1 Gateway');expect(view.bus).toBe(1);
      }
      else expect(view.transit).toEqual(own?e.attachments.map(p=>p.join(' ')).sort():[]);
      if(mode!=='executive')expect(view.internet).toEqual(own?e.internet:['igw-separate']);
      const file=await browserSave(page,'#rptExportHTML');
      const png=await page.evaluate(html=>new DOMParser().parseFromString(html,'text/html').querySelector('#s-architecture img').src,file.toString());
      expect(png).toMatch(/^data:image\/png;base64,/);
      await verifyPixels(page,view,png.split(',')[1]);
    }
  });
}
