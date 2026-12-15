const assert=require('node:assert/strict');
const JSZip=require('../../libs/jszip.min.js');

function shapeInfo(shape){
  const fields=Object.fromEntries((shape.customData||[]).map(p=>[p.key,p.value]));
  const id=fields['VPC ID']||fields['Subnet ID']||fields['Gateway ID']||(shape.id==='internet'?'internet':'');
  return {fields,id,bounds:shape.boundingBox};
}

function ordered(rows){return rows.map(r=>JSON.stringify(r)).sort();}
function checkPairs(actual,expected,label){assert.deepEqual(ordered(actual),ordered(expected),label);}

function getLucidEdges(page){
  const shapes=new Map(page.shapes.map(s=>[s.id,shapeInfo(s)]));
  assert.equal(shapes.size,page.shapes.length,'unique shape IDs');
  const edges=[];
  for(const line of page.lines){
    if(line.id.startsWith('legend_'))continue;
    const end=e=>{
      assert.equal(e.type,'shapeEndpoint',line.id);
      const shape=shapes.get(e.shapeId);
      assert.ok(shape?.id,'unresolved connector end '+e.shapeId);
      assert.ok(e.position.x>=0&&e.position.x<=1&&e.position.y>=0&&e.position.y<=1);
      return shape.id;
    };
    const meta=Object.fromEntries((line.customData||[]).map(p=>[p.key,p.value]));
    edges.push([meta['Peering ID']||meta.Relationship,end(line.endpoint1),end(line.endpoint2)]);
  }
  return {edges,shapes:[...shapes.values()]};
}

function checkLucid(doc,fixture,mode){
  const {expected:e}=fixture;
  const {edges,shapes}=getLucidEdges(doc.pages[0]);
  const vpcs=shapes.filter(s=>s.fields['VPC ID']),subnets=shapes.filter(s=>s.fields['Subnet ID']);
  checkPairs(vpcs.map(s=>s.id),e.vpcs,'VPCs');
  checkPairs(subnets.map(s=>s.id),mode==='executive'?[]:e.subnets,'subnets');
  const want=[...e.peerings,...e.attachments.map(([a,b])=>['Transit gateway association',a,b])];
  if(mode==='grid')want.push(...e.routes.map(([a,b])=>['Subnet route',a,b]));
  if(mode==='landingzone')want.push(...e.gateways.map(([a,b])=>['Gateway ownership',a,b]),...e.internet.map(a=>['Internet gateway',a,'internet']));
  checkPairs(edges,want,'all connectors');
  for(const sub of subnets){
    const parent=fixture.project.textareas.in_subnets.Subnets.find(s=>s.SubnetId===sub.id).VpcId;
    const v=vpcs.find(v=>v.id===parent).bounds,s=sub.bounds;
    assert.ok(s.x>=v.x&&s.x+s.w<=v.x+v.w+1&&s.y>=v.y&&s.y+s.h<=v.y+v.h+1,sub.id+' is within '+parent);
    const visibility=fixture.project.textareas.in_ec2?(sub.id==='subnet-public'?'Public':'Private')
      :fixture.name==='IPv6, VPN and peering routes'&&sub.id==='subnet-private'?'Private':'Unknown';
    assert.equal(sub.fields.Type,visibility,sub.id);
  }
  if(mode!=='landingzone')for(const v of vpcs){
    const instances=fixture.project.textareas.in_ec2?(v.id==='vpc-spoke'?'1':'0'):'Unknown';
    assert.equal(v.fields[mode==='grid'?'EC2 Instances':'EC2'],instances,v.id+' EC2 count');
  }
}

async function checkVisio(page,zip,fixture){
  const source=await zip.file('visio/pages/page1.xml').async('string');
  const result=await page.evaluate(xml=>{
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    if(doc.querySelector('parsererror'))throw Error('Invalid Visio page XML');
    const shapes=[...doc.querySelectorAll('Shapes > Shape')];
    const props=s=>Object.fromEntries([...s.querySelectorAll('Section[N="Property"] Row')].map(r=>[r.querySelector('Cell[N="Label"]').getAttribute('V'),r.querySelector('Cell[N="Value"]').getAttribute('V')]));
    const shapeMap=new Map(shapes.map(s=>[s.getAttribute('ID'),s]));
    const cell=(s,key)=>Number(s.querySelector(':scope > Cell[N="'+key+'"]')?.getAttribute('V'));
    const edges=shapes.filter(s=>s.getAttribute('NameU').startsWith('Conn.')).map(s=>{
      const end=which=>{
        const connections=doc.querySelectorAll('Connect[FromSheet="'+s.getAttribute('ID')+'"][FromCell="'+which+'X"]');
        if(connections.length!==1)throw Error('Missing or duplicate Visio glue');
        const shape=shapeMap.get(connections[0].getAttribute('ToSheet')),fields=props(shape);
        const dx=Math.abs(cell(s,which+'X')-cell(shape,'PinX')),dy=Math.abs(cell(s,which+'Y')-cell(shape,'PinY'));
        if(dx>cell(shape,'Width')/2+1e-5||Math.abs(dy-cell(shape,'Height')/2)>1e-5)throw Error('Connector does not touch the linked shape');
        return fields['VPC ID']||fields['Gateway ID'];
      };
      return [props(s).Relationship,end('Begin'),end('End')];
    });
    return {shapes:shapes.map(s=>({...props(s),text:s.querySelector(':scope > Text')?.textContent})),edges};
  },source);
  const e=fixture.expected,subnets=result.shapes.filter(s=>s['Subnet ID']),vpcs=result.shapes.filter(s=>s['VPC ID']);
  checkPairs(vpcs.map(s=>s['VPC ID']),e.vpcs,'VPCs');
  checkPairs(subnets.map(s=>s['Subnet ID']),e.subnets,'subnets');
  checkPairs(result.edges,[...e.peerings,...e.attachments.map(([a,b])=>['Transit gateway association',a,b])],'glued Visio connectors');
  checkPairs(subnets.flatMap(s=>(s['Route targets']||'').split('; ').filter(Boolean).map(t=>[s['Subnet ID'],t])),e.routes,'subnet routes');
  for(const v of vpcs)assert.ok(v.text.includes('EC2: '+(fixture.project.textareas.in_ec2?(v['VPC ID']==='vpc-spoke'?'1':'0'):'Unknown')),v.text);
}

async function verifyEditable(page,save,fixture,mode){
  const lucid=await JSZip.loadAsync(await save('#expLucidDl','lucid'));
  checkLucid(JSON.parse(await lucid.file('document.json').async('string')),fixture,mode);
  await checkVisio(page,await JSZip.loadAsync(await save('#expVsdx','vsdx')),fixture);
}
module.exports={verifyEditable};

