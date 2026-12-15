const project=name=>'map-project-workflows.spec.js / '+name;
const workspace=name=>'map-workspace-controls.spec.js / '+name;
const dependencies=name=>'dependency-dialog.spec.js / '+name;
const comp=project('project comparison filters, sorts, pages, and exports actual changes');
const categories='project-control-results.spec.js / comparison category controls and sort headers return the expected resources in order';
const scoped='map-comparison-identities.spec.js / comparison matches duplicate database names to their own account and region regardless of file order';
const historian='map-secondary-actions.spec.js / a saved snapshot can be compared from History, switched from the picker, and replaced by file';
const timeline='map-tool-navigation.spec.js / History lets you take a snapshot without covering other map controls';
const history=project('history compares a saved map and returns or restores the actual subnet data');
const notes=project('annotations add, edit, filter, navigate and delete a single persisted note');
const accounts=project('accounts panel captures, imports, merges, hides and removes synthetic accounts');
const accountFocus='map-chrome.spec.js / Accounts gives keyboard focus back to the map action that opened it';
const spotlight=workspace('spotlight dependency rows reflect the fixture and highlight its actual resource');
const annotation=dependencies('highlight shows the security group beside the exact selected database placement');
const setting=workspace('choose a different hub, collapse detail and save the visible settings');

module.exports=[
  [setting,'The downloaded project contains the entered account label and selected hub.', ['#accountLabel','#saveProjectBtn'],"expect(saved.accountLabel).toBe('Hub fixture')"],
  ['detail-action-paths.spec.js / map unlock, zoom-out and toolbar project picker leave the intended map active',
    'The Open chooser replaces the map with the single subnet from the chosen project.', ['#loadProjectBtn','#loadProjectInput'],
    ['.subnet-node\')).toHaveCount(1)',"toHaveAttribute('data-subnet-id',two)"]],
  [accounts,'The Accounts panel opens and contains the captured inventory.', ['#accountsBtn','#captureCurrentBtn'],"filter({hasText:'Example-12'})).toHaveCount(1)"],
  [accounts,'Importing the second file produces the named account and its VPC appears in the merge.', ['#addAccountBtn','#addAccountInput'],
    ['expect(west).toBeVisible()','expect(node).toHaveCount(1)']],
  [accounts,'Merging renders the second account’s VPC on the map.', ['#mergeViewBtn'],'expect(node).toHaveCount(1)'],
  [accounts,'Hiding and showing the second account removes and restores its map node.', ['map/account:visibility'],['expect(node).toHaveCount(0)','expect(node).toHaveCount(1)']],
  [accounts,'Remove removes the selected account card.', ['map/account:remove'],'expect(west).toHaveCount(0)'],
  [accountFocus,'The merge banner opens the account drawer and Close returns keyboard focus to the opening button.', ['#mergeBannerLabel'],
    ["drawer.getByRole('button', { name:'Close' })).toBeFocused()",'expect(banner).toBeFocused()']],
  [accountFocus,'Closing the Accounts drawer returns focus to the merge banner.', ['#accountPanelClose'],'expect(banner).toBeFocused()'],
  [accounts,'Collapsing the banner hides its exit control and expanding restores access to it.', ['#mergeBannerCollapse'],"expect(page.locator('#mergeExitBtn')).toBeHidden()"],
  [accounts,'Exiting merge mode removes the merge banner.', ['#mergeExitBtn'],"expect(page.locator('#mergeBanner')).toBeHidden()"],
  [timeline,'History opens its bar above the map controls.', ['#timelineBtn'],"expect(page.locator('#timelineBar')).toBeVisible()"],
  [timeline,'Save snapshot adds exactly one selectable version to the timeline.', ['#snapBtn'],'expect(dots).toHaveCount(before+1)'],
  [history,'Selecting the saved version restores its two subnets in read-only view.', ['map/history:snapshot'],["expect(input).toHaveJSProperty('readOnly',true)",".subnet-node')).toHaveCount(2)"]],
  [historian,'Comparing against the current saved version shows zero additions.', ['map/history:compare'],"expect(dash.locator('#diffDashMeta')).toContainText('+0 added')"],
  [history,'Return to current restores the one-subnet map and enables its inputs.', ['#historyReturn'],[".subnet-node')).toHaveCount(1)","expect(input).toHaveJSProperty('readOnly',false)"]],
  [history,'Restore makes the two-subnet saved version editable, closes History view and collapses the sidebar.', ['#historyRestore'],
    ["expect(page.locator('#historyBanner')).toBeHidden()","expect(saved.textareas.in_subnets.Subnets).toHaveLength(2)","toHaveAttribute('aria-expanded','false')"]],
  [history,'Closing History hides the timeline.', ['#timelineClose'],"expect(page.locator('#timelineBar')).toBeHidden()"],
  [workspace('recovery banner restores a synthetic saved session'),'Restore renders the saved VPC and retains its account label.', ['#restoreYes'],
    ["toContainText('Recovery example')","toHaveValue('Recovery account')"]],
  [workspace('recovery banner dismisses a synthetic saved session'),'Dismiss leaves the landing screen open with no VPC drawn.', ['#restoreNo'],
    ["expect(page.locator('#landingDash')).toBeVisible()","expect(page.locator('.vpc-group')).toHaveCount(0)"]],
  [notes,'Notes opens the panel and Add note opens its form.', ['#notesBtn','#noteAddOpen'],"expect(page.locator('#noteAddForm')).toBeVisible()"],
  [notes,'Cancel discards the draft text without adding a note card.', ['#noteAddCancel'],"filter({hasText:'Do not save'})).toHaveCount(0)"],
  [notes,'Saving creates the note on the selected resource with its category, pin and author.', ['#noteAddSave','#noteNewText','#noteNewResource','#noteNewCat','#noteNewPinned','#noteNewAuthor'],
    ["expect(card).toHaveAttribute('data-rid',vpc)","toHaveText('todo')","expect(card).toContainText('PINNED')","expect(card).toContainText('Synthetic author')"]],
  [notes,'Edit opens the selected note with its original text.', ['notesPanel/button.note-edit-btn'],"toHaveValue('Review routing')"],
  [notes,'Cancel edit retains the original note and discards the unsaved edit.', ['#noteEditCancel'],"expect(card).not.toContainText('Discarded edit')"],
  [notes,'Saved project bytes contain the edited text and category with the pin removed.', ['#noteEditText','#noteEditCat','#noteEditPinned','#noteEditSave'],
    'expect(saved.annotations[vpc]).toMatchObject('],
  [notes,'Category filtering shows only the updated status note.', ['#notesCatFilter'],"expect(page.locator('.note-text')).toHaveText(['Reviewed routing'])"],
  [notes,'Searching by note text selects the matching annotation.', ['#notesSearch'],"toHaveText(['Unrelated annotation'])"],
  [notes,'Zoom centers the annotated VPC and closes Notes.', ['notesPanel/button.note-zoom-btn'],'step:Note zoom centers the annotated VPC'],
  [notes,'Delete removes only the selected note from the saved project.', ['notesPanel/button.note-del-btn'],'expect(saved.annotations[vpc]).toMatchObject('],
  [notes,'Close hides the Notes panel.', ['#notesPanelClose'],"expect(page.locator('#notesPanel')).toBeHidden()"],
  ['map-scoped-badges.spec.js / a resource note badge opens its exact notes regardless of prior filters or mentions',
    'The badge opens both notes for the exact resource and excludes text-only mentions.', ['map/g.note-badge'],["toHaveAttribute('data-rid',a)","filter({hasText:'This note mentions'})).toHaveCount(0)"]],
  [comp,'Comparing a project opens the result set with the expected 65 added subnets.', ['#compareBtn','#diffFileInput'],"expect(page.locator('#diffDashMeta')).toContainText('+65 added')"],
  [scoped,'Filtering to databases shows both scoped records; only the expected baseline version changed.', ['#diffTypeFilter'],
    ['expect(rows).toHaveCount(2)','expect(modified).toHaveCount(1)']],
  [scoped,'The VPC filter retains only the database that belongs to the selected VPC.', ['#diffVpcFilter'],
    ['expect(rows).toHaveCount(1)','toContainText(databases[0].DBInstanceArn)']],
  [scoped,'Detail shows the selected database’s baseline and current version and scoped identifiers.', ['diffDash/button.dd-detail-btn'],
    ["toContainText('15.8')","toContainText('16.1')","getByLabel('Current JSON')).toContainText(databases[0].DBInstanceArn)"]],
  [comp,'Metadata-only filtering excludes an added subnet with no metadata change.', ['#diffKindFilter'],"selectOption('metadata');await expect(rows).toHaveCount(0)"],
  [comp,'Searching by the resource key returns exactly the named subnet.', ['#diffDashSearch'],["fill('subnet-probe-63');await expect(rows).toHaveCount(1)","expect(rows).toContainText('subnet-probe-63')"]],
  [comp,'Changing page size displays 25 records or the complete set of 65.', ['#diffPerPage'],['expect(rows).toHaveCount(25)','expect(rows).toHaveCount(65)']],
  [comp,'Next displays page two and a different first resource.', ['#diffPageNext'],["toContainText('Page 2 of 3')",'expect(await rows.first().innerText()).not.toBe(first)']],
  [comp,'Previous returns the original first resource.', ['#diffPagePrev'],'expect(rows.first()).toHaveText(first.replace('],
  [scoped,'The saved JSON assigns the changed shared database name to the correct ARN.', ['#diffDashExportJSON'],"expect(exported.modified.find(r=>r.key==='shared-db').scope).toBe(databases[0].DBInstanceArn)"],
  [comp,'The downloaded workbook lists the exact 65 added subnet IDs in All Resources.', ['#diffDashExportXLSX'],'expect(exportedRows.map(r=>r.Key).sort()).toEqual('],
  [comp,'Changes Only dims the unchanged VPC while leaving the added subnet marked on the map.', ['#diffToggleFilter'],['toHaveClass(/diff-unchanged/)','toHaveClass(/diff-added/)']],
  [comp,'Summary reopens the current comparison and retains its 65 additions.', ['#diffShowSummary'],["expect(page.locator('#diffDash')).toBeVisible()","toContainText('+65 added')"]],
  [comp,'The banner export contains all 65 additions.', ['#diffExportBtn'],'expect(exported.added).toHaveLength(65)'],
  ['map-tool-navigation.spec.js / Compare can return from results and exit back to the merged map','Closing comparison exposes the map controls; Exit restores the merge banner.',
    ['#diffDashClose'],["expect(page.locator('#diffDash')).toBeHidden()","expect(page.locator('#mergeBanner')).toBeVisible()"]],
  [comp,'Exiting the comparison removes the map comparison banner.', ['#diffExitBtn'],"expect(page.locator('#diffBanner')).toBeHidden()"],
  [historian,'Replacing the file produces one added subnet relative to the selected baseline.', ['#diffDashFileBtn'],"expect(dash.locator('#diffDashMeta')).toContainText('+1 added')"],
  [historian,'Switching from the file to the saved version removes all added and modified rows.', ['#diffSnapPicker'],
    ["toContainText('+0 added  -0 removed  ~0 modified')","tr[data-dd-cat=added],tr[data-dd-cat=modified]')).toHaveCount(0)"]],
  [historian,'Expanding the modified row reveals the changed name field.', ['diffDash/section:toggle'],"locator('.dd-expand-row:visible').first()).toContainText('Name')"],
  [historian,'Jump paints the zoom outline around the changed VPC.', ['diffDash/button.dd-jump-btn'],'step:Jump centers the modified VPC'],
  ...['added','removed','modified','unchanged','all'].map(cat=>[categories,
    'The '+cat+' category returns its independently labelled set of resource IDs.', ['diffDash/category:'+cat],'step:Filter comparison '+cat]),
  ...['status','type','name','key','vpc','changes'].map(key=>[categories,
    'The '+key+' header orders the actual cell values in both directions.', ['diffDash/sort:'+key],'step:Sort comparison '+key]),
  [dependencies('one database relationship fits in a compact Dependencies dialog'),'Close dismisses the dialog and returns keyboard focus to the selected database.', ['#depCloseBtn'],["expect(dialog).toBeHidden()","expect(resource).toBeFocused()"]],
  [annotation,'Highlight paints an outline at the selected physical database and shows its own security group beside it.', ['#depBlastBtn'],
    ['screenshot pixels show the selection outline','expect(annotation).toContainText(\'East application access\')']],
  [annotation,'Clear removes the annotation and drawn outline and returns focus to the clicked database.', ['map/button.dep-clear'],
    ["expect(page.locator('.dep-selection-outline,.blast-glow-hard')).toHaveCount(0)",'expect(source).toBeFocused()']],
  [spotlight,'Copy writes the exact instance ID to the clipboard.', ['map/spotlight:copy'],"navigator.clipboard.readText())).toBe('i-map-fixture')"],
  [dependencies('one database relationship fits in a compact Dependencies dialog'),'Dependencies shows the selected database and the referenced group identity.', ['map/spotlight:dependencies'],['expect(dialog).toHaveAccessibleDescription(db)','expect(row.locator(\'.dep-id\')).toHaveText(first)']],
  [spotlight,'Full Details opens the selected instance with a usable Back action.', ['map/spotlight:details'],["expect(page.locator('#dpTitle')).toContainText('Example compute')","getByRole('button',{name:'Back',exact:true})).toBeVisible()"]],
  [spotlight,'The related resource opens its own spotlight with the matching subnet ID and CIDR.', ['map/spotlight:related'],["toHaveText('subnet-workflow-source')","toContainText('10.12.1.0/24')"]],
  ['map-placement-truth.spec.js / grid closes and reopens Spotlight on the same physical database card','Close removes the selection ring and returns focus to the exact lower database placement.', ['map/button.spotlight-close'],["expect(lower).toBeFocused()","expect(page.locator('.spotlight-ring')).toHaveCount(0)"]]
];
