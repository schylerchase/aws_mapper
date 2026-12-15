const playwright = require('@playwright/test');
const {observeMapperControls} = require('./observe-controls');

const checked=playwright.test.extend({
  uncaughtMapperErrors: [async ({context},use) => {
    const errors=[];
    context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
    await use();
    playwright.expect(errors,'Uncaught errors in the renderer').toEqual([]);
  }, {auto:true}]
});

const test = process.env.AWS_MAPPER_UI_COVERAGE !== '1' ? checked : checked.extend({
  mapperControlInventory: [async ({context}, use, testInfo) => {
    const entries = new Map(),firstActions=new Map();
    function receive(batch) {
      for (const [control, flags] of batch) entries.set(control, (entries.get(control) || 0) | flags);
    }
    await context.exposeBinding('__recordMapperAction',(_,id)=>{if(!firstActions.has(id))firstActions.set(id,Date.now());});
    await context.exposeBinding('__recordMapperControls', (_, batch) => receive(batch));
    await context.addInitScript(observeMapperControls);
    await use();
    for (const page of context.pages()) {
      if (page.isClosed()) continue;
      const batch = await page.evaluate(() => window.__flushMapperControls?.() || []);
      receive(batch);
    }
    await testInfo.attach('mapper-control-actions',{body:Buffer.from(JSON.stringify([...firstActions])),contentType:'application/json'});
    await testInfo.attach('mapper-control-inventory', {
      body: Buffer.from(JSON.stringify([...entries])), contentType: 'application/json'
    });
  }, {auto: true}]
});
module.exports = {...playwright, test};
