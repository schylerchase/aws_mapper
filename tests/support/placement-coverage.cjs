const layouts=['grid','landingzone'];
const attachmentName='mapper-placement-outcome';
const normalize=family=>({FN:'Lambda',VOL:'EBS'})[family]||family;

function placementKey(layout,family){
  if(!layouts.includes(layout) || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(family))throw Error('Invalid map card family or layout');
  return layout+'/'+normalize(family);
}

// Tests call this only after asserting the clicked placement, drawer identity and return path.
async function recordVerifiedPlacement(testInfo,layout,family){
  if(process.env.AWS_MAPPER_UI_COVERAGE==='1'){
    await testInfo.attach(attachmentName,{body:Buffer.from(placementKey(layout,family)),contentType:'text/plain'});
  }
}

function requiredPlacements(controls){
  const required=new Set();
  for(const {id} of controls)if(id.startsWith('resource-card/')){
    const [,layout,raw]=id.split('/');
    if(layouts.includes(layout))required.add(placementKey(layout,raw));
  }
  return [...required].sort();
}
const visualAttachment='mapper-visual-outcome';
async function recordVisualComparison(info,key){
  if(process.env.AWS_MAPPER_UI_COVERAGE==='1')await info.attach(visualAttachment,{body:Buffer.from(key),contentType:'text/plain'});
}
module.exports={attachmentName,placementKey,recordVerifiedPlacement,requiredPlacements,visualAttachment,recordVisualComparison};
