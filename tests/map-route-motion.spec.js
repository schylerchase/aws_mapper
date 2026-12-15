const { test, expect } = require('./support/browser-test');
const { BASE } = require('./helpers');

const gatewayId = 'tgw-00000000000000042';

function sampleProject() {
  const owner = '111111111111';
  const vpcs = [1, 2].map(n => ({ VpcId: 'vpc-motion-' + n, OwnerId: owner, CidrBlock: '10.' + n + '.0.0/16' }));
  const subnets = vpcs.flatMap((v, n) => Array.from({ length: n ? 4 : 1 }, (_, j) => ({
    SubnetId: 'subnet-motion-' + n + '-' + j, VpcId: v.VpcId, OwnerId: owner,
    CidrBlock: '10.' + (n + 1) + '.' + j + '.0/24', AvailabilityZone: 'us-east-1a'
  })));
  const routes = subnets.map((s, n) => ({ VpcId:s.VpcId, RouteTableId:'rtb-motion-' + n,
    Associations:[{ SubnetId:s.SubnetId }], Routes:[{ DestinationCidrBlock:'10.70.0.0/16', TransitGatewayId:gatewayId }] }));
  return { _format:'awsmap', layout:'grid', textareas:{
    in_vpcs:{Vpcs:vpcs}, in_subnets:{Subnets:subnets}, in_rts:{RouteTables:routes}
  }};
}

async function openRoutes(page, project=sampleProject()) {
  await page.addInitScript(() => localStorage.setItem('aws_mapper_onboarded', '1'));
  await page.goto(BASE);
  await page.locator('#loadProjectInput').setInputFiles({
    name:'shared-gateway.awsmap', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(project))
  });
  const paths = page.locator('#mapSvg path.route-trunk[data-gid="' + gatewayId + '"]');
  await expect.poll(() => paths.count()).toBeGreaterThanOrEqual(4);
  await expect(page.locator('#mapSvg')).not.toHaveClass(/map-moving|map-rendering/);
  return paths;
}

async function sampleMotion(paths) {
  return paths.evaluateAll(async all => {
    const read = el => {
      const style = getComputedStyle(el);
      return { dashes:style.strokeDasharray, offset:parseFloat(style.strokeDashoffset), animation:style.animationName };
    };
    const first = all.map(read);
    await new Promise(resolve => setTimeout(resolve, 180));
    return all.map((el,i) => {
      const next = read(el);
      return { path:el.getAttribute('d'), dashes:next.dashes, animation:next.animation,
        advanced:Math.abs(first[i].offset - next.offset) > 0.01 };
    });
  });
}

test('the full shared TGW route, including the long vertical drop, has visibly moving dashes', async ({page}) => {
  const paths = await openRoutes(page);
  const samples = await sampleMotion(paths);
  for (const segment of samples) {
    expect(segment.dashes, segment.path).not.toBe('none');
    expect(segment.advanced, segment.path).toBe(true);
  }
});

test('reduced motion keeps shared TGW route dashes still', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  const paths = await openRoutes(page);
  for (const segment of await sampleMotion(paths)) {
    expect(segment.animation, segment.path).toBe('none');
    expect(segment.advanced, segment.path).toBe(false);
  }
});

test('shared route motion pauses during a map drag and resumes after release', async ({page}) => {
  const paths = await openRoutes(page);
  const svg = page.locator('#mapSvg');
  const point = await svg.evaluate(el => {
    const rect = el.getBoundingClientRect();
    for (const fy of [.15, .35, .55]) {
      for (const fx of [.5, .65, .8]) {
        const x = rect.left + rect.width * fx, y = rect.top + rect.height * fy;
        if (document.elementFromPoint(x,y) === el) return {x,y};
      }
    }
    throw Error('No blank map surface found for the drag');
  });
  await page.mouse.move(point.x,point.y);
  await page.mouse.down();
  try {
    await page.mouse.move(point.x + 15, point.y + 8, {steps:4});
    await expect(svg).toHaveClass(/map-moving/);
    await expect(paths.first()).toHaveCSS('animation-play-state','paused');
    expect((await sampleMotion(paths)).every(segment => !segment.advanced)).toBe(true);
  } finally { await page.mouse.up(); }
  await expect(svg).not.toHaveClass(/map-moving/);
  expect((await sampleMotion(paths)).every(segment => segment.advanced)).toBe(true);
});

function measureSelectedLines(paths) {
  return paths.filter(path => getComputedStyle(path).fill === 'none' && path.getTotalLength()>0).map(path => {
    const length = path.getTotalLength();
    const steps = Math.max(4, Math.ceil(length));
    const start = path.getPointAtLength(0);
    let previous = start, previousSlant = false, hasDiagonal = false, verticalTravel = 0;
    for (let step = 1; step <= steps; step++) {
      const point = path.getPointAtLength(length * step / steps);
      const dy = Math.abs(point.y - previous.y);
      // A corner can cross one interval on both axes. A diagonal crosses consecutive intervals.
      const slanted = dy > 0.001 && Math.abs(point.x - previous.x) > 0.001;
      if (slanted && previousSlant) hasDiagonal = true;
      verticalTravel += dy;
      previous = point;
      previousSlant = slanted;
    }
    return {start:[start.x,start.y], end:[previous.x,previous.y], hasDiagonal, verticalTravel, shape:path.getAttribute('d')};
  });
}

async function selectedGeometry(page, subnetId, targetId=gatewayId) {
  await page.locator('.subnet-node[data-subnet-id="'+subnetId+'"]').dispatchEvent('click');
  await expect(page.locator('#detailPanel.open')).toBeVisible();
  const svg = page.locator('#mapSvg');
  const branch = svg.locator('.route-line[data-sid="'+subnetId+'"][data-gid="'+targetId+'"]');
  const circle = svg.locator('.gw-node.gw-hl[data-gwid="'+targetId+'"] circle');
  const start = await branch.evaluate(el => {
    const {x,y} = el.getPointAtLength(0);
    return [x,y];
  });
  const target = await circle.evaluate(el => ({gateway:[el.cx.baseVal.value,el.cy.baseVal.value],radius:el.r.baseVal.value}));
  const lines = await svg.locator('.highlight-overlay path[d]').evaluateAll(measureSelectedLines);
  return {start, ...target, lines};
}

function expectSingleRoute({start,gateway,radius,lines}) {
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const remaining = lines.slice();
  let cursor = start;
  while (remaining.length) {
    const next = remaining.filter(line => distance(line.start,cursor)<0.1 || distance(line.end,cursor)<0.1);
    expect(next, 'The highlight should continue once at '+cursor.join(',')).toHaveLength(1);
    const line = next[0];
    remaining.splice(remaining.indexOf(line),1);
    cursor = distance(line.start,cursor)<0.1 ? line.end : line.start;
  }
  const verticalTravel = lines.reduce((total,line)=>total+line.verticalTravel,0);
  expect(Math.abs(verticalTravel-Math.abs(cursor[1]-start[1])), 'The trunk should stop at the selected connection').toBeLessThan(0.1);
  expect(Math.abs(distance(cursor,gateway)-radius), 'The final endpoint should meet the TGW rim').toBeLessThanOrEqual(1);
}

test('each selected subnet highlights one continuous orthogonal route to its shared TGW', async ({page}) => {
  await openRoutes(page);
  for (const subnetId of ['subnet-motion-0-0','subnet-motion-1-0','subnet-motion-1-3']) {
    const geometry = await selectedGeometry(page,subnetId);
    for (const line of geometry.lines) {
      expect(line.hasDiagonal,subnetId+' '+line.shape).toBe(false);
    }
    expectSingleRoute(geometry);
  }
});


test('a selected subnet without an availability zone starts its gateway route on the displayed subnet', async ({page}) => {
  const project = sampleProject();
  const subnet = project.textareas.in_subnets.Subnets[0];
  delete subnet.AvailabilityZone;
  await openRoutes(page,project);
  const {start,lines} = await selectedGeometry(page,subnet.SubnetId);
  const touchesExit = lines.some(line => [line.start,line.end].some(([x,y]) => Math.hypot(x-start[0],y-start[1])<0.1));
  expect(touchesExit, 'The visible highlight should reach the subnet exit').toBe(true);
  const rect = page.locator('.subnet-node[data-subnet-id="'+subnet.SubnetId+'"] > rect').first();
  const bounds = await rect.evaluate(el => {
    const {x,y,width,height} = el.getBBox();
    return {left:x,right:x+width,top:y,bottom:y+height};
  });
  expect(Math.min(Math.abs(start[0]-bounds.left),Math.abs(start[0]-bounds.right))).toBeLessThan(0.1);
  expect(start[1], 'The route exit should touch the subnet after the lower VPC row moves').toBeGreaterThanOrEqual(bounds.top);
  expect(start[1]).toBeLessThanOrEqual(bounds.bottom);
});


test('subnet selections stay on their own shared gateway when two gateways need separate lanes', async ({page}) => {
  const project = sampleProject(), secondId = 'tgw-00000000000000043';
  const tables = project.textareas.in_rts.RouteTables;
  const secondRoute = {DestinationCidrBlock:'10.71.0.0/16',TransitGatewayId:secondId};
  tables[0].Routes.push(secondRoute);
  tables[2].Routes = [secondRoute];
  await openRoutes(page,project);
  for (const [subnetId,target] of [['subnet-motion-1-0',gatewayId],['subnet-motion-1-1',secondId]]) {
    const geometry = await selectedGeometry(page,subnetId,target);
    const highlighted = page.locator('#mapSvg .gw-node.gw-hl');
    await expect(highlighted).toHaveCount(1);
    await expect(highlighted).toHaveAttribute('data-gwid',target);
    expect(geometry.lines.some(line => line.hasDiagonal)).toBe(false);
    expectSingleRoute(geometry);
  }
});

