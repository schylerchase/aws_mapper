const {expect}=require('@playwright/test');
const sorted=rows=>rows.map(row=>JSON.stringify(row)).sort();

function readEdges(svg){
  const all=selector=>[...svg.querySelectorAll(selector)];
  const start=el=>el.getPointAtLength(0),end=el=>el.getPointAtLength(el.getTotalLength());
  const attrs=(el,...keys)=>keys.map(key=>el.getAttribute(key)||'');
  const boxes=all('.vpc-group[data-vpc-id],.exec-card[data-vpc-id]').map(e=>[e.dataset.vpcId,e.querySelector('rect')?.getBBox()]).filter(([,r])=>r);
  const atBorder=(p,r)=>p.x>=r.x-1 && p.x<=r.x+r.width+1 && p.y>=r.y-1 && p.y<=r.y+r.height+1 &&
    Math.min(Math.abs(p.x-r.x),Math.abs(p.x-r.x-r.width),Math.abs(p.y-r.y),Math.abs(p.y-r.y-r.height))<1;
  const borderVpc=p=>boxes.find(([,r])=>atBorder(p,r))?.[0] || '';
  const rim=(p,id)=>all('[data-gwid]').filter(e=>e.dataset.gwid===id).some(e=>{
    const c=e.querySelector('circle');return c&&Math.abs(Math.hypot(p.x-c.cx.baseVal.value,p.y-c.cy.baseVal.value)-c.r.baseVal.value)<1;
  });
  const peers=all('.peering-line,.summary-peer').map(el=>[el.dataset.pcxId,...[borderVpc(start(el)),borderVpc(end(el))].sort()]);
  const transit=all('.summary-transit,.gateway-attachment').map(el=>[borderVpc(start(el)),rim(end(el),el.dataset.gid)?el.dataset.gid:'off-target']);
  const owners=all('path[data-gid][data-vid]').filter(el=>el.closest('.map-root')?.querySelector('.lz-gw-node[data-gwid="'+el.dataset.gid+'"]') && !el.hasAttribute('data-net-vert'))
    .map(el=>[borderVpc(start(el))||borderVpc(end(el)),
      (rim(start(el),el.dataset.gid)||rim(end(el),el.dataset.gid))?el.dataset.gid:'off-target']);
  const routes=all('path.route-line[data-sid]').map(el=>{
    const rect=all('.subnet-node').find(e=>e.dataset.subnetId===el.dataset.sid)?.querySelector('rect')?.getBBox();
    return [rect&&atBorder(start(el),rect)?el.dataset.sid:'off-subnet',el.dataset.gid];
  });
  const internet=all('[data-net-vert][data-gid]').map(el=>el.dataset.gid);
  return {vpcs:boxes.map(([id])=>id),subnets:all('.subnet-node').map(el=>el.dataset.subnetId),
    routes,peers,transit,owners,internet,expanded:all('.subnet-node .res-node').map(el=>el.dataset.id).filter(Boolean)};
}

async function checkSelectedRoutes(page,fixture){
  for(const sid of fixture.expected.subnets){
    const subnet=page.locator('.subnet-node[data-subnet-id="'+sid+'"]');
    await subnet.dispatchEvent('mouseenter');
    const measured=await page.locator('#mapSvg').evaluate(svg=>{
      const paths=[...svg.querySelectorAll('.highlight-overlay path')];
      return [...svg.querySelectorAll('.gw-node.gw-hl')].map(el=>{
        const circle=el.querySelector('circle'),x=circle.cx.baseVal.value,y=circle.cy.baseVal.value,r=circle.r.baseVal.value;
        const hits=paths.some(path=>{
          const point=path.getPointAtLength(path.getTotalLength());
          return Math.abs(Math.hypot(point.x-x,point.y-y)-r)<1;
        });
        return hits?el.dataset.gwid:'off-target '+el.dataset.gwid;
      }).sort();
    });
    const expected=fixture.expected.routes.filter(row=>row[0]===sid).map(row=>row[1]).sort();
    expect(measured,sid+' selected route ends').toEqual(expected);
    await subnet.dispatchEvent('mouseleave');
  }
}

async function verifyMapConnections(page,fixture,layout,expanded=false){
  const map=page.locator('#mapSvg');
  await page.locator('#zoomLayoutSel [data-layout="'+layout+'"]').click();
  if(layout!=='executive')await page.locator(expanded?'#btnExpand':'#btnCollapse').click();
  await expect(map.locator(layout==='executive'?'.exec-card':'.vpc-group')).toHaveCount(fixture.expected.vpcs.length);
  await expect(map).not.toHaveClass(/map-rendering/);
  const actual=await map.evaluate(readEdges), e=fixture.expected;
  expect(actual.vpcs.sort()).toEqual([...e.vpcs].sort());
  expect(sorted(actual.peers)).toEqual(sorted(e.peerings.map(([id,a,b])=>[id,...[a,b].sort()])));
  if(layout!=='executive'){
    expect(actual.subnets.sort()).toEqual([...e.subnets].sort());
    expect([...new Set(actual.internet)].sort()).toEqual([...e.internet].sort());
    if(fixture.project.textareas.in_ec2)expect(actual.expanded).toEqual(expanded?['i-truth-app']:[]);
  }
  if(layout==='grid'){
    expect(sorted(actual.routes)).toEqual(sorted(e.routes));
    expect(sorted(actual.transit)).toEqual(sorted(e.attachmentOnly||[]));
    await checkSelectedRoutes(page,fixture);
  }else{
    expect(sorted(actual.transit)).toEqual(sorted(e.attachments));
    if(layout==='landingzone')expect(sorted(actual.owners)).toEqual(sorted(e.gateways));
  }
}
module.exports={verifyMapConnections,readEdges};
