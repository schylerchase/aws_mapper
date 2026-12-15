import { esc } from './utils.js';

const engines=new Map([
  ['mysql','MySQL'],['postgres','PostgreSQL'],['mariadb','MariaDB'],
  ['aurora-mysql','Aurora MySQL'],['aurora-postgresql','Aurora PostgreSQL']
]);

function setting(value,ui) {
  if(typeof value!=='boolean')return ui.value(null);
  return '<span class="rds-setting'+(value?' is-enabled':'')+'">'+(value?'Yes':'No')+'</span>';
}

function databaseDetails(db,ui) {
  const engine=engines.get(db.Engine)||db.Engine;
  const version=db.EngineVersion?'<span class="rds-version">'+esc(db.EngineVersion)+'</span>':'';
  return '<dl class="rds-engine"><dt>Engine</dt><dd>'+ui.value(engine)+version+'</dd></dl>'+
    ui.facts([['Instance class','<span class="rds-code">'+ui.value(db.DBInstanceClass)+'</span>'],['Multi-AZ',setting(db.MultiAZ,ui)]]);
}

function storageDetails(db,ui) {
  const metrics=ui.facts([
    ['Allocated storage',ui.value(db.AllocatedStorage,' GB')],
    ['Backup retention',ui.value(db.BackupRetentionPeriod,db.BackupRetentionPeriod===1?' day':' days')]
  ]);
  return '<div class="rds-metrics">'+metrics+'</div>'+ui.facts([
    ['Storage type',ui.value(db.StorageType)],['Encrypted',setting(db.StorageEncrypted,ui)],
    ['Deletion protection',setting(db.DeletionProtection,ui)]
  ]);
}

function connectionDetails(endpoint,ui) {
  const address=endpoint?.Address;
  const copy=address?'<button type="button" class="copyable rds-copy" aria-label="Copy endpoint address" data-copy="'+esc(address)+'">Copy</button>':'';
  const port=endpoint?.Port!=null?ui.facts([['Port',ui.value(endpoint.Port)]]):'';
  return '<div class="rds-endpoint"><div class="rds-endpoint-label"><span>Endpoint</span>'+copy+'</div>'+
    '<p class="rds-code">'+ui.value(address)+'</p></div>'+port;
}

export function renderDatabaseRecord(db,ui) {
  return ui.section('Database','',databaseDetails(db,ui),true)+
    ui.section('Storage and recovery','',storageDetails(db,ui),true)+
    ui.section('Connection','',connectionDetails(db.Endpoint,ui),true);
}
