// Exact, reviewed success conditions for workspace controls. Repeated input fields
// and resource drilldowns record the individual fixture value they assert at runtime.
const rows=[];
function check(spec,title,result,keys,assertion){
  const test=title instanceof RegExp ? new RegExp('^'+spec+'\\.spec\\.js / '+title.source) : spec+'.spec.js / '+title;
  rows.push([test,result,keys.split(' '),assertion]);
}
const entry=(title,...rest)=>check('local-entry-workflows',title,...rest);
entry('desktop Design is accessible from an empty workspace','Design opens.','map/button.btn-cta',"locator('#emptyDesignBtn')).toBeVisible()");
entry('first screen offers native folder import without any AWS setup','Folder picker opens.','#kitChooseFolder',"toEqual([['folder']])");
const identity='desktop confirms account before scan, clears keys and opens the map and reports';
entry(identity,'Access key mode opens.','#landingScan',"toHaveValue('keys')");
entry(identity,'Account checked and inputs cleared.','#scanKey #scanSecret #scanToken',["locator('#scanIdentity')).toContainText","toHaveValue('')"]);
entry('saved profile and SSO recheck after a region change','Profile mode hides key inputs.','#scanMethod',"locator('#scanKey')).toBeHidden()");
const help='scan help opens the documented setup destinations';
rows.push(['local-entry-workflows.spec.js / '+help,'Both setup sections expand.',['scanModal/summary (unnamed)'],'details[open]']);
rows.push(['local-entry-workflows.spec.js / '+help,'Setup links open the expected URLs.',['scanModal/a (unnamed)'],'toHaveURL(url)']);
const kit=(title,result,ids,proof)=>rows.push(['collection-kit.spec.js / '+title,result,ids,proof]);
const welcome='packaged welcome instructions import a folder';
kit(welcome,'Instructions open.',['#kitWelcomeHelp'],"locator('#collectionGuide')).toBeVisible()");
kit(welcome,'Setup command appears.',['collectionGuide/summary (unnamed)'],"locator('#kitConfigure')).toBeVisible()");
kit(welcome,'Selected folder renders.',['#kitImport'],"locator('.vpc-group').first()).toBeVisible()");
const menu='sidebar offers instructions and the collection archive';
kit(menu,'Instructions open.',['#kitMenuHelp'],"locator('#collectionGuide')).toBeVisible()");
kit(menu,'Instructions close.',['#kitClose'],"locator('#collectionGuide')).toBeHidden()");
kit(menu,'Kit downloads.',['dataSidebar/a.kit-download'],'suggestedFilename()');
const download='download includes both collectors and a guided offline viewer';
kit(download,'Both collectors are included.',['#downloadCollectionScripts'],'zip.file(filename)');
kit(download,'Generated commands reflect selected inputs.',['#kitProfile','#kitRegion','#kitShell'],"toContainText('-Profile team-read -Region us-west-2')");
const display=(title,...rest)=>check('display-controls',title,...rest);
const exportsTest=(title,...rest)=>check('map-export-artifacts',title,...rest);
const scan='desktop scan renderer supports cancel, stop, retry and ignores late results after stopping';
const demo='every sidebar collection accepts its generated JSON and survives save and reload';
const settings='startup actions follow the header and display settings work at desktop and phone widths';
const scopes='account and region chips enumerate the scopes represented on the map';

entry('landing and sidebar JSON choosers load the selected resource files','The selected VPC is drawn with its fixture name.','#landingImport #fileInput',"toHaveText(new RegExp(name))");
entry('landing and sidebar JSON choosers load the selected resource files','The subnet from the chosen JSON file appears on the map.','#uploadBtn',"subnet-node[data-subnet-id=");
for(const id of ['landingImportReport','ctaLoadReport']){
  entry(id+' opens an actual selected offline report','Inventory opens with the resource named in the selected offline report.','#'+id+' #importReportInput',"locator('#udashBody')).toContainText(name)");
}
const folder='browser folder chooser can be cancelled, reopened and used for a real selection';
entry(folder,'The folder selection workflow opens.','#ctaImportFolder',"locator('#folderImportDialog')).toBeVisible()");
entry(folder,'The named VPC from the chosen directory appears.','#folderImportChoose #folderImportFiles',"locator('.vpc-group')).toContainText(name)");
entry(folder,'The import summary reports one VPC.','#viewImportSummary',"toContainText('1 VPC')");
entry(folder,'The data editor appears so inputs can be changed.','#summaryEditBtn',"locator('#sidebarBody')).toBeVisible()");
check('folder-synthetic','editing-state Import Folder opens a standard directory chooser','The editing-state picker loads the selected network.','#importFolderBrowser',"toContainText('Editing-state folder')");
check('folder-synthetic','an unrecognized JSON folder keeps the map and gives an actionable message','The dialog closes and the previous map stays loaded.','#folderImportCancel',["locator('#folderImportDialog')).toBeHidden()","toContainText('Original map')"]);
entry(scan,'The native scan configuration form opens.','#scanAwsBtn',"locator('#scanProfile')).toBeVisible()");
entry(scan,'Cancel closes the native scan dialog.','#scanCancel',"locator('#scanModal')).toBeHidden()");
entry(scan,'The bridge receives the chosen profile and region when the scan starts.','#scanStart #scanProfile #scanRegion',"'fictional-profile',region:'us-west-2'");
entry(scan,'Stopping a scan changes the scan result to stopped.','#scanAbort',"toHaveText('Scan stopped')");
entry(scan,'Editing the stopped scan restores the editable profile and start controls.','#scanEdit',"locator('#scanProfile')).toBeEditable()");
entry(scan,'Closing the completed scan restores the fixture map.','#scanDone',["locator('#scanModal')).toBeHidden()","locator('.vpc-group')).toContainText(name)"]);
entry(scan,'The desktop bridge receives the folder-open action.','#importFolderBtn',"toEqual(['folder'])");
const update='update banner routes progress, errors, dismissal and restart to a simulated desktop bridge';
entry(update,'Download starts through the bridge and progress reaches 35%.','map/update:download',"toContainText('35%')");
entry(update,'The user can dismiss the available update without installing it.','map/update:dismiss',"toHaveCount(0)");
entry(update,'Later removes the prompt and leaves installation pending.','map/update:later',"getByRole('button',{name:'Later'}).click();await expect(banner).toHaveCount(0)");
entry(update,'Install invokes the native update action.','map/update:restart',"toEqual([['download'],['install']])");

check('demo-fields',demo,'The schema-specific editor displays the full collection fields.','#ctaPasteJson',"locator('textarea.ji').count()).toBe(ids.length)");
check('demo-fields',demo,'The map renders the exact VPC count from the entered inventory.','#renderBtn',"toHaveCount(source.in_vpcs.Vpcs.length)");
check('demo-fields','Explore Demo saves and reopens every collection under its owning account and region','The demo appears with the expected VPC inventory.','#landingDemo',"toHaveCount(expected.vpcs.Vpcs.length)");
check('map-chrome','demo actions collapse the sidebar at 430px','Demo opens a mapped VPC and the sidebar collapses.','#ctaDemo',["locator('#mapSvg .vpc-group').first()).toBeVisible()","toHaveAttribute('aria-expanded', 'false')"]);
check('gateway-count','the demo gateway count includes the shared transit gateway in its list','The demo renders the hand-counted 209 gateways.','#loadDemo',"toHaveText('209')");
check('map-chrome','clearing a locked map removes its indicator from the landing page','Clear returns to the landing page and removes all VPC nodes.','#clearBtn',["locator('#landingDash')).toBeVisible()","locator('#mapSvg .vpc-group')).toHaveCount(0)"]);
display(settings,'Display Settings opens with its text-size controls in the viewport.','#settingsGear','panel.x + panel.width');
display(settings,'The light palette applies to the document.','sidebar/theme:light',"toHaveAttribute('data-theme','light')");
display(settings,'The dark palette repaints the visible heading.','sidebar/theme:dark',"not.toBe(lightInk)");
display(settings,'Increasing text size sets the effective document scale to 115%.','#gTxtUp',"toHaveCSS('--txt-scale','1.15')");
display(settings,'Decreasing text size restores the effective document scale to 100%.','#gTxtDown',"toBeCloseTo(1,10)");
check('map-chrome','map controls stay usable between open drawers as the map is resized','Toggling the sidebar exposes or clears its own workspace.','#sidebarToggle',"locator('.sidebar')).not.toHaveClass(/collapsed/)");
check('map-tool-navigation','Help opens by button and shortcut, and returns to the map','Help opens the guide.','#helpBtn',"getByText('AWS Mapper Guide',{exact:true})).toBeVisible()");
check('map-tool-navigation','Help opens by button and shortcut, and returns to the map','Closing the guide returns focus to its opener.','#helpClose',"locator('#helpBtn')).toBeFocused()");
const guide='first-run guide advances all steps, and replay can be skipped';
check('map-secondary-actions',guide,'Next advances the guide through the four numbered steps.','#onboardNext',"toHaveText(step+' / 4')");
check('map-secondary-actions',guide,'Skip hides the guide and records completed onboarding.','#onboardSkip',"getItem('aws_mapper_onboarded'))).toBe('1')");
display('legend and zoom controls have their own space above the map footer','Expanding the legend reveals the VPC Boundary key.','map/summary.legend-title',"getByText('VPC Boundary',{exact:true})).toBeVisible()");
check('detail-action-paths','map unlock, zoom-out and toolbar project picker leave the intended map active','Unlock clears the selection highlight from the map.','#hlLockInd',"not.toHaveClass(/hl-active/)");
check('detail-action-paths','map unlock, zoom-out and toolbar project picker leave the intended map active','Zoom out reduces the rendered map scale.','#zoomOut',"expect.poll(scale).toBeLessThan(before)");
check('smoke','zoom controls keep map transform finite','Zoom in increases the map scale and produces a finite transform.','#zoomIn',"toBeGreaterThan(initialScale)");
check('map-placement-visual',/the selected lower placement stays visible through zoom and drawer resize:/,'Fit places the lower and upper cards in the available map area.','#zoomFit','step:Fit keeps the lower copy in the visible map');
const hub='choose a different hub, collapse detail and save the visible settings';
check('map-workspace-controls',hub,'Expanding shows individual resource cards.','#btnExpand',["locator('#mapSvg .res-node').first()).toBeVisible()"]);
check('map-workspace-controls',hub,'Collapsed subnets have no expanded resource cards.','#btnCollapse',"locator('#mapSvg .res-node')).toHaveCount(0)");
check('map-workspace-controls',hub,'The selected VPC gains the HUB designation and is saved in the project.','#zoomHubVpc #hubVpcName',["toContainText('HUB')","expect(saved.hubVpcName).toBe('Green network')"]);
check('map-count-truth','hand-counted inventory and drilldowns agree in Grid, Hub-Spoke and Executive with repeated input','The executive layout shows the expected per-VPC subnet count.','map/button[data-layout=executive]',"getByText(count+' subnet'");
for(const mode of ['grid','landingzone']){
  check('map-placement-truth',mode+' selects the clicked RDS placement and returns to its hosting subnet','The requested layout draws the selected subnet and clicking its RDS copy highlights that location.','map/button[data-layout='+mode+'] #layoutMode','actual,\'highlight must enclose');
}
check('map-tool-navigation','Compare can return from results and exit back to the merged map','Compare opens the dashboard with the chosen baseline.','map/overflow:compareBtn',"locator('#diffDash')).toHaveClass(/open/)");
check('map-tool-navigation','History lets you take a snapshot without covering other map controls','History opens the timeline bar.','map/overflow:timelineBtn',"locator('#timelineBar')).toBeVisible()");
check('map-project-workflows','annotations add, edit, filter, navigate and delete a single persisted note','Notes opens the annotation workflow for the saved map.','map/overflow:notesBtn',"expect(saved.annotations[vpc]).toMatchObject");
check('map-project-workflows','accounts panel captures, imports, merges, hides and removes synthetic accounts','Accounts opens the current project account list.','map/overflow:accountsBtn',"toHaveCount(1)");
const toolbar='toolbar Firewall and the IAM drawer shortcut open their intended dashboards';
check('detail-action-paths',toolbar,'The firewall workspace becomes the active dashboard.','map/overflow:firewallBtn',"toHaveAttribute('data-view','firewall')");
check('map-network-tools','analysis mode switches map overlays and its dashboard filters, sorts and paginates','Flows enables its map overlays and analysis controls.','map/overflow:flowAnalysisBtn',"toHaveText(title)");
check('workspace-control-results','the project link opens the intended repository without leaving the map','The opened tab has the full repository URL.','map/link:project','toHaveURL(repository)');

exportsTest('PNG contains visible diagram pixels and has readable dimensions','PNG export produces a valid image with visible diagram pixels.','#expPng #ebToggle map/generated-download',["toBe('PNG')",'expect(pixels.colors).toBeGreaterThan(8)']);
exportsTest('Visio page includes all imported VPCs, both subnet labels and only one active peering connector','The saved VSDX includes the expected shapes and connector.','#expVsdx',"expect(result.connectors).toHaveLength(1)");
exportsTest('Lucid grid includes every VPC and subnet, finite geometry and valid line endpoints','The downloaded Lucid grid contains exactly the active peering.','#expLucidDl',"toEqual(['pcx-active'])");
const tf='Terraform options change the scoped HCL and copied/downloaded result';
exportsTest(tf,'Generate produces only the selected VPC.','#expTerraform #iacGenerate #iacScope',["expect(first).toContain('10.1.0.0/16')","expect(first).not.toContain('10.2.0.0/16')"]);
exportsTest(tf,'Import mode adds actual Terraform import blocks.','#iacMode',"expect(first).toMatch(");
exportsTest(tf,'Disabling variables removes the region variable reference from the regenerated template.','#iacVars',"expect(next).not.toContain('var.aws_region')");
exportsTest(tf,'Copy puts the complete current HCL on the clipboard.','#iacCopy','toBe(first)');
exportsTest(tf,'The generated HCL is the content of the downloaded main.tf file.','#iacDownload',"expect(result.bytes.toString()).toBe(first)");
exportsTest(tf,'Close dismisses the template dialog.','#iacClose',"locator('#iacModal')).toBeHidden()");
const cf='CloudFormation JSON and YAML contain the selected VPC and cannot download stale options';
exportsTest(cf,'The template contains the selected VPC CIDR.','#expCloudformation',"expect(cidrs).toEqual(['10.1.0.0/16'])");
exportsTest(cf,'Changing to YAML produces a YAML file containing the newly selected CIDR.','#iacFormat',"second.bytes.toString()).toContain('10.2.0.0/16')");
check('terraform-export-files',/Terraform .*module ZIP has scoped resources/,'The modular archive contains its root and child module; choosing the child file displays its exact contents.','#iacModular #iacFile',"locator('#iacPreview pre').textContent()).toBe(child)");
exportsTest('script menu downloads the shell and PowerShell collectors with inventory commands','The chosen script matches its packaged contents.','#dlExportScript #dlBash #dlPowershell',"toBe(packaged.replace(");
check('catalog-detail-views','Example catalog network retains readable fields and usable sections in both presentations','Search opens the exact named resource in the details drawer.','#searchBtn #searchInput',"locator('#dpTitle')).toHaveText(name)");
check('map-health-counts','a VPC badge lists the same direct and child findings, then clears its resource scope','The VPC badge opens exactly the direct and child finding identities.','map/g.comp-badge','expect((await resourceIds()).sort()).toEqual(expected)');
check('map-health-counts',scopes,'The selected scope lists the hand-labelled account IDs or regions.','map/button[data-type=Accounts] map/button[data-type=Regions]',"hasText:new RegExp('^'+id+'$')");
for(const [key,label,anchor] of [['Compliance','compliance findings','toHaveCount(findings)'],['BUDR','recovery assessments','toHaveCount(assessments)'],['IAM','IAM principals','toHaveCount(principals)']]){
  check('map-health-counts','demo map assessment chips match findings, recovery resources, and IAM principals','The map count equals the opened list of '+label+'.','map/assessment:'+key,anchor);
}
check('map-health-counts','design validation chip counts individual diagnostics from a local design change','The listed diagnostic VPCs match the indicated validation count.','map/assessment:Design',"hasText:'single AZ'");
for(const layout of ['grid','landingzone']){
  for(const [family,raw] of Object.entries({EC2:'EC2',RDS:'RDS',ECS:'ECS',Lambda:'FN',ENI:'ENI',EBS:'VOL'})){
    check('map-placement-truth',layout+' selects the clicked '+family+' placement and returns to its hosting subnet',
      'The ring surrounds the clicked '+family+' card, the drawer shows its fixture values, and Back returns to its subnet.',
      'resource-card/'+layout+'/'+raw,["highlight must enclose the specifically clicked placement","locator('#dpBody')).toContainText(example.detail)","toHaveAttribute('data-copy',subnet)"]);
  }
  for(const type of ['ALB','NLB','GWLB','LB']){
    check('load-balancer-card','expanded '+layout+' cards open the exact load balancer in the right drawer',
      'The selected '+type+' card has the active outline, the drawer shows its scheme and DNS name, and Back returns to the correct subnet.',
      'resource-card/'+layout+'/'+type,["expect(upper).toHaveClass","toHaveAttribute('data-copy',record.DNSName)","toHaveAttribute('data-copy',subnets[0])"]);
  }
}
module.exports=rows;
