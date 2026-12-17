const {test,expect}=require('./support/browser-test');
const fs=require('node:fs/promises');
const path=require('node:path');
const vm=require('node:vm');
const JSZip=require('../libs/jszip.min.js');
const {BASE,openDashTab}=require('./helpers');

const vpc='vpc-recovery-evidence', subnet='subnet-recovery-evidence', instance='i-recovery-evidence', volume='vol-recovery-evidence';
async function importBackupFolder(page,info,failed){
  const root=info.outputPath('collector-root'),dir=path.join(root,'us-east-1');
  await fs.mkdir(dir,{recursive:true});
  const data={
    'vpcs.json':{Vpcs:[{VpcId:vpc,OwnerId:'111111111111',CidrBlock:'10.15.0.0/16'}]},
    'subnets.json':{Subnets:[{VpcId:vpc,SubnetId:subnet,AvailabilityZone:'us-east-1a',CidrBlock:'10.15.1.0/24'}]},
    'ec2-instances.json':{Reservations:[{OwnerId:'111111111111',Instances:[{VpcId:vpc,SubnetId:subnet,InstanceId:instance,
      MetadataOptions:{HttpTokens:'required'},State:{Name:'running'},BlockDeviceMappings:[{Ebs:{VolumeId:volume}}]}]}]},
    'volumes.json':{Volumes:[{VolumeId:volume,State:'in-use',Encrypted:true,Attachments:[{InstanceId:instance}]}]},
    'snapshots.json':{Snapshots:failed?[{SnapshotId:'snap-stale',VolumeId:volume,State:'completed'}]:[]}
  };
  const log=Object.keys(data).map(file=>file==='snapshots.json'
    ?(failed?{file,status:'ERROR',detail:'Synthetic permission denial'}:{file,status:'EMPTY',count:0})
    :{file,status:'OK',count:1});
  await Promise.all(Object.entries({...data,'_export-log.json':log}).map(([file,rows])=>fs.writeFile(path.join(dir,file),JSON.stringify(rows))));
  await page.addInitScript(()=>localStorage.setItem('aws_mapper_onboarded','1'));await page.goto(BASE);
  const pending=page.waitForEvent('filechooser');await page.locator((page.archived?'#kitChooseFolder':'#ctaImportFolder')).click();
  await (await pending).setFiles(root);await expect(page.locator('.subnet-node')).toHaveCount(1);
}
async function download(page,id){
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#'+id).click()]);
  return fs.readFile(await file.path());
}
for(const failed of [true,false]){
  test('recovery assessment matches downloaded files when snapshots '+(failed?'fail':'return empty'),async({page},info)=>{
    await importBackupFolder(page,info,failed);
    const tier=failed?'unknown':'at_risk',label=failed?'Unknown':'At Risk';
    const rpo=failed?'Unknown':'total loss';
    await openDashTab(page,'budr');
    await expect(page.locator('.budr-card[data-tier="'+tier+'"] .bc-count')).toHaveText('1');
    await page.locator('.budr-pill[data-tier="'+tier+'"]').click();
    const assessed=page.locator('.budr-section[data-tier="'+tier+'"] .budr-res');
    await expect(assessed).toHaveCount(1);
    await expect(assessed.locator('.br-rto')).toContainText(rpo);
    const data=JSON.parse(await download(page,'budrExportJSON'));
    expect(data.assessments.map(a=>[a.id,a.profile.tier,a.profile.rpo,a.signals.Snapshots])).toEqual([[instance,tier,rpo,failed?null:false]]);
    expect(data.summary[tier]).toBe(1);
    const backupIds=data.findings.filter(f=>['BUDR-BAK-2','BUDR-BAK-5'].includes(f.control)).map(f=>f.resource).sort();
    expect(backupIds).toEqual(failed?[]:[instance,volume].sort());
    await openDashTab(page,'reports');await page.locator('[data-preset=budr]').click();
    const html=(await download(page,'rptExportHTML')).toString();
    const row=await page.evaluate(({html,id})=>{
      const doc=new DOMParser().parseFromString(html,'text/html');
      const resource=[...doc.querySelectorAll('#rpt-tbl-budr tbody tr')].find(r=>r.textContent.includes(id));
      return resource&&[...resource.cells].map(c=>c.textContent.trim());
    },{html,id:instance});
    expect(row).toContain(label);expect(row).toContain(rpo);
    const xlsx=vm.runInNewContext(await fs.readFile(require.resolve('../libs/xlsx.bundle.min.js'),'utf8')+'\nXLSX');
    const book=xlsx.read(await download(page,'rptExportXLSX'),{type:'buffer'});
    const cells=xlsx.utils.sheet_to_json(book.Sheets.BUDR,{header:1}).find(r=>r.includes(instance));
    expect(cells).toContain(tier);expect(cells).toContain(rpo);
    await page.locator('#rptDocxTone').selectOption('technical');
    const word=await JSZip.loadAsync(await download(page,'rptExportDOCX'));
    const text=await word.file('word/document.xml').async('string');
    const wordRow=await page.evaluate(({text,id})=>{
      const doc=new DOMParser().parseFromString(text,'application/xml');
      const target=[...doc.getElementsByTagNameNS('*','tr')].find(tr=>[...tr.getElementsByTagNameNS('*','tc')].some(c=>c.textContent===id));
      return target&&[...target.getElementsByTagNameNS('*','tc')].map(c=>c.textContent);
    },{text,id:instance});
    expect(wordRow).toContain(tier);expect(wordRow).toContain(rpo);
  });
}

