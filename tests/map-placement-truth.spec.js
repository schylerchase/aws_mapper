const {test,expect}=require('./support/browser-test');
const {placementProject,scopedProject,loadPlacementProject,subnets,ids}=require('./support/map-placement-truth.cjs');
const {examples,typedCard,expectRingOn,verifySelection,fit}=require('./support/map-placement-checks.cjs');
const {recordVerifiedPlacement}=require('./support/placement-coverage.cjs');

test.use({viewport:{width:1720,height:1000}});

for(const layout of ['grid','landingzone']){
  for(const [family,example] of Object.entries(examples)){
    test(layout+' selects the clicked '+family+' placement and returns to its hosting subnet',async({page},info)=>{
      await loadPlacementProject(page,layout);
      const repeated=['RDS','Lambda','ECS'].includes(family);
      await expect(page.locator('#mapSvg .res-node[data-id="'+example.id+'"]')).toHaveCount(repeated?2:1);
      await verifySelection(page,subnets[1],example);
      if(repeated){
        await fit(page);await verifySelection(page,subnets[0],example,{keyboard:true});
      }
      await recordVerifiedPlacement(info,layout,family);
    });
  }

  test(layout+' nested interface and volume rows select their visible parent instance',async({page})=>{
    await loadPlacementProject(page,layout);
    await page.locator('#btnExpand').click();
    for(const child of ['ENI','VOL']){
      await verifySelection(page,subnets[1],examples.EC2,{child});
      await fit(page);
    }
  });

  test(layout+' target group, WAF and CloudFront rows open the hosting load balancer',async({page})=>{
    const project=placementProject(),inputs=project.textareas,lb=inputs.in_albs.LoadBalancers[0];
    lb.Type='application';lb.LoadBalancerArn=lb.LoadBalancerArn.replace('/net/','/app/');
    inputs.in_tgs.TargetGroups[0].LoadBalancerArns=[lb.LoadBalancerArn];
    inputs.in_waf={WebACLs:[{Id:'waf-app-edge',Name:'Edge filtering',ResourceArns:[lb.LoadBalancerArn]}]};
    inputs.in_cf={DistributionList:{Items:[{Id:'EDGE-PRINTS',DomainName:'edge.example.invalid',Origins:{Items:[{DomainName:lb.DNSName}]}}]}};
    await loadPlacementProject(page,layout,project);
    await page.locator('#btnExpand').click();
    const lower=page.locator('.subnet-node[data-subnet-id="'+subnets[1]+'"] .res-node[data-load-balancer="'+lb.LoadBalancerArn+'"]');
    for(const child of ['TG','WAF','CF']){
      await lower.getByText(child,{exact:true}).click();
      const drawer=page.locator('#detailPanel.open');
      await expect(drawer.locator('#dpTitle')).toContainText(ids.lb);
      await expect(drawer.locator('[data-copy="'+lb.LoadBalancerArn+'"]')).toBeVisible();
      await drawer.locator('#dpBack').click();
      await expect(drawer.locator('#dpSub .copyable')).toHaveAttribute('data-copy',subnets[1]);
      await drawer.locator('#dpClose').click();
    }
  });

  test(layout+' closes and reopens Spotlight on the same physical database card',async({page})=>{
    await loadPlacementProject(page,layout);
    const lower=typedCard(page,subnets[1],ids.db,'RDS');
    await lower.click();
    await expectRingOn(page,lower);
    await page.locator('#spotlightCard [data-spotlight-close]').click();
    await expect(lower).toBeFocused();
    await expect(page.locator('.spotlight-ring')).toHaveCount(0);
    await lower.press('Space');
    await expectRingOn(page,lower);
  });

  test(layout+' same short ID in two accounts opens the correct database in each',async({page})=>{
    await loadPlacementProject(page,layout,scopedProject());
    await expect(page.locator('.res-node[data-id="'+ids.db+'"]')).toHaveCount(3);
    const publicFinding='RDS instance is publicly accessible';
    await verifySelection(page,'subnet-west-prints',{...examples.RDS,fact:'db.r6g.large',detail:'orders.west.example.invalid',finding:publicFinding});
    await fit(page);await verifySelection(page,subnets[1],{...examples.RDS,excludedFinding:publicFinding});
  });

  test(layout+' retains ECS placements and scope when merging two accounts',async({page})=>{
    await loadPlacementProject(page,layout,scopedProject());
    await expect(page.locator('.res-node[data-id="'+ids.ecs+'"]')).toHaveCount(3);
    await verifySelection(page,'subnet-west-prints',{...examples.ECS,fact:'EC2',detail:'arn:aws:ecs:us-west-2:222222222222:service/archive/service-orders'});
    await fit(page);await verifySelection(page,subnets[1],{...examples.ECS,detail:'arn:aws:ecs:us-east-1:111111111111:service/example/service-orders'});
  });

  test(layout+' distinguishes a function and database with the same name in one subnet',async({page})=>{
    const project=placementProject(),fn=project.textareas.in_lambda.Functions[0];
    fn.FunctionName=ids.db;fn.FunctionArn=fn.FunctionArn.replace(ids.fn,ids.db);
    await loadPlacementProject(page,layout,project);
    await verifySelection(page,subnets[1],{...examples.Lambda,id:ids.db});
    await fit(page);await verifySelection(page,subnets[1],examples.RDS);
  });
}
