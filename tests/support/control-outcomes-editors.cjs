// Each contract identifies the passing scenario, expected behavior, control keys
// and source of the Playwright assertion that checks the user-visible result.
const cases=[];
function record(spec,test,description,keys,assertion){
  cases.push([spec+'.spec.js / '+test,description,keys,assertion]);
}
const design=(test,desc,ids,proof)=>record('map-design-controls',test,desc,ids,proof);
const vpc='designs a VPC with validation, preserves the region and undoes the new map node';
design(vpc,'Closing the design banner hides it.',['#designBannerClose'],"locator('#designBanner')).toBeHidden()");
design(vpc,'Leaving Design mode restores the Design control.',['#designToggle'],"locator('#designToggle')).toHaveText('Design')");
design(vpc,'Create VPC renders the named VPC.',['detailPanel/design:add_vpc','#df_vpcname','#df_ok'],"filter({hasText:'Example planned VPC'})).toBeVisible()");
design(vpc,'The exported change uses the selected region.',['#df_vpcregion'],"expect(planned.region).toBe('us-west-2')");
design(vpc,'Invalid CIDRs disable Apply; the created VPC uses the corrected range.',['#df_vpccidr'],["locator('#df_ok')).toBeDisabled()","expect(newVpc.CidrBlock).toBe('10.48.0.0/16')"]);
design(vpc,'Undo last change removes just the planned VPC and keeps the original VPC visible.',['map/design-log:undo-last'],
  ["filter({hasText:'Example planned VPC'})).toHaveCount(0)","[data-vpc-id=\"'+vpc+'\"]')).toBeVisible()"]);
const subnet='subnet forms validate ranges, split the chosen block and discard pending changes';
design(subnet,'New subnet uses the chosen VPC, CIDR, availability zone, visibility and name.',
  ['detailPanel/design:add_subnet','#df_name','#df_type','#df_az','#df_cidr'],"MapPublicIpOnLaunch:true,Tags:[{Key:'Name',Value:'Planned web'}]");
design(subnet,'Split creates the named halves with the correct adjacent CIDRs.',
  ['detailPanel/design:split_subnet','#df_name_a','#df_name_b'],"['Second synthetic half','10.12.1.128/25']");
design(subnet,'Clear All restores both original subnet IDs and hides the emptied change list.',['map/design-log:clear-all'],
  ["expect(restored).toEqual([subnet,'subnet-workflow-target'].sort())","locator('#changeLog')).toBeHidden()"]);
for(const [kind,destination,proof] of [
  ['NAT','#df_gwsub','expect(created.SubnetId).toBe(subnet)'],
  ['VPCE','#df_gwsvc',"expect(created.ServiceName).toBe('com.amazonaws.us-east-1.s3')"],
  ['IGW',null,'expect(created.Attachments[0].VpcId).toBe(vpc)']
]){
  design('the '+kind+' design option renders and records its resource-specific configuration',
    kind+' is stored as the requested gateway type with its supplied name and attachment or service.',
    ['detailPanel/design:add_gateway','#df_gwtype','#df_gwname',...(destination?[destination]:[])],
    ["expect(created.Tags).toContainEqual({Key:'Name',Value:'Planned '+type})",proof]);
}
const group='security group and route design forms retain rule details and validate CIDRs';
design(group,'The named security group retains its supplied description.',['detailPanel/design:add_security_group','#df_sgname','#df_sgdesc'],
  "expect(group.Description).toBe('Synthetic inbound rules')");
design(group,'The second rule leaves the first intact and saves both protocols, ports, and CIDRs.',
  ['#df_sg_add_rule',...[0,1].flatMap(i=>['proto','port','cidr'].map(k=>'#df_sgr_'+k+'_'+i))],"['udp',53,53,'198.51.100.0/24']");
design(group,'The subnet route points the requested destination to the chosen gateway.',
  ['detailPanel/button.design-add-route-btn','#df_dest','#df_target'],"DestinationCidrBlock==='198.51.100.0/24')?.GatewayId).toBe('igw-map-fixture')");
for(const kind of ['EC2','RDS','ElastiCache','Lambda','ECS','Redshift']){
  const title=kind+' design preview includes the named resource and undo removes it';
  design(title,'Apply records the named '+kind+' in its own AWS input.',['detailPanel/design:add_resource','#df_restype','#df_resname'],
    "expect.poll(()=>page.locator('#'+field).inputValue()).toContain(name)");
  design(title,'Undo removes that named '+kind+' from the inventory.',['map/button.cl-undo'],
    "expect.poll(()=>page.locator('#'+field).inputValue()).not.toContain(name)");
}
design('Remove only removes the selected subnet and Undo restores its own map node',
  'The chosen subnet disappears while its sibling remains.',['detailPanel/design:remove_resource'],
  ['[data-subnet-id="'+ "'+subnet+'" +'"]\')).toHaveCount(0)',"subnet-workflow-target"]);
const inline=(test,desc,ids,proof)=>record('map-inline-editors',test,desc,ids,proof);
const first='create the first VPC from the empty design state and cancel a second draft';
inline(first,'The first design creates a VPC from the empty map.',['#emptyDesignBtn'],"toContainText('First synthetic map')");
inline(first,'Cancelling the second draft keeps precisely one VPC.',['detailPanel/button.btn-cancel'],"locator('#mapSvg .vpc-group')).toHaveCount(1)");
const network=(test,desc,ids,proof)=>record('map-network-tools',test,desc,ids,proof);
const fw=(scope,action)=>scope+'/button[data-fw-action='+action+']';
const fields=(scope,keys)=>keys.map(k=>scope+'/fw-field:'+k);
for(const kind of ['nacl','sg']){
  const test='inline '+kind+' creates, edits and deletes one rule in the selected group';
  const config=['protocol','portFrom','portTo',...(kind==='sg'?['source']:['ruleNum','action','cidr'])];
  inline(test,'New inbound '+kind+' rule reopens with every saved field.',
    [fw('detailPanel','add-'+kind),fw('detailPanel','edit-'+kind),fw('detailPanel','save-'+kind),...fields('detailPanel',config)],
    "expect(form.locator('[data-field='+field+']')).toHaveValue(value)");
  inline(test,'Deleting the edited rule removes the replacement CIDR.',[fw('detailPanel','delete-'+kind)],'expect(changed).toHaveCount(0)');
  const full=kind+' full editor keeps inbound/outbound rules separate through add, edit and delete';
  network(full,'Egress displays the added outbound rule.',['map/fw-tab:egress'],'expect(rows).toHaveCount(1)');
  network(full,'Ingress excludes the outbound-only rule.',['map/fw-tab:ingress'],"locator('[data-dir=ingress]').click();await expect(rows).toHaveCount(0)");
  network(full,'The saved outbound '+kind+' rule reopens with its actual protocol, ports, and address.',
    [fw('map','add-'+kind),fw('map','edit-'+kind),fw('map','save-'+kind),...fields('map',config)],
    "expect(panel.locator('[data-field='+key+']')).toHaveValue(value)");
  network(full,'Deleting the edited outbound rule removes it from the selected direction.',
    [fw('map','delete-'+kind)],'expect(changed).toHaveCount(0)');
}
const retrace='inline route deletion and active-trace full-editor retrace use the active route context';
inline(retrace,'Deletes the selected default route.',[fw('detailPanel','delete-rt')],'expect(route).toHaveCount(0)');
inline(retrace,'Retrace replaces the subnet drawer with the active trace and its target.', ['#fwFpRetrace'],
  ["locator('#dpTitle')).toHaveText('Traffic Flow Trace')","locator('#flowLabel')).toContainText('Example subnet 1')"]);
const route='route editor validates a draft, saves an allowed route, displays CLI and deletes it';
network(route,'The editor rejects a malformed network and saves the corrected destination with its gateway.',
  [fw('map','add-rt'),fw('map','save-rt'),...fields('map',['dest','target'])],
  ["expect(dest).toHaveClass(/invalid/)","expect(row).toContainText('igw-map-fixture')"]);
network(route,'Cancel discards the edited destination and retains the original route.',
  [fw('map','edit-rt'),fw('map','cancel-edit')],["expect(row).toBeVisible()","hasText:'198.51.100.0/24'})).toHaveCount(0)"]);
network(route,'Deleting the saved route removes its row.',[fw('map','delete-rt')],'expect(row).toHaveCount(0)');
network(route,'Copy writes the selected route command to the clipboard.',['#fwFpCopy'],"expect(copied).toContain('192.0.2.0/24')");
network(route,'Close hides the full editor.',['#fwFpClose'],'expect(panel).toBeHidden()');
const secondary=(test,desc,ids,proof)=>record('map-secondary-actions',test,desc,ids,proof);
const inlineRoute='inline route edit Undo, reset and CLI use the same resource as the full editor';
secondary(inlineRoute,'The selected route table gains the requested destination and gateway.',
  [fw('detailPanel','add-rt'),fw('detailPanel','save-rt'),...fields('detailPanel',['dest','target'])],
  "expect(row).toContainText('igw-map-fixture')");
secondary(inlineRoute,'The copied CLI includes the new destination.',
  [fw('detailPanel','export-cli')],"navigator.clipboard.readText())).toContain('192.0.2.0/24')");
secondary(inlineRoute,'Undo and Reset each remove the newly saved route.',
  [fw('detailPanel','undo'),fw('detailPanel','reset')],'expect(row).toHaveCount(0)');
const narrowRoute='route direction and subnet identity stay intact in a narrow drawer';
record('subnet-panel-ui',narrowRoute,'Edit opens the selected route with its original CIDR.',
  [fw('detailPanel','edit-rt')],"toHaveValue('10.42.0.0/16')");
record('subnet-panel-ui',narrowRoute,'Cancel closes the inline draft.',
  [fw('detailPanel','cancel-edit')],"[data-fw-form=\"route\"]')).toHaveCount(0)");
const trace='trace steps and protocol controls retrace the selected synthetic connection';
network(trace,'Trace mode prompts for the first endpoint.',['#flowBtn'],"toContainText('Click a source resource')");
network(trace,'Forward advances to the next hop.',['#flowStepFwd'],'expect(steps.nth(1)).toHaveClass(/active/)');
network(trace,'Back returns to the preceding hop.',['#flowStepBack'],"locator('#flowStepBack').click();await expect(steps.nth(0)).toHaveClass(/active/)");
network(trace,'Retracing uses the newly selected transport and port.',['#flowProtoSel','#flowPortInput','#flowRetraceBtn'],
  "locator('#dpSub')).toContainText('UDP/53')");
network(trace,'Exit clears the trace banner and retains the subnet map.',['#flowExitBtn'],
  ["locator('#flowBanner')).toBeHidden()","locator('.subnet-node')).toHaveCount(net.length)"]);
const analysis='analysis mode switches map overlays and its dashboard filters, sorts and paginates';
network(analysis,'Flows opens the analysis banner.',['#flowAnalysisBtn'],"locator('#flowAnalysisBanner')).toBeVisible()");
network(analysis,'Each analysis mode shows its matching map detail view.',
  ['tiers','ingress','egress','bastion'].map(mode=>'map/analysis-mode:'+mode),"locator('#dpTitle')).toHaveText(title)");
network(analysis,'Open dashboard displays the analysis table.', ['#faDashBtn'],"locator('#faDashOverlay')).toBeVisible()");
network(analysis,'Close returns to the map.', ['#faDashClose'],"locator('#faDashOverlay')).toHaveCount(0)");
network(analysis,'Page size restricts the displayed result count.', ['#faDashPerPage'],'expect(rows).toHaveCount(25)');
network(analysis,'Next displays different records and advances the page.', ['#faDashNext'],"expect(rows.first()).not.toHaveText(firstPage");
network(analysis,'Previous restores the original page records.', ['#faDashPrev'],"expect(rows.first()).toHaveText(firstPage");
network(analysis,'Unmatched search has no result rows.', ['#faDashSearch'],"toContainText('No rows match')");
network(analysis,'Trace opens the selected path and port from either analysis surface.',
  ['map/button.fa-trace-btn','detailPanel/button.fa-trace-btn'],["locator('#flowLabel')).toContainText(name.trim())","expect(page.locator('#flowLabel')).toContainText('TCP/'+port)"]);
network(analysis,'Exiting analysis removes its map banner.',['#faExitBtn'],"locator('#flowAnalysisBanner')).toBeHidden()");
const waypoint='map context menu, detail Trace and waypoint controls preserve source and target';
secondary(waypoint,'Trace from the drawer starts with the chosen subnet as source.',['#dpTraceFrom'],"locator('#flowSrcName')).toHaveText('Example subnet 0')");
secondary(waypoint,'Quick port selection updates the trace.', ['detailPanel/button.flow-port-btn'],"toContainText('TCP/80')");
secondary(waypoint,'Adding the first waypoint makes two trace legs.',['#flowAddWpBtn2'],'expect(legs).toHaveCount(2)');
secondary(waypoint,'Adding another waypoint makes three trace legs.',['#mhAddWpBtn'],'expect(legs).toHaveCount(3)');
secondary(waypoint,'Changing leg transport and port updates that leg on retrace.',
  ['detailPanel/select.leg-proto-sel','detailPanel/input.leg-port-inp','detailPanel/button.leg-retrace-btn'],'expect(leg).toContainText(/udp.?53/i)');
secondary(waypoint,'Clear removes intermediate legs and restores the regular trace.',['#mhClearBtn'],["toHaveText('Traffic Flow Trace')",'expect(legs).toHaveCount(0)']);
const detail=(test,desc,ids,proof)=>record('detail-action-paths',test,desc,ids,proof);
const jump='subnet clipboard, breadcrumb, relation hops and peer links act on the selected resource';
record('ec2-record-ui','EC2 properties are grouped, readable and actionable in drawer and full-screen views',
  'Copy puts the displayed instance ID on the clipboard.',['detailPanel/button.copyable'],"navigator.clipboard.readText())).toBe(instanceId)");
detail(jump,'The VPC breadcrumb centers its own VPC on the map.',['detailPanel/button.dp-crumb'],"evaluate(mapCenterError)).toBeLessThan(2)");
detail(jump,'A sibling row changes the drawer to that subnet.',['detailPanel/button.dp-related-item'],"locator('#dpTitle')).toContainText(two)");
detail(jump,'A link in the route table opens its named NAT gateway.',['detailPanel/button.dp-link'],"locator('#dpSub')).toContainText(nat)");
const mixed='a path with both a database and an instance opens the chosen resource section';
detail(mixed,'Text plus enlarges the rendered label.',['#dpSizeUp'],'expect(await fontSize()).toBeGreaterThan(original)');
detail(mixed,'Text minus returns the label to its original size.',['#dpSizeDown'],'expect(await fontSize()).toBeCloseTo(original,1)');
detail(mixed,'The selected resource link opens the RDS or EC2 section.',
  ['detailPanel/button.flow-resource-link'],"filter({hasText:section})).toHaveAttribute('aria-expanded','true')");
const related='related resources separates inbound and outbound paths, preserves step order and opens the right details';
detail(related,'Opening path summaries reveals numbered hops.', ['detailPanel/disclosure:path'],'expect(steps.first()).toBeVisible()');
detail(related,'The gateway hop opens the exact selected gateway.',['detailPanel/button.subnet-flow-step'],"locator('#dpSub')).toContainText(igw)");
detail(related,'Back restores the source subnet.',['#dpBack'],"locator('#dpTitle')).toContainText(one)");
detail('the full route editor opens its linked gateway record','Open displays the full route editor.',
  [fw('detailPanel','full-editor')],'expect(editor).toBeVisible()');
detail('the full route editor opens its linked gateway record','The full editor gateway link opens the exact gateway drawer.',
  ['map/button.dp-link'],"locator('#detailPanel.open #dpSub')).toContainText(igw)");
detail('toolbar Firewall and the IAM drawer shortcut open their intended dashboards','The IAM drawer shortcut opens IAM Review.',
  ['detailPanel/button[data-action=open-gov-dash]'],"toHaveAttribute('data-view','iam')");
const bulk='plain section headings support keyboard and bulk disclosure';
record('subnet-sections-ui',bulk,'The Route Table section and its content collapse and expand by keyboard.',
  ['detailPanel/button.dp-sec-hdr'],"toHaveAttribute('aria-expanded','false')");
record('subnet-sections-ui',bulk,'Bulk collapse closes Route Table.',['#dpCollapseAll'],"expect(heading).toHaveAttribute('aria-expanded','false')");
record('subnet-sections-ui',bulk,'Bulk expand opens Route Table.',['#dpExpandAll'],"expect(heading).toHaveAttribute('aria-expanded','true')");
record('subnet-panel-ui','subnet capacity, findings and breadcrumbs have readable defaults and resize with Text +',
  'Reset restores the exact original breadcrumb font size.',['#dpSizeReset'],'expect(await fontSize(crumb)).toBe(original)');
const catalog=(test,desc,ids,proof)=>record('catalog-detail-views',test,desc,ids,proof);
const list='inventory list controls disclose, filter and navigate by keyboard';
catalog(list,'Filtering a resource list removes nonmatches and restores the requested row.',['#rlFilter'],"getByText('No matching resources')).toBeVisible()");
catalog(list,'Row disclosure closes its fields.',['detailPanel/button.rl-disclose'],"expect(disclosure).toHaveAttribute('aria-expanded','false')");
catalog(list,'Expand all opens the collapsed inventory row.',['#rlToggleAll'],"expect(disclosure).toHaveAttribute('aria-expanded','true')");
catalog(list,'Go to zooms to the selected subnet shape.',['detailPanel/button.dp-nav-btn'],"evaluate(mapCenterError)).toBeLessThan(2)");
catalog(list,'Open selects the named subnet in the drawer.',['detailPanel/button.rl-open'],"toContainText('Example catalog subnet')");
catalog('Example catalog network retains readable fields and usable sections in both presentations','The VPC resource row opens its child subnet.',
  ['detailPanel/button.vpc-resource'],"toContainText('Example catalog subnet')");
catalog('example-catalog-function retains readable fields and usable sections in both presentations','The function subnet link opens its network.',
  ['detailPanel/button.record-link'],"toContainText('Example catalog subnet')");
record('detail-panel','closing detail panel removes open class','Close dismisses detail panel.',['#dpClose'],"not.toHaveClass(/open/)");
record('network-identity-details','Internet gateway detail preserves long values, route destinations and navigation',
  'Full screen expands the active gateway record.',['#dpFullscreen'],'expect(panel).toHaveClass(/fullscreen/)');
for(const kind of ['role','user']){
  record('network-identity-details','IAM '+kind+' retains readable fact labels and full values in both modes',
    'Opening the selected principal shows its actual name.',['detailPanel/iam-principal:'+kind],"locator('#dpTitle')).toContainText(name)");
}
for(const [kind,title,assertion] of [
  ['VPC','EC2 VPC link opens the owning network',"toHaveAttribute('data-copy',vpcId)"],
  ['SG','EC2 full-screen phone layout preserves complete resource IDs and security group navigation',"toHaveText('example-reporting-network-access')"],
  ['Subnet','EC2 properties are grouped, readable and actionable in drawer and full-screen views',"toContainText('Example subnet')"]
])record('ec2-record-ui',title,'The EC2 link opens the selected '+kind+' record.',['detailPanel/ec2-link:'+kind],assertion);
record('ec2-record-ui','EC2 properties are grouped, readable and actionable in drawer and full-screen views',
  'The native Network disclosure hides the private IP field.',['detailPanel/disclosure:ec2'],"expect(field('Private IP')).toBeHidden()");
network(trace,'Selecting a hop highlights that row.',['detailPanel/flow:hop'],'expect(steps.last()).toHaveClass(/active/)');
secondary(waypoint,'Reselecting the source clears it and prompts for a new source.',['#flowSrcName'],"toContainText('Click a source resource')");
secondary(waypoint,'Opening the first leg shows its editor and hides the other leg’s editor.',
  ['detailPanel/flow:leg-disclosure'],["expect(legs.last().locator('.leg-port-inp')).toBeHidden()","expect(leg.locator('.leg-port-inp')).toBeVisible()"]);
secondary(waypoint,'Removing the chosen waypoint drops its chip and recomputes two legs.',
  ['detailPanel/flow:remove-waypoint'],["locator('.flow-wp-chip').filter({hasText:fourth})).toHaveCount(0)",'expect(legs).toHaveCount(2)']);
const filterSort='analysis section filters and column sorting match the displayed rows';
network(filterSort,'The selected section matches the reported total and every returned row belongs to that section.',
  ['ingress','egress','tiers','bastion'].map(k=>'map/analysis-section:'+k),
  ["locator('#faDashRowCount').textContent()).split(' of ')[0]).toBe(String(total))",'expect(labels.filter(label=>!sections[kind].includes(label))).toEqual([])']);
network(filterSort,'All restores the complete unfiltered row total.',['map/analysis-section:all'],"expect(allCounts[0]).toBe(allCounts[1])");
network(filterSort,'Rows are correctly ordered in the selected direction and column within their sections.',
  ['section','name','type','detail'].map(k=>'map/analysis-sort:'+k),"expect(outOfOrder,column+' row ordering').toEqual([])");
module.exports=cases;
