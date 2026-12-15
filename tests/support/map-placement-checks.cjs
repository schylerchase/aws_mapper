const {expect}=require('@playwright/test');
const {ids}=require('./map-placement-truth.cjs');

const examples={
  RDS:{id:ids.db,type:'RDS',fact:'db.t3.medium',detail:'orders.east.example.invalid'},
  Lambda:{id:ids.fn,type:'FN',fact:'nodejs22.x',detail:'index.handler'},
  ECS:{id:ids.ecs,type:'ECS',fact:'FARGATE',detail:'FARGATE'},
  EC2:{id:ids.instance,type:'EC2',fact:'10.84.11.16',detail:'10.84.11.16'},
  ENI:{id:ids.eni,type:'ENI',fact:'10.84.11.44',detail:'10.84.11.44'},
  EBS:{id:ids.volume,type:'VOL',fact:'67 GB',detail:'67 GB'}
};

function card(page,subnet,id){
  const subnetNode=page.locator('#mapSvg .subnet-node[data-subnet-id="'+subnet+'"]');
  return subnetNode.locator('.res-node[data-id="'+id+'"]');
}

function typedCard(page,subnet,id,type){
  // The type must be painted on the card. An identity attribute alone cannot distinguish a mislabelled tile.
  return card(page,subnet,id).filter({has:page.locator('text').filter({hasText:new RegExp('^'+type+'$')})});
}

async function expectRingOn(page,clickedCard){
  const expected=await clickedCard.locator(':scope > rect').first().evaluate(rect=>{
    const {x,y,width,height}=rect.getBBox();return [x+width/2,y+height/2];
  });
  const ring=page.locator('#mapSvg .spotlight-ring');
  await expect(ring).toHaveCount(1);
  const actual=await ring.evaluate(rect=>{
    const {x,y,width,height}=rect.getBBox();return [x+width/2,y+height/2];
  });
  expect(actual,'highlight must enclose the specifically clicked placement').toEqual(expected);
  await expect.poll(()=>ring.evaluate(rect=>Number(getComputedStyle(rect).opacity))).toBeGreaterThan(0);
}

async function verifySelection(page,subnet,example,{keyboard,child}={}){
  const target=typedCard(page,subnet,example.id,example.type);
  await expect(target).toHaveCount(1);
  if(keyboard)await target.press('Enter');
  else if(child)await target.locator('text').filter({hasText:new RegExp('^'+child+'$')}).click();
  else await target.click();
  await expectRingOn(page,target);
  const spot=page.locator('#spotlightCard');
  await expect(spot.locator('.sl-id')).toHaveText(example.id);
  await expect(spot.locator('.spotlight-kv')).toContainText(example.fact);
  if(example.finding)await expect(spot.getByText(example.finding,{exact:true})).toBeVisible();
  if(example.excludedFinding)await expect(spot.getByText(example.excludedFinding,{exact:true})).toHaveCount(0);
  await spot.getByRole('button',{name:'Full Details',exact:true}).click();
  const panel=page.locator('#detailPanel.open');
  await expect(panel.locator('#dpBody')).toContainText(example.detail);
  await expect(page.locator('#spotlightCard')).toHaveCount(0);
  await panel.locator('#dpBack').click();
  await expect(panel.locator('#dpSub .copyable')).toHaveAttribute('data-copy',subnet);
  await panel.locator('#dpClose').click();
}

async function fit(page){
  await page.locator('#zoomFit').click();
}

module.exports={examples,card,typedCard,expectRingOn,verifySelection,fit};
