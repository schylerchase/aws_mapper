const fs = require('node:fs/promises');
const path = require('node:path');
const {test,expect} = require('./support/browser-test');
const {BASE} = require('./helpers');

const vpc='vpc-00000000000000011', igw='igw-00000000000000001', nat='nat-00000000000000002';
const [web, partner, app]=[1,2,3].map(n=>'subnet-'+String(n).padStart(17,'0'));
const owner='111122223333', region='us-east-1';
const publicRange='0.0.0.0/0', partnerRange='203.0.113.0/24', staleRange='192.0.2.0/26';
const tags=name=>[{Key:'Name',Value:name}];

function table(i, subnet, routes) {
  return {VpcId:vpc,OwnerId:owner,RouteTableId:'rtb-'+String(i).padStart(17,'0'),
    Associations:[{SubnetId:subnet,Main:false,AssociationState:{State:'associated'}}],Routes:routes};
}

async function importNetwork(page,info) {
  const root=info.outputPath('collector'), dir=path.join(root,'development',region);
  const subnet=(id,i)=>({VpcId:vpc,OwnerId:owner,SubnetId:id,CidrBlock:'10.84.'+i+'.0/24',
    AvailabilityZone:region+'a',Tags:tags(['Web','Partner','Application'][i])});
  const route=(DestinationCidrBlock,State='active')=>({GatewayId:igw,DestinationCidrBlock,State});
  const files={'vpcs.json':{Vpcs:[{VpcId:vpc,OwnerId:owner,CidrBlock:'10.84.0.0/16',Tags:tags('Network hub')}]},
    'subnets.json':{Subnets:[web,partner,app].map(subnet)},
    'internet-gateways.json':{InternetGateways:[{InternetGatewayId:igw,OwnerId:owner,Attachments:[{VpcId:vpc,State:'available'}]}]},
    'nat-gateways.json':{NatGateways:[{VpcId:vpc,SubnetId:web,NatGatewayId:nat,State:'available'}]},
    'route-tables.json':{RouteTables:[table(1,web,[route(publicRange)]),table(2,partner,[route(partnerRange)]),
      table(3,app,[route(staleRange,'blackhole'),{NatGatewayId:nat,DestinationCidrBlock:publicRange,State:'active'}])]}};
  await fs.mkdir(dir,{recursive:true});
  for(const [name,data] of Object.entries(files))await fs.writeFile(path.join(dir,name),JSON.stringify(data));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click()]);
  await chooser.setFiles(root);
  await expect(page.locator('#mapSvg .vpc-group')).toHaveCount(1);
}

const gateway=(page,id)=>page.locator('#mapSvg [data-map-action="open-gateway"][data-gwid="'+id+'"] > circle');
const subnetNode=(page,id)=>page.locator('#mapSvg .subnet-node[data-subnet-id="'+id+'"]');
const caption=(page,id)=>page.locator('.route-label-g.visible[data-gid="'+id+'"]');
async function fit(page) {
  await page.locator('#zoomFit').click();
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
}
async function setup(page,info,layout) {
  await importNetwork(page,info);
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  await fit(page);
}

for(const layout of ['grid','landingzone']){
  test('following a subnet to its gateway and a neighboring NAT selects the clicked resource in '+layout,async({page},info)=>{
    await setup(page,info,layout);
    await subnetNode(page,partner).click();
    await expect(page.locator('#dpSub')).toContainText(partner);
    await fit(page);
    await gateway(page,igw).click();
    await expect(page.locator('#dpSub')).toContainText(igw);
    await gateway(page,nat).hover();
    await expect(page.locator('#tooltip')).toBeVisible();
    await expect(page.locator('#tooltip')).toContainText(nat);
    await expect(page.locator('#dpSub')).toContainText(igw);
    await gateway(page,nat).click();
    await expect(page.locator('#dpSub')).toContainText(nat);
    await gateway(page,igw).click();
    await expect(page.locator('#dpSub')).toContainText(igw);
    await page.locator('#hlLockInd').click();
    await expect(page.locator('#hlLockInd')).toBeHidden();
    await expect(page.locator('.map-root')).not.toHaveClass(/hl-active/);
  });

  test('only the selected subnet destinations or gateway consumers highlight in '+layout,async({page},info)=>{
    await setup(page,info,layout);
    await subnetNode(page,partner).hover();
    await expect(caption(page,igw)).toContainText(partnerRange);
    await expect(caption(page,igw)).not.toContainText(publicRange);
    await expect(caption(page,nat)).toHaveCount(0);
    const edges=page.locator('.route-trunk.animated[data-sid][data-gid="'+igw+'"]');
    if(layout==='landingzone')await expect(edges).toHaveAttribute('data-sid',partner);
    await gateway(page,igw).hover();
    await expect(caption(page,igw)).toContainText('2 destinations');
    await expect(page.locator('#tooltip')).toContainText(publicRange);
    await expect(page.locator('#tooltip')).toContainText(partnerRange);
    await expect(page.locator('#tooltip')).not.toContainText(staleRange);
    const highlighted=page.locator('.gw-node.gw-hl, .lz-gw-node.lz-hl');
    await expect(highlighted).toHaveCount(1);
    await expect(highlighted).toHaveAttribute('data-gwid',igw);
    if(layout==='landingzone'){
      const subnetIds=await edges.evaluateAll(nodes=>nodes.map(node=>node.dataset.sid).sort());
      expect(subnetIds).toEqual([web,partner]);
    }
    await gateway(page,igw).click();
    const panel=page.locator('#detailPanel.open');
    await panel.getByRole('button',{name:/Connected Subnets/i}).click();
    const linked=await panel.locator('.record-relations [data-act="sub"]:visible').evaluateAll(a=>a.map(e=>e.dataset.id).sort());
    expect(linked).toEqual([web,partner]);
  });
}
