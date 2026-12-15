// Runs only in synthetic Playwright contexts. Record control identities and event
// types, never textbox contents, resource IDs, clipboard contents, or screenshots.
function observeMapperControls() {
  if (!['localhost','127.0.0.1'].includes(location.hostname) || !['/','/index.html','/mapper-export-test.html'].includes(location.pathname)) return;
  const selector = 'button,input:not([type=hidden]),select,textarea,summary,a[href],[role=button],[role=tab],.stat-chip,.comp-badge,.note-badge,.subnet-node,.gw-node,.res-node,[data-spotlight-copy],[data-spotlight-rid],.timeline-dot,#diffDash [data-dd-toggle],#diffDash [data-sort-col],#diffDash [data-cat],.fa-dash-pill,#faDashTableWrap th[data-sort-col],.wp-remove,.flow-leg-hdr,.flow-step[data-hop-idx],#flowSrcName,.compliance-chip,.sec-hdr,[data-map-action],th[data-fw-sort],#udash[data-view=inventory] th[data-sort-col],.inv-tag-val,.gov-rule-toggle,.gov-rule-group-hdr,.gov-rule-drag,.rpt-sortable,.rpt-pill,.rpt-section-toggle,.rpt-ctrl-row';
  const actions = ['data-fw-action','data-action','data-layout','data-preset','data-comp-fw','data-comp-sev','data-rpt-module','data-type'];
  const seen = new Map(), pending = new Map();
  let timer = 0;

  function key(el,eventType) {
    if(el.matches('.res-node')){
      const layout=document.getElementById('layoutMode')?.value;
      const family=el.getAttribute('data-resource-type')||'Unclassified';
      if(['grid','landingzone'].includes(layout))return 'resource-card/'+layout+'/'+(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(family)?family:'Unclassified');
    }
    const scope = location.pathname==='/mapper-export-test.html'?'standalone-report':el.closest('#udash')?.dataset.view || el.closest('dialog[id],.iac-modal[id],#detailPanel,#dataSidebar,#diffDash,#notesPanel')?.id || 'map';
    if (el.id && /^[\w-]+$/.test(el.id) && !/(?:^|[-_])(?:arn|vpc|subnet|sg|eni|i)-[\da-f]{6}/i.test(el.id)) return '#'+el.id;
    // Record stable action names only, never resource names, IDs or user-entered values.
    const d=el.dataset||{}, cls=el.classList;
    const label=el.textContent.trim();
    const token=value=>value==='_accountId'||/^[a-z][a-z0-9_-]{0,31}$/i.test(value||'')?value:'unknown';
    if(el.matches('th[data-fw-sort]'))return 'firewall/sort/'+token(d.fwSort);
    if(scope==='inventory'&&el.matches('th[data-sort-col]'))return 'inventory/sort/'+token(d.sortCol);
    if(['classification','appsummary','iam'].includes(scope)&&cls.contains('analysis-sort'))return scope+'/sort/'+token(el.closest('th')?.dataset.sortCol);
    if(cls.contains('inv-tag-val'))return 'inventory/tag-value';
    if(cls.contains('gov-rule-toggle'))return 'map/rules/enable';
    if(cls.contains('gov-rule-group-hdr'))return 'map/rules/group';
    if(cls.contains('gov-rule-drag'))return 'map/rules/reorder';
    if(['reports','standalone-report'].includes(scope)){
      if(cls.contains('rpt-sortable'))return scope+'/sort/'+token(label.toLowerCase());
      if(cls.contains('rpt-pill'))return scope+'/filter/'+token(d.attr);
      if(cls.contains('rpt-section-toggle'))return scope+'/section';
      if(cls.contains('rpt-ctrl-row'))return scope+'/control-details';
    }
    if(d.mapAction)return 'map/'+token(document.getElementById('layoutMode')?.value)+'/action:'+token(d.mapAction);
    if(cls.contains('sec-hdr'))return 'sidebar/inputs:'+token(el.nextElementSibling?.querySelector('textarea')?.id);
    if(cls.contains('compliance-chip')){
      const family=['Compliance','BUDR','IAM'].find(k=>label.endsWith(k)) || 'Design';
      return 'map/assessment:'+family;
    }
    if(el.matches('.subnet-path>summary'))return 'detailPanel/disclosure:path';
    if(el.matches('.ec2-record details>summary'))return 'detailPanel/disclosure:ec2';
    if(el.matches('.gov-rule-row select[data-field=tier]'))return 'map/select.rule-tier';
    if(scope==='inventory' && el.localName==='a' && el.href?.startsWith('https:'))return 'inventory/link/external';
    if(cls.contains('udash-tab'))return 'dashboard-tab/'+token(d.view);
    if(d.themeChoice)return 'sidebar/theme:'+token(d.themeChoice);
    if(d.tbClick)return 'map/overflow:'+token(d.tbClick);
    if(d.compFw==='SOC2')return 'compExportModal/input[data-comp-fw=SOC2]';
    if(scope==='compliance'){
      if(cls.contains('comp-view-btn'))return 'compliance/view/'+token(d.view);
      if(cls.contains('comp-sev-pill'))return 'compliance/severity/'+token(d.sev);
      if(el.closest('th[data-col]'))return 'compliance/sort/'+token(el.closest('th').dataset.col);
      if(el.closest('#udashFooter')&&el.localName==='button'){
        const name={'Previous':'previous','Next':'next','Download rule results CSV':'csv'}[label];
        if(name)return 'compliance/rules/'+name;
      }
    }
    if(cls.contains('fw-summary-card'))return 'firewall/card/'+token(d.card||'all');
    if(cls.contains('lb-copy'))return 'detailPanel/copy:'+({'Copy DNS name':'dns','Copy ARN':'arn'}[el.getAttribute('aria-label')]||'unknown');
    if(scope==='inventory'&&el.localName==='button'&&el.closest('tr[data-inv-row]')&&!el.className)return 'inventory/resource-details';
    if(['reports','standalone-report'].includes(scope)){
      if(cls.contains('rpt-page-prev'))return scope+'/page/previous';
      if(cls.contains('rpt-page-next'))return scope+'/page/next';
      if(el.localName==='a' && el.closest('.rpt-toc'))return scope+'/link/contents';
      if(el.localName==='a' && !el.className && el.href?.startsWith('https:'))return scope+'/link/external';
    }
    if(el.closest('#changeLog .change-log-header')&&el.localName==='button'){
      const operation={Undo:'undo-last','Clear All':'clear-all'}[label];
      if(operation)return 'map/design-log:'+operation;
    }
    if(el.closest('.design-toolbar')&&el.localName==='button'){
      const act=el.getAttribute('onclick')||'';
      const op=act.match(/showDesignForm\(['"]([\w-]+)/)?.[1] || (act.includes('remove_resource')?'remove_resource':'');
      if(op)return 'detailPanel/design:'+op;
    }
    if((cls.contains('fw-input')||cls.contains('fw-select'))&&d.field)return scope+'/fw-field:'+token(d.field);
    if(cls.contains('fa-dash-pill'))return 'map/analysis-section:'+token(label.split(' (')[0].toLowerCase());
    if(el.matches('#faDashTableWrap th[data-sort-col]'))return 'map/analysis-sort:'+token(d.sortCol);
    if(cls.contains('wp-remove'))return 'detailPanel/flow:remove-waypoint';
    if(cls.contains('flow-leg-hdr'))return 'detailPanel/flow:leg-disclosure';
    if(el.matches('.flow-step[data-hop-idx]'))return 'detailPanel/flow:hop';
    if(el.closest('#updateBanner') && el.localName==='button')return 'map/update:'+({'Download':'download','Restart & Install':'restart','Later':'later'}[label]||'dismiss');
    if(d.faMode)return 'map/analysis-mode:'+token(d.faMode);
    if(cls.contains('fw-fp-tab')&&d.dir)return 'map/fw-tab:'+token(d.dir);
    if(cls.contains('ec2-link')&&d.detailType)return 'detailPanel/ec2-link:'+token(d.detailType);
    if(el.hasAttribute('data-iam-role'))return 'detailPanel/iam-principal:role';
    if(el.hasAttribute('data-iam-user'))return 'detailPanel/iam-principal:user';
    if(cls.contains('account-toggle'))return 'map/account:'+((el.getAttribute('onclick')||'').includes('removeAccountContext')?'remove':'visibility');
    for(const [attr,key] of [['data-spotlight-copy','copy'],['data-spotlight-rid','related'],['data-spotlight-deps','dependencies'],['data-spotlight-detail','details']]){
      if(el.hasAttribute(attr))return 'map/spotlight:'+key;
    }
    if(cls.contains('timeline-dot'))return eventType==='contextmenu'?'map/history:compare':'map/history:snapshot';
    if(scope==='diffDash'){
      if(el.hasAttribute('data-dd-toggle'))return 'diffDash/section:toggle';
      if(d.sortCol)return 'diffDash/sort:'+token(d.sortCol);
      if(d.cat)return 'diffDash/category:'+token(d.cat);
    }
    if(scope==='map'&&el.localName==='a' && el.hasAttribute('download'))return 'map/generated-download';
    if(scope==='map'&&el.localName==='a'&&el.getAttribute('href')==='https://github.com/schylerchase/aws_mapper')return 'map/link:project';
    if(d.type&&['EC2','S3','R53'].includes(d.type))return scope+'/'+el.localName+'[data-type='+d.type+']';
    for (const a of actions) {
      const value=el.getAttribute(a);
      if (value && /^[A-Za-z][A-Za-z -]{0,48}$/.test(value)) return scope+'/'+el.localName+'['+a+'='+value+']';
    }
    if(el.name && /^[\w-]+$/.test(el.name)) return scope+'/'+el.localName+'[name='+el.name+']';
    const family=[...el.classList].find(c=>/^[a-z][a-z-]+$/.test(c));
    return scope+'/'+el.localName+(family?'.'+family:' (unnamed)');
  }
  function remember(el,bits,eventType) {
    const name=key(el,eventType), previous=seen.get(name)||0;
    if ((previous | bits) === previous) return;
    seen.set(name,previous|bits); pending.set(name,previous|bits);
    if((bits&6)&&!(previous&6))void window.__recordMapperAction(name);
    if(el.classList.contains('timeline-dot') && !eventType && !(bits&6))remember(el,1,'contextmenu');
    if (!timer) timer=setTimeout(flush,100);
  }
  function flush() {
    clearTimeout(timer);timer=0;
    if (!pending.size) return;
    const batch=[...pending];pending.clear();
    void window.__recordMapperControls(batch);
  }
  function collect(root) {
    if (!root.querySelectorAll) return;
    if (root.matches?.(selector)) remember(root,1);
    for (const el of root.querySelectorAll(selector)) remember(el,1);
  }
  function record(event) {
    const el=event.target.closest?.(selector);
    if (el && !el.disabled) remember(el,1 | (event.isTrusted?2:4),event.type);
  }
  for (const type of ['click','change','input','toggle','contextmenu','dragstart','dragend']) document.addEventListener(type,record,true);
  document.addEventListener('keydown',e=>{if(['Enter',' ','ArrowDown','ArrowUp'].includes(e.key))record(e)},true);
  document.addEventListener('DOMContentLoaded',()=>{
    collect(document);
    new MutationObserver(changes=>{
      for (const change of changes) for (const node of change.addedNodes) if(node.isConnected)collect(node);
    }).observe(document.body,{subtree:true,childList:true});
  },{once:true});
  window.addEventListener('pagehide',flush);
  window.__flushMapperControls=()=>[...seen];
}
module.exports={observeMapperControls};
