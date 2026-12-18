// Each key names a rendered control. Each witness identifies the downstream assertion in its scenario.
const scenario=(name,rows)=>rows.map(([effect,keys,witness])=>[name,effect,keys,witness]);

module.exports=[
  ...scenario("dashboard-governance-workflows.spec.js / application registry edit, single delete, select-all and bulk delete retain exact scoped exports",[
    ["Clearing automatic applications removes discovered records and preserves manual ones.",["#appClearAutoBtn"],"toEqual(manualBefore)"],
    ["Add opens an empty application editor; cancelling discards the draft.",["#appFormCancel"],"expect(page.locator('#appEditForm')).toHaveCount(0)"],
    ["The saved application export retains its edited name, type, tier and matched resource count.",["#appFormName","#appFormType","#appFormTier","#appFormSave","appsummary/button.app-edit-btn","#appExportJSON"],"toMatchObject({name:'QA Payroll revised',type:'Synthetic worker',tier:'medium'})"],
    ["The pattern finds resources and the name filter exports only the matching application.",["#appFormPattern","#appSearch"],["expect(records).toHaveLength(1)","expect(records[0].count).toBeGreaterThan(0)"]],
    ["The downloaded CSV contains the revised application.",["#appExportCSV"],"toContain('\"QA Payroll revised\"')"],
    ["Deleting the filtered item empties its results.",["appsummary/button.app-del-btn"],"toContainText('No matching applications')"],
    ["Selecting a record adds exactly one item to the delete action.",["appsummary/input.app-sel-cb"],"toContainText('(1)')"],
    ["Bulk delete removes the selected application from the exported registry.",["#appSelAll","#appDelSelBtn"],"downloadFrom(page,'#appExportJSON'))).toEqual([])"],
    ["Sorting each appsummary column orders the visible records by the displayed values in both directions.",["appsummary/sort/name","appsummary/sort/type","appsummary/sort/tier","appsummary/sort/count"],"toEqual(expectedSortValues)"],
    ["Add opens an editor with the name field ready for entry.",["#appAddBtn"],"expect(page.locator('#appFormName')).toBeFocused()"]
  ]),
  ...scenario("dashboard-operations-workflows.spec.js / account pills scope each resource dashboard and switching back restores its full set",[
    ["Each account filters the dashboard resource set and All restores the full count.",["appsummary/button.udash-acct-btn","budr/button.udash-acct-btn","classification/button.udash-acct-btn","firewall/button.udash-acct-btn","iam/button.udash-acct-btn","inventory/button.udash-acct-btn"],["expect(scoped.reduce((n,v)=>n+v,0),tab).toBe(all)","expect(await count(),tab).toBe(all)"]]
  ]),
  ...scenario("dashboard.spec.js / budr tab opens without errors",[
    ["BUDR opens the recovery dashboard with assessed resources.",["#budrBtn"],"toHaveAttribute('data-view',tab.id)"]
  ]),
  ...scenario("dashboard-operations-workflows.spec.js / recovery tier, search, section, strategy, RTO and RPO controls survive export and reset",[
    ["The selected tier produces exactly its listed resource count.",["budr/button.budr-pill"],"toHaveCount(expected)"],
    ["Changing sort arranges names within each recovery tier.",["#budrSort"],"toEqual(sortedRecoveryNames)"],
    ["A section toggle hides and restores its resource list.",["budr/button.budr-section-name"],"toBeHidden(); // collapsed recovery section"],
    ["Searching for an assessment restricts the cards to that identifier.",["#budrSearch"],"toHaveAttribute('data-rid',id)"],
    ["The resource name expands and collapses its assessment details.",["budr/button.br-name"],"expect(details).toBeVisible()"],
    ["The settings button opens the selected resource override form.",["budr/button.budr-cfg-btn"],"expect(form).toBeVisible()"],
    ["Saving the override changes the resource objectives and the exported assessment.",["budr/input.budr-ov-rpo","budr/input.budr-ov-rto","budr/select.budr-ov-strategy","budr/button.budr-ov-save","#budrExportJSON"],"toMatchObject({rto:'3 hr',rpo:'30 min',strategy:'warm'})"],
    ["The CSV includes the selected resource recovery-point objective.",["#budrExportCSV"],"downloadFrom(page,'#budrExportCSV')).toString()).toContain('30 min')"],
    ["Reset removes the manual recovery objective from the card.",["budr/button.budr-ov-reset"],"not.toContainText('30 min')"],
    ["The selected tier produces exactly its listed resource count.",["budr/button.budr-card"],"toHaveCount(protectedOnly)"]
  ]),
  ...scenario("local-entry-workflows.spec.js / desktop recovery export sends the selected assessment in an actual XLSX payload to IPC",[
    ["The native exporter writes the selected assessment into a real XLSX workbook.",["#budrExportXLSX"],"expect(contents.join('')).toContain('fixture-recovery-db')"]
  ]),
  ...scenario("map-health-counts.spec.js / a VPC badge lists the same direct and child findings, then clears its resource scope",[
    ["Clearing a map resource scope restores the full findings table.",["#compClearScope"],"expect(rows).toHaveCount(all)"]
  ]),
  ...scenario("dashboard.spec.js / compliance tab opens without errors",[
    ["Compliance opens its own findings view.",["#compDashBtn"],"toHaveAttribute('data-view',tab.id)"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / compliance table filters and sort, empty export selection, Cancel and Close",[
    ["A selected framework narrows the synthetic findings table.",["#compFwFilter"],"expect(page.locator('#compTbody tr')).toHaveCount(2)"],
    ["Text search narrows the table to one matching finding.",["#compSearch"],"expect(page.locator('#compTbody tr')).toHaveCount(1)"],
    ["The export dialog opens with selectable formats.",["#compExportBtn"],"expect(page.locator('#compExpFormat')).toBeVisible()"],
    ["Closing or cancelling the export dismisses its modal.",["#compExpCancel","#compExportClose"],"expect(page.locator('#compExportModal')).toBeHidden()"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / filtered csv report honors the checked framework, severity and remediation choices",[
    ["Applying the checked filters exports the named finding without remediation or foreign-account findings.",["#compExpDownload","#compExpScopeComp","#compExpFormat","#compExpRemediation","compliance/button.udash-acct-btn"],["expect(text).toContain('Neptune control')","expect(text).not.toContain('Other account Jupiter')","expect(text).not.toContain('Synthetic Neptune guidance')"]]
  ]),
  ...scenario("dashboard-control-outcomes.spec.js / each compliance export checkbox removes just its own labelled records",[
    ["The framework and severity checkboxes control which labelled records enter the CSV.",["compExportModal/input[data-comp-fw=ARCH]","compExportModal/input[data-comp-fw=BUDR]","compExportModal/input[data-comp-fw=CIS]","compExportModal/input[data-comp-fw=GOV]","compExportModal/input[data-comp-fw=IAM]","compExportModal/input[data-comp-fw=PCI]","compExportModal/input[data-comp-fw=SOC2]","compExportModal/input[data-comp-fw=WAF]","compExportModal/input[data-comp-sev=CRITICAL]","compExportModal/input[data-comp-sev=HIGH]","compExportModal/input[data-comp-sev=LOW]","compExportModal/input[data-comp-sev=MEDIUM]"],"toEqual(expectedIds)"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / all full-assessment export formats open as the selected document type with source content",[
    ["Full assessment includes the other synthetic account in all supported downloads.",["#compExpScopeFull"],"expect(text).toContain('Other account Jupiter')"]
  ]),
  ...scenario("dashboard-control-outcomes.spec.js / each compliance filter and sort shows its expected finding IDs",[
    ["Severity selection yields exactly the hand-labelled controls for that severity.",["compliance/severity/ALL","compliance/severity/CRITICAL","compliance/severity/HIGH","compliance/severity/MEDIUM","compliance/severity/LOW"],"toEqual(bySeverity[severity])"],
    ["Both sorting controls put the synthetic findings in the expected column order.",["#compSort","compliance/sort/severity","compliance/sort/framework","compliance/sort/control","compliance/sort/resource"],"toEqual(expectedOrder[key])"],
    ["The muted toggle excludes a muted finding and includes it again in the downloaded CSV.",["#compExpMuted"],"toEqual(mutedExpected)"]
  ]),
  ...scenario("compliance-reading.spec.js / resource disclosures, filters and mute remain operable on the currently displayed finding",[
    ["Resource disclosure hides and restores its finding rows.",["compliance/button.comp-resource-toggle"],"toHaveCount(0); // collapsed finding rows"],
    ["Muted findings disappear from active results and reappear with their muted state.",["compliance/button.comp-mute-btn"],["expect(page.locator('.comp-no-findings')).toBeVisible()","toHaveClass(/muted/)"]],
    ["Muted findings disappear from active results and reappear with their muted state.",["#compShowMuted"],"expect(tr).toHaveClass(/muted/)"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / compliance summary, docs and each resource jump navigate to the displayed finding",[
    ["Executive Summary shows the active finding severity score panel.",["#compToggleSummary"],"step:Compliance summary is visible"],
    ["The documentation link opens its displayed external destination.",["compliance/a.fr-docs"],"step:Finding documentation matches its link"],
    ["Jump opens the finding's exact VPC.",["compliance/button.comp-jump-btn"],"step:Mapped VPC matches the jump button"],
    ["The resource link opens the finding's exact VPC.",["compliance/button.comp-res-link"],"step:Mapped VPC matches the resource link"],
    ["The action plan opens the finding's exact VPC.",["compliance/button.rc-jump"],"step:Mapped VPC matches the action plan"],
    ["Action Plan exposes the matching layout.",["compliance/view/action"],"step:Compliance view selected: action"],
    ["Table exposes the matching layout.",["compliance/view/table"],"step:Compliance view selected: table"],
    ["The tier disclosure hides its resource group and restores it.",["compliance/button.comp-tier-header"],["step:Compliance tier closes","step:Compliance tier reopens"]]
  ]),
  ...scenario("dashboard-control-outcomes.spec.js / rule results paging and CSV preserve scoped synthetic rows",[
    ["Rule results shows the labelled decisions, pages to the last row and returns to the first page.",["compliance/view/rules","compliance/rules/next"],["toHaveText(\"pg-100\")","toHaveText(\"pg-000\")"]],
    ["The CSV download contains all 101 fixture records across pages.",["compliance/rules/csv"],"toEqual(expectedCsvIds)"],
    ["Rule results shows the labelled decisions, pages to the last row and returns to the first page.",["compliance/rules/previous"],"toHaveText(\"pg-000\")"]
  ]),
  ...scenario("detail-action-paths.spec.js / toolbar Firewall and the IAM drawer shortcut open their intended dashboards",[
    ["The toolbar opens the firewall dashboard.",["#firewallBtn"],"toHaveAttribute('data-view','firewall')"]
  ]),
  ...scenario("dashboard-operations-workflows.spec.js / firewall pending edits export and reset only after confirmation",[
    ["Open displays the route editor and its selected VPC.",["firewall/button[data-fw-action=open]"],"expect(editor).toContainText(selectedTableName)"],
    ["Export copies the changed synthetic route; confirm resets the pending edit.",["#fwDashExportAll"],["toContain('192.0.2.0/24')","toContainText('No pending edits')"]],
    ["Selecting findings returns precisely the firewall resources with recorded issues.",["firewall/card/findings"],"toEqual(expectedFirewallIds)"],
    ["Filtering open ingress displays the matching number of rules.",["firewall/card/open"],"expect(allRows).toHaveCount(matches)"],
    ["The All card restores every firewall resource ID.",["firewall/card/all"],"toEqual(baseline)"],
    ["Export copies the changed synthetic route; confirm resets the pending edit.",["#fwDashResetAll"],["toContainText('1 edit pending')","toContainText('No pending edits')"]]
  ]),
  ...scenario("dashboard-operations-workflows.spec.js / firewall rows, VPC grouping, search, anchors and empty edit actions describe the current inventory",[
    ["The VPC filter limits rows to the selected VPC.",["#fwDashVpcFilter"],"toEqual([vpc])"],
    ["Removing grouping hides group headers and grouping by VPC restores them.",["#fwDashGroup"],"expect(page.locator('.fw-group-header')).toHaveCount(0)"],
    ["Type filters show only the selected firewall resource class.",["firewall/button[data-type=sg]","firewall/button[data-type=nacl]","firewall/button[data-type=route]"],"toEqual([type])"],
    ["All types restores security groups, network ACLs and route tables.",["firewall/button[data-type=all]"],"toEqual([\"NACL\",\"RT\",\"SG\"])"],
    ["The name sort arranges the ungrouped firewall table by displayed resource name.",["#fwDashSort"],"toEqual(sortedFirewallNames)"],
    ["Searching a known ID leaves only that firewall resource.",["#fwDashSearch"],"toHaveAttribute('data-fw-id',id)"],
    ["Collapsing the VPC group hides its rows; its anchor reopens the target group.",["firewall/button.fw-group-name","firewall/button.fw-anchor-dot"],"expect(firstGroupResource).toBeVisible()"],
    ["The empty edits card shows no matching records.",["firewall/card/edits"],"await expect(rows).toHaveCount(0)"],
    ["Jumping to the selected VPC closes the dashboard and highlights that VPC.",["firewall/button[data-fw-action=zoom-vpc]"],"toEqual(clickedVpcCenter)"],
    ["Each firewall column orders the displayed rules in both directions.",["firewall/sort/type","firewall/sort/name","firewall/sort/_accountId","firewall/sort/vpc","firewall/sort/rules","firewall/sort/severity"],"expect(values,key).toEqual(want)"]
  ]),
  ...scenario("dashboard.spec.js / classification tab opens without errors",[
    ["Classification opens the resource classification dashboard.",["#govBtn"],"toHaveAttribute('data-view',tab.id)"]
  ]),
  ...scenario("dashboard-governance-workflows.spec.js / classification pagination, overrides and filtered exports agree with the selected resource",[
    ["Pagination advances to a different resource and returns to the original one.",["#govNext"],["not.toHaveAttribute('data-rid',id)","toHaveAttribute('data-rid',id)"]],
    ["Page size limits the visible resource links.",["#govPerPage"],"expect(links).toHaveCount(25)"],
    ["The search hides unmatched resources.",["#govSearch"],"expect(links).toHaveCount(0)"],
    ["The chosen override and tier filter are reflected in the scoped JSON.",["#govFilter","classification/select.gov-override-select","#govExportJSON"],"toMatchObject({auto:false,tier})"],
    ["CSV marks the overridden result as manual.",["#govExportCSV"],"toContain('\"Manual\"')"],
    ["Selecting the resource opens the record with the requested ID.",["classification/button.gov-res-link"],"toContainText(selectedResourceName)"],
    ["Sorting each classification column orders the visible records by the displayed values in both directions.",["classification/sort/name","classification/sort/type","classification/sort/_accountId","classification/sort/app","classification/sort/tier","classification/sort/vpcName"],"toEqual(expectedSortValues)"],
    ["Pagination advances to a different resource and returns to the original one.",["#govPrev"],"expect(links.first()).toHaveAttribute('data-rid',id)"]
  ]),
  ...scenario("dashboard-analysis-polish.spec.js / classification tier filters and sort headers can be used from the keyboard",[
    ["The critical tier card filters all displayed rows to the selected tier.",["classification/button.analysis-metric-filter"],"toEqual([\"critical\"])"]
  ]),
  ...scenario("dashboard-governance-workflows.spec.js / classification custom rules import, match, edit, enable, export, apply and reset",[
    ["The rule editor opens, imports the supplied rule, and reports matching inputs.",["#govRulesBtn","#govRulesImport"],["expect(rows).toHaveCount(1)","toHaveClass(/has-matches/)"]],
    ["Adding and removing a rule changes the rule count.",["map/button.gov-rule-add-scope"],["expect(rows).toHaveCount(2)","toEqual(expected)"]],
    ["Export preserves changed rule scope, weight, critical tier and enabled state.",["map/input.weight","map/select.gov-scope-sel","#govRulesExport","map/select.rule-tier"],"toEqual(expected)"],
    ["Applying a rule changes classifications in the dashboard.",["#govRuleApply"],"toEqual([\"critical\"]); // matched imported rule"],
    ["Reset restores default rules; closing returns to the dashboard.",["#govRuleReset"],["toBeGreaterThan(1)","expect(page.locator('#govRulesList')).toHaveCount(0)"]],
    ["Reset restores default rules; closing returns to the dashboard.",["#govRulesClose"],"expect(page.locator('#govRulesList')).toHaveCount(0)"],
    ["Adding and removing a rule changes the rule count.",["map/button.gov-rule-del"],"expect(JSON.parse(await downloadFrom(page,'#govRulesExport'))).toEqual(expected)"],
    ["The rule editor opens, imports the supplied rule, and reports matching inputs.",["map/input.pattern"],"toHaveClass(/has-matches/)"],
    ["Turning off a rule disables its row and excludes the rule from classification.",["map/rules/enable"],"toMatchObject({enabled:false})"],
    ["The rule-group disclosure hides its list then restores its rows.",["map/rules/group"],"expect(groupBody).toBeHidden()"]
  ]),
  ...scenario("dashboard-governance-workflows.spec.js / tag suggestions update their group rule, and dragging its handle reorders exported rules",[
    ["Picking the tag group reveals its rows; the tag value updates the exported rule pattern.",["map/button.gov-tag-chip"],["not.toHaveClass(/collapsed/)","toEqual([second,'first-synthetic'])"]],
    ["Picking the tag group reveals its rows; the tag value updates the exported rule pattern.",["map/button.gov-tag-val-chip"],"expect(sorted.map(r=>r.pattern)).toEqual([second,'first-synthetic'])"],
    ["Dragging the second rule to the top reverses the patterns in the downloaded JSON.",["map/rules/reorder"],"toEqual([second,'first-synthetic'])"]
  ]),
  ...scenario("dashboard-governance-workflows.spec.js / IAM filters, paging, sorting, identity expansion and exported principals agree",[
    ["Principal disclosure displays the ARN of the exported identity.",["iam/button.analysis-entity-button"],"toContainText(identity.arn)"],
    ["Sorting each iam column orders the visible records by the displayed values in both directions.",["iam/sort/name","iam/sort/type","iam/sort/_accountId","iam/sort/created","iam/sort/lastUsed"],"toEqual(expectedSortValues)"]
  ]),
  ...scenario("dashboard.spec.js / inventory tab opens without errors",[
    ["Inventory opens its resource table.",["#inventoryBtn"],"toHaveAttribute('data-view',tab.id)"]
  ]),
  ...scenario("dashboard-operations-workflows.spec.js / inventory filters select the same resources in the table, tree, CSV and JSON",[
    ["Flat and tree views render their respective resource collections.",["#invViewFlat","#invViewTree","inventory/button.inv-tree-hdr"],"expect(page.locator('.inv-tree-resource:visible')).toHaveCount(matching.length)"],
    ["The inventory filters export precisely the matching fixture IDs.",["#invTypeFilter","#invRegionFilter","#invAccountFilter","#invVpcFilter","#invExportJSON"],"toEqual(matching.map(r=>r.id).sort())"],
    ["The inventory search isolates the selected record.",["#invSearch"],"expect(page.locator('tr[data-inv-row]')).toHaveCount(1)"],
    ["The inventory CSV contains the selected resource identifier.",["#invExportCSV"],"toContain(item.id)"],
    ["Next page changes the first identity; Previous restores it.",["#invNext"],["not.toHaveText(before)","toHaveText(before)"]],
    ["Selecting page two shows its first resource.",["inventory/button.inv-page-num"],"toHaveText(secondPageFirst)"],
    ["Tag explorer opens the tag values and choosing a value fills the search.",["#invToggleTags"],"expect(tag).toBeVisible()"],
    ["Opening a resource exposes its console link.",["inventory/resource-details"],"expect(consoleLink).toBeVisible()"],
    ["The console link opens its original scoped AWS URL.",["inventory/link/external"],"expect(tab).toHaveURL(destination)"],
    ["Go to map shows the selected inventory resource in the drawer.",["inventory/button.inv-goto-map"],"expect(page.locator('#detailPanel')).toContainText(item.id)"],
    ["Next page changes the first identity; Previous restores it.",["#invPrev"],"expect(identity).toHaveText(before)"],
    ["A tag value filters the remaining inventory rows to matching resources.",["inventory/tag-value"],"toEqual(tagged.map(r=>r.id).sort())"]
  ]),
  ...scenario("dashboard-reporting-polish.spec.js / Security Posture uses the selected account scope for its status and evidence",[
    ["Selecting an account changes the shown GuardDuty, flow-log and Secrets Manager verdicts.",["posture/button.udash-acct-btn"],"toHaveText(guard)"]
  ]),
  ...scenario("dashboard-operations-workflows.spec.js / posture service and footer links point at the AWS console without contacting it",[
    ["Service navigation opens the specified HTTPS AWS console URL in a new tab.",["posture/a.posture-svc-link"],"expect(opened).toHaveURL(urls[0].url)"]
  ]),
  ...scenario("dashboard.spec.js / reports tab opens without errors",[
    ["Reports opens the report builder.",["#reportsBtn"],"toHaveAttribute('data-view',tab.id)"]
  ]),
  ...scenario("dashboard-reporting-polish.spec.js / report account selection follows the user when moving between dashboard tabs",[
    ["The selected account persists across dashboard views and resets through All.",["#rptAccountFilter"],"expect(page.locator('#rptAccountFilter')).toHaveValue(selected)"],
    ["The selected account persists across dashboard views and resets through All.",["reports/button.udash-acct-btn"],"expect(page.locator('#rptAccountFilter')).toHaveValue('all')"]
  ]),
  ...scenario("dashboard-layout.spec.js / a phone can open every dashboard and reach all report export actions",[
    ["Each dashboard tab displays its own named heading and populated view.",["dashboard-tab/classification","dashboard-tab/appsummary","dashboard-tab/iam","dashboard-tab/compliance","dashboard-tab/firewall","dashboard-tab/budr","dashboard-tab/inventory","dashboard-tab/posture","dashboard-tab/reports"],"toHaveText(title); // selected dashboard heading"]
  ]),
  ...scenario("dashboard.spec.js / closing dashboard removes open class",[
    ["Closing the dashboard restores the map workspace.",["#udashClose"],"expect(page.locator('#udash')).not.toHaveClass(/open/)"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / report metadata, uploaded logo, section switches and rearrangement reach the HTML download",[
    ["The saved report header and embedded metadata retain the entered title, author and date.",["#rptTitle","#rptAuthor","#rptDate"],"toMatchObject({title,author,date})"],
    ["Uploading a local logo embeds that same image in the exported report.",["#rptLogoBtn","#rptLogoInput"],"toBe(uploadedLogo)"],
    ["Clearing the logo removes it from the report preview.",["#rptLogoClear"],"expect(page.locator('#rptPreviewContent .rpt-logo img')).toHaveCount(0)"],
    ["Importing the downloaded file restores its saved title.",["#rptImportReport"],"expect(page.locator('#rptTitle')).toHaveValue(title)"],
    ["The table of contents scrolls to the linked preview section.",["reports/link/contents"],"expect(destination).toBeInViewport()"]
  ]),
  ...scenario("dashboard-report-builder-outcomes.spec.js / every available report section and preset controls the preview contents",[
    ["Each named preset selects its expected available report sections.",["reports/button[data-preset=budr]","reports/button[data-preset=compliance]","reports/button[data-preset=diagram]","reports/button[data-preset=full]"],"toEqual(expectedSections)"],
    ["Changing the section switch removes or restores that section in the preview contents.",["#rpt-section-exec-summary","#rpt-section-architecture","#rpt-section-security-posture","#rpt-section-compliance","#rpt-section-budr","#rpt-section-iam-review","#rpt-section-action-plan","#rpt-section-iac-recs","#rpt-section-inventory","#rpt-section-app-summary"],"toHaveCount(wasIncluded?0:1)"]
  ]),
  ...scenario("finding-report-truth.spec.js / account-scoped report downloads carry the hand-labelled verdicts and confirmed findings",[
    ["HTML includes the hand-labelled verdicts for the selected account.",["#rptExportHTML"],"expect(verdicts(html.posture),c.account+' HTML posture').toEqual(c.expected)"],
    ["Workbook data matches the evidence and outcomes in the HTML report.",["#rptExportXLSX"],"c.account+' workbook posture + evidence').toEqual(html.posture)"],
    ["Both report styles retain posture and the technical Word file contains the complete labelled findings.",["#rptExportDOCX","#rptDocxTone"],["tone+' Word posture + evidence').toEqual(html.posture)","toEqual(c.findings.map(r=>r.control).sort())"]]
  ]),
  ...scenario("fix9-ui.spec.js / report preview filters and searches grouped child findings, then restores all rows",[
    ["Searching report text selects matching grouped records and Clear restores them.",["reports/input.rpt-search","reports/button.rpt-clear"],"expect(children).toHaveCount(2)"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / preview jump links, control expansion and table pagination keep the report usable",[
    ["Report preview jump link scrolls to its exact section.",["reports/a.rpt-jump-link"],"expect(preview.locator(anchor)).toBeInViewport()"],
    ["Expand and Collapse All reveal and hide the matching detail rows.",["reports/button.rpt-expand-all"],"locator('.rpt-ctrl-row.expanded')).toHaveCount(0)"],
    ["Changing the page size and moving forward or back updates the visible assessment rows.",["reports/select.rpt-per-page"],"toHaveCount(Number(value))"],
    ["Preview resource links reveal the requested inventory target.",["reports/a.rpt-res-link"],"expect(resourceTarget).toBeInViewport()"],
    ["Changing the page size and moving forward or back updates the visible assessment rows.",["reports/page/next"],"not.toHaveText(firstPageRow,{useInnerText:true})"],
    ["Changing the page size and moving forward or back updates the visible assessment rows.",["reports/page/previous"],"toHaveText(firstPageRow,{useInnerText:true})"]
  ]),
  ...scenario("standalone-report-links.spec.js / standalone report links reveal the exact inventory row across pages, duplicate IDs and accounts",[
    ["Contents and jump links scroll to the matching report section.",["standalone-report/link/contents"],["expect(heading).toBeInViewport()","expect(report.locator('#s-compliance > h2')).toBeInViewport()"]],
    ["Resource links open the exact inventory row for the selected account across pages.",["standalone-report/a.rpt-res-link"],["expect(row).toBeInViewport()","toHaveAttribute('data-account',a.account)"]],
    ["Expand All toggles visible control detail rows in the downloaded file.",["standalone-report/button.rpt-expand-all"],["expect(wrap.locator('.rpt-ctrl-detail').first()).toBeVisible()","expect(wrap.locator('.rpt-ctrl-detail').first()).toBeHidden()"]],
    ["Contents and jump links scroll to the matching report section.",["standalone-report/a.rpt-jump-link"],"expect(heading).toBeInViewport()"]
  ]),
  ...scenario("dashboard-report-controls.spec.js / standalone downloaded HTML supports real filter, pagination, section collapse and return to top",[
    ["A search with no match empties the export table; Clear restores its rows.",["standalone-report/input.rpt-search"],["expect(display).toHaveCount(0)","expect(display).toHaveCount(25)"]],
    ["Page size limits rendered rows; Next and Previous move the visible slice in the downloaded report.",["standalone-report/select.rpt-per-page","standalone-report/page/next","standalone-report/page/previous"],["expect(display).toHaveCount(25)","toHaveText(name); // restored first exported row"]],
    ["Back to top scrolls the standalone report to its start.",["#rpt-back-top"],"toBeLessThan(2)"],
    ["A search with no match empties the export table; Clear restores its rows.",["standalone-report/button.rpt-clear"],"await table.locator('.rpt-clear').click();await expect(display).toHaveCount(25)"]
  ]),
  ...scenario("dashboard-report-builder-outcomes.spec.js / preview and downloaded console links open the exact URL for the resource",[
    ["The preview and standalone inventory links open the intended resource with its region and ID.",["reports/link/external","standalone-report/link/external"],"expect(popup).toHaveURL(expectedUrl)"]
  ]),
  ...scenario("inventory-sort-outcomes.spec.js / every flat inventory column sorts the actual resource names in both directions",[
    ["Each inventory header puts the named fixture rows in the expected order in both directions.",["inventory/sort/type","inventory/sort/name","inventory/sort/account","inventory/sort/config","inventory/sort/state","inventory/sort/vpcName","inventory/sort/region","inventory/sort/tags","inventory/sort/classificationTier","inventory/sort/budrTier","inventory/sort/complianceFail"],"expect(names).toHaveText(expected)"]
  ]),
  ...scenario("report-table-effects.spec.js / reports table filters, disclosures and sorting affect its actual resource rows",[
    ["Selecting each report filter value shows the independently labelled matching resources.",["reports/filter/account","reports/filter/tier","reports/filter/strategy","reports/filter/sev"],"toEqual(expected)"],
    ["Expanding the selected control reveals its affected resources.",["reports/control-details"],"toHaveCount(2)"],
    ["Toggling the report section hides the section body.",["reports/section"],"toBe(0)"],
    ["Each sortable report heading changes its displayed row order; clearing the sort restores the original order.",["reports/sort/account","reports/sort/type","reports/sort/resource","reports/sort/tier","reports/sort/strategy","reports/sort/rto","reports/sort/rpo","reports/sort/severity","reports/sort/control","reports/sort/affected","reports/sort/framework"],"expect(values).toEqual(sorted)"]
  ]),
  ...scenario("report-table-effects.spec.js / standalone-report table filters, disclosures and sorting affect its actual resource rows",[
    ["Selecting each report filter value shows the independently labelled matching resources.",["standalone-report/filter/account","standalone-report/filter/tier","standalone-report/filter/strategy","standalone-report/filter/sev"],"toEqual(expected)"],
    ["Expanding the selected control reveals its affected resources.",["standalone-report/control-details"],"toHaveCount(2)"],
    ["Toggling the report section hides the section body.",["standalone-report/section"],"toBe(0)"],
    ["Each sortable report heading changes its displayed row order; clearing the sort restores the original order.",["standalone-report/sort/account","standalone-report/sort/type","standalone-report/sort/resource","standalone-report/sort/tier","standalone-report/sort/strategy","standalone-report/sort/rto","standalone-report/sort/rpo","standalone-report/sort/severity","standalone-report/sort/control","standalone-report/sort/affected","standalone-report/sort/framework"],"expect(values).toEqual(sorted)"]
  ]),
];
