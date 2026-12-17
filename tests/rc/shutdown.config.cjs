const path=require('node:path');
const base=require('../../playwright.config.js');
const {MAPPER_EVIDENCE:folder,MAPPER_EXE_UI,MAPPER_SHUTDOWN_COMPARE}=process.env;
if(!MAPPER_EXE_UI||MAPPER_SHUTDOWN_COMPARE!=='yes')throw Error('Use the NASA shutdown comparison');

module.exports={
  ...base,
  testDir:__dirname,
  testMatch:'**/shutdown.case.cjs',
  fullyParallel:true,
  retries:0,
  forbidOnly:true,
  maxFailures:1,
  timeout:120000,
  reporter:[
    ['json',{outputFile:path.join(folder,'report.json')}],
    [require.resolve('./progress.cjs'),{file:path.join(folder,'progress.log')}]
  ]
};
