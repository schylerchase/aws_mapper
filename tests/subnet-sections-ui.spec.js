const { test, expect } = require('./support/browser-test');
const { BASE, clickSubnet } = require('./helpers');

const vpcId = 'vpc-fixture';
const subnetId = 'subnet-fixture';
const routeName = 'Example workload private routes with a long descriptive label';

async function openRouteTable(page) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  const textareas = {
    in_vpcs: { Vpcs: [{ VpcId: vpcId, OwnerId: '111111111111', CidrBlock: '10.5.0.0/16' }] },
    in_subnets: { Subnets: [{ SubnetId: subnetId, VpcId: vpcId, CidrBlock: '10.5.1.0/24' }] },
    in_rts: { RouteTables: [{ RouteTableId: 'rtb-example', VpcId: vpcId,
      Tags: [{Key:'Name', Value:routeName}], Associations: [{ SubnetId: subnetId }],
      Routes: [{ DestinationCidrBlock: '10.5.0.0/16', GatewayId: 'local' }] }] }
  };
  await page.locator('#loadProjectInput').setInputFiles({ name:'example.awsmap',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({ _format:'awsmap', textareas })) });
  await expect(page.locator('#mapSvg .subnet-node')).toHaveCount(1);
  await clickSubnet(page);
  return page.locator('#dpBody .dp-section').filter({has:page.getByText('Route Table',{exact:true})});
}

async function expectShortFieldGaps(section) {
  const gaps = await section.evaluate(el => {
    const labels = [...el.querySelectorAll('.dp-kv .k')].slice(0,2);
    return labels.map(label => {
      const text = document.createRange();
      text.selectNodeContents(label);
      return label.nextElementSibling.getBoundingClientRect().left - text.getBoundingClientRect().right;
    });
  });
  expect(gaps).toHaveLength(2);
  expect(Math.max(...gaps)).toBeLessThan(50);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(5);
}

test('route metadata stays beside its labels in the drawer and full screen',async({page})=>{
  await page.setViewportSize({width:2508,height:1253});
  const section = await openRouteTable(page);
  await expectShortFieldGaps(section);
  await page.locator('#dpFullscreen').click();
  for(const width of [2508,1954,430]){
    await page.setViewportSize({width,height:width===430?850:1253});
    await expectShortFieldGaps(section);
    await expect(section.getByText(routeName,{exact:true})).toBeVisible();
    expect(await section.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('plain section headings support keyboard and bulk disclosure',async({page})=>{
  const section = await openRouteTable(page);
  const heading = section.getByRole('button',{name:/Route Table/i});
  await expect(heading).toHaveAttribute('aria-expanded','true');
  const target=await heading.getAttribute('aria-controls');
  await expect(section.locator('.dp-sec-body')).toHaveAttribute('id',target);
  expect(await section.evaluate(el=>parseFloat(getComputedStyle(el).borderRadius))).toBe(0);
  await heading.press('Space');
  await expect(heading).toBeFocused();
  await expect(heading).toHaveAttribute('aria-expanded','false');
  await expect(section.getByText(routeName,{exact:true})).toBeHidden();
  await heading.press('Enter');
  await expect(section.getByText(routeName,{exact:true})).toBeVisible();
  await page.locator('#dpCollapseAll').click();
  await expect(heading).toHaveAttribute('aria-expanded','false');
  await page.locator('#dpExpandAll').click();
  await expect(heading).toHaveAttribute('aria-expanded','true');
});
