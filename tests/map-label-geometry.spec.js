const { test, expect } = require('./support/browser-test');
const { BASE, loadDemo } = require('./helpers');

function account(index) {
  const accountId = index ? '222222222222' : '111111111111';
  const vpcId = 'vpc-lab-' + index, subnet = 'subnet-lab-' + index, igw = 'igw-lab-' + index;
  const name = (index ? 'spoke-' : 'hub-') + 'WideWW-Narrowiii-'.repeat(6);
  const tag = Value => [{ Key: 'Name', Value }];
  return { id: accountId, label: 'Fictional account ' + index, region: 'us-east-1', textareas: {
    in_vpcs: { Vpcs: [{ VpcId: vpcId, OwnerId: accountId, CidrBlock: '10.' + index + '.0.0/16', Tags: tag(name) }] },
    in_subnets: { Subnets: [{ SubnetId: subnet, VpcId: vpcId, OwnerId: accountId, AvailabilityZone: 'us-east-1a', CidrBlock: '10.' + index + '.1.0/24' }] },
    in_igws: { InternetGateways: [{ InternetGatewayId: igw, OwnerId: accountId,
      Tags: tag(index ? 'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii' : 'WWWWWWWWWWWWWWWWWWW'),
      Attachments: [{ VpcId: vpcId, State: 'available' }] }] },
    in_rts: { RouteTables: [{ VpcId: vpcId, RouteTableId: 'rtb-lab-' + index,
      Associations: [{ SubnetId: subnet }], Routes: [{ DestinationCidrBlock: '0.0.0.0/0', GatewayId: igw, State: 'active' }] }] }
  }};
}

async function openMap(page, layout) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({ name: 'label-example.awsmap', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ _format: 'awsmap', _version: '2.0', layout,
      multiViewMode: true, textareas: {}, accounts: [account(0), account(1)] })) });
  const cards = page.locator(layout === 'executive' ? '.exec-card' : '.vpc-group');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('#loadingOverlay')).toBeHidden();
}

for (const layout of ['grid','landingzone']) {
  test(layout + ' centers gateway labels and fits VPC names without stretching', async ({ page }) => {
    await openMap(page, layout);
    const gateways = page.locator(layout === 'grid' ? '.gw-node' : '.lz-gw-node');
    await expect(gateways).toHaveCount(2);
    for (const [zoom, scale] of [[1,1],[1.58,1.45]]) {
      if (scale > 1) for (let i = 0; i < 3; i++) await page.keyboard.press('Control+=');
      await expect(page.locator('#gTxtVal')).toHaveText(Math.round(scale * 100) + '%');
      // The initial fit runs on the third animation frame after a layout change.
      await page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
      await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
      await page.evaluate(k => d3.select('#mapSvg').interrupt().call(_mapZoom.scaleTo, k), zoom);
      await expect.poll(() => page.locator('.map-root').evaluate(el => el.transform.baseVal.consolidate().matrix.a))
        .toBeCloseTo(zoom, 2);
      const geometry = await gateways.evaluateAll(nodes => nodes.map(group => {
        const plate = group.querySelector('rect').getBBox();
        const text = group.querySelectorAll('text')[1].getBBox();
        const disc = group.querySelector('circle').getBBox(), abbreviation = group.querySelector('text').getBBox();
        const center = (box, axis) => box[axis] + box[axis === 'x' ? 'width' : 'height'] / 2;
        const screenPlate = group.querySelector('rect').getBoundingClientRect();
        const screenText = group.querySelectorAll('text')[1].getBoundingClientRect();
        return { screenGap: center(screenPlate,'y') - center(screenText,'y'), x: center(plate,'x') - center(text,'x'), y: center(plate,'y') - center(text,'y'),
          discOffset: center(disc,'y') - center(abbreviation,'y'), padding: (plate.width - text.width) / 2 };
      }));
      for (const row of geometry) {
        expect(Math.abs(row.screenGap)).toBeLessThan(1);
        expect(Math.abs(row.x)).toBeLessThan(1);
        expect(Math.abs(row.y)).toBeLessThan(1);
        expect(Math.abs(row.discOffset)).toBeLessThan(1.5);
        expect(row.padding).toBeGreaterThanOrEqual(4);
        expect(row.padding).toBeLessThanOrEqual(9);
      }
    }
    const stripe = page.locator('.vpc-account-label');
    await expect(stripe).toHaveCount(2);
    for (const delta of await stripe.evaluateAll(labels => labels.map(label => {
      const a = label.getBoundingClientRect(), b = label.previousElementSibling.getBoundingClientRect();
      return Math.abs(a.x + a.width/2 - b.x - b.width/2) + Math.abs(a.y + a.height/2 - b.y - b.height/2);
    }))) expect(delta).toBeLessThan(2);
    const headings = await page.locator('.vpc-label').evaluateAll(labels => labels.map(el => {
      const card = el.parentNode.querySelector('rect').getBBox(), bounds = el.getBBox();
      const meta = el.parentNode.querySelector('.vpc-cidr').getBBox();
      return { stretched: el.hasAttribute('textLength'), inset: bounds.x-card.x,
        right: card.x+card.width-bounds.x-bounds.width, aligned: Math.abs(meta.x-bounds.x) };
    }));
    for (const heading of headings) {
      expect(heading.stretched).toBe(false);
      expect(heading.inset).toBeGreaterThanOrEqual(16);
      expect(heading.right).toBeGreaterThanOrEqual(8);
      expect(heading.aligned).toBeLessThan(2);
    }
  });
}

test('executive VPC names leave room for their region', async ({ page }) => {
  await openMap(page, 'executive');
  for (const card of await page.locator('.exec-card').all()) {
    const gap = await card.evaluate(g => {
      const [name, region] = [...g.querySelectorAll('text')].map(t => t.getBBox());
      return region.x - name.x - name.width;
    });
    expect(gap).toBeGreaterThanOrEqual(6);
  }
});


test('Development NAT-1b continues straight from the middle subnet junction at 122% zoom', async ({ page }) => {
  await page.setViewportSize({width:1798,height:1253});
  await loadDemo(page);
  const gateway = page.locator('.gw-node').filter({hasText:/Development[- ]nat-1b/i});
  await expect(gateway).toHaveCount(1);
  await expect(page.locator('#loadingOverlay')).toBeHidden();
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
  await gateway.evaluate(node => {
    const circle = node.querySelector('circle');
    const transform = d3.zoomIdentity.translate(900 - circle.cx.baseVal.value * 1.22, 600 - circle.cy.baseVal.value * 1.22).scale(1.22);
    d3.select('#mapSvg').interrupt().call(_mapZoom.transform, transform);
  });
  await expect.poll(() => page.locator('.map-root').evaluate(el => el.transform.baseVal.consolidate().matrix.a)).toBeCloseTo(1.22, 2);
  const geometry = await gateway.evaluate(node => {
    const gid = node.dataset.gwid, centerY = element => {
      const rect = element.getBoundingClientRect();
      return (rect.top + rect.bottom) / 2;
    };
    const routes = [...document.querySelectorAll('.route-junction[data-sid]')].filter(e => e.dataset.gid === gid);
    const connector = [...document.querySelectorAll('.route-trunk:not([data-vert])')].find(e => e.dataset.gid === gid);
    const name = node.querySelector('.gw-name').getBoundingClientRect();
    const plate = node.querySelector('.gw-label-bg').getBoundingClientRect();
    return { subnetIds: routes.map(e => e.dataset.sid), vpcs: [...new Set(routes.map(e=>e.dataset.vid))],
      junctions: routes.map(centerY).sort((a,b)=>a-b), gatewayY:centerY(node.querySelector('circle')), exitY:centerY(connector),
      labelOffset: (name.left+name.right-plate.left-plate.right)/2 };
  });
  expect(geometry.vpcs).toEqual(['vpc-development']);
  expect(new Set(geometry.subnetIds).size).toBe(3);
  expect(geometry.junctions.length).toBe(3);
  expect(Math.abs(geometry.labelOffset)).toBeLessThan(1);
  expect(geometry.exitY).toBeCloseTo(geometry.gatewayY, 1);
  expect(geometry.gatewayY).toBeCloseTo(geometry.junctions[1], 1);
});

for (const layout of ['Grid','Hub-Spoke']) {
  test(layout + ' VPC endpoint badges clear the account stripe', async ({page})=>{
    await loadDemo(page);
    await page.getByRole('button',{name:layout,exact:true}).click();
    await expect(page.locator('#loadingOverlay')).toBeHidden();
    const measurements=await page.locator('#mapSvg').evaluate(svg=>{
      const labels=[...svg.querySelectorAll('text')].filter(el=>/^\d+ VPCE$/.test(el.textContent));
      return [...svg.querySelectorAll('.vpc-group')].flatMap(group=>{
        const stripe=group.querySelector('.vpc-account-stripe');
        if(!stripe)return [];
        const box=group.querySelector('rect').getBBox(),stripeBox=stripe.getBBox();
        const titleX=Number(group.querySelector('.vpc-label').getAttribute('x'));
        const inside=labels.filter(el=>{
          const point=el.getBBox();
          return point.x>=box.x && point.x<box.x+box.width && point.y>=box.y && point.y<box.y+box.height;
        });
        return inside.map(el=>{
          const badge=el.previousElementSibling.getBBox();
          return { count:inside.length, id:group.dataset.vpcId, inset:badge.x-titleX,
            stripeGap:badge.x-stripeBox.x-stripeBox.width, bottomGap:box.y+box.height-badge.y-badge.height };
        });
      });
    });
    expect(measurements.map(row=>row.id)).toContain('vpc-qaautomation');
    for (const row of measurements) {
      expect(row.count,row.id+' duplicate endpoint badges').toBe(1);
      expect(row.stripeGap,row.id+' stripe clearance').toBeGreaterThanOrEqual(4);
      expect(Math.abs(row.inset),row.id+' content alignment').toBeLessThan(1);
      expect(row.bottomGap,row.id+' bottom clearance').toBeGreaterThanOrEqual(4);
    }
  });
}

test('an IGW with one public subnet stays level beside a flexible NAT', async ({page}) => {
  const owner = '111111111111', vpc = 'vpc-route-example', igw = 'igw-route-example', nat = 'nat-route-example';
  const subnets = ['private-a','private-b','public','private-c'].map((name, i) => ({
    VpcId:vpc, OwnerId:owner, SubnetId:'subnet-'+name, AvailabilityZone:'us-east-1a', CidrBlock:'10.0.'+i+'.0/24'
  }));
  const routes = subnets.map(s => ({VpcId:vpc, RouteTableId:'rtb-'+s.SubnetId, Associations:[{SubnetId:s.SubnetId}],
    Routes:[{DestinationCidrBlock:'0.0.0.0/0',State:'active', ...(s.SubnetId==='subnet-public'?{GatewayId:igw}:{NatGatewayId:nat})}]}));
  const project = {_format:'awsmap',layout:'grid',textareas:{
    in_vpcs:{Vpcs:[{VpcId:vpc,OwnerId:owner,CidrBlock:'10.0.0.0/16'}]}, in_subnets:{Subnets:subnets}, in_rts:{RouteTables:routes},
    in_igws:{InternetGateways:[{InternetGatewayId:igw, Tags:[{Key:'Name',Value:'Example Internet Gateway'}], Attachments:[{VpcId:vpc,State:'available'}]}]},
    in_nats:{NatGateways:[{NatGatewayId:nat,VpcId:vpc,SubnetId:'subnet-public',State:'available',Tags:[{Key:'Name',Value:'Example NAT'}]}]}
  }};
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded','1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({name:'one-public-branch.awsmap',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.locator('.gw-node')).toHaveCount(2);
  await expect(page.locator('#loadingOverlay')).toBeHidden();
  const evidence = await page.evaluate(({igw,nat}) => {
    const y = el => {const box=el.getBBox();return box.y + box.height/2};
    const circle = id => document.querySelector('.gw-node[data-gwid="'+id+'"] circle');
    const branches = id => [...document.querySelectorAll('.route-line[data-gid="'+id+'"][data-sid]')];
    const pub = branches(igw);
    return { publicSubnets:pub.map(e=>e.dataset.sid), igw:y(circle(igw)), publicPort:pub[0].getPointAtLength(0).y,
      publicLineHeight:pub[0].getBBox().height, publicBranchMarks:document.querySelectorAll('.route-junction[data-gid="'+igw+'"]').length,
      nat:y(circle(nat)), natPorts:branches(nat).map(y), igwVertical:document.querySelector('.route-trunk[data-gid="'+igw+'"][data-vert]')?.getBBox().height || 0 };
  }, {igw,nat});
  expect(evidence.publicSubnets).toEqual(['subnet-public']);
  expect(evidence.natPorts).toHaveLength(3);
  expect(evidence.igw).toEqual(evidence.publicPort);
  expect(evidence.igwVertical).toEqual(0);
  expect(evidence.publicLineHeight).toEqual(0);
  expect(evidence.publicBranchMarks).toEqual(0);
  expect(evidence.natPorts).toContain(evidence.nat);
  expect(Math.abs(evidence.nat-evidence.igw)).toBeGreaterThanOrEqual(80);
});

