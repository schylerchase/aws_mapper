const {spawnSync}=require('node:child_process');
const cli=require.resolve('@playwright/test/cli');
const args=process.argv.slice(2);
const strict=args.includes('--require-all');
const live=args.includes('--live-workspace');
const result=spawnSync(process.execPath,[cli,'test',process.env.CI?'--workers=2':'--workers=4','--update-snapshots=none',
  '--output=test-results/ui-coverage',...args.filter(a=>a!=='--require-all' && a!=='--live-workspace')],{
  stdio:'inherit',env:{...process.env,AWS_MAPPER_LIVE_WORKSPACE:live?'1':process.env.AWS_MAPPER_LIVE_WORKSPACE,AWS_MAPPER_UI_COVERAGE:'1',AWS_MAPPER_REQUIRE_UI_COVERAGE:strict?'1':'0'}
});
if(result.error)throw result.error;
process.exitCode=result.status ?? 1;
