const {loadDemo}=require('../helpers.js');
const {desktop}=require('./exe-fixture.cjs');
const {samples}=require('./shutdown-comparison.cjs');
const test=desktop(require('@playwright/test'));

// Use the same archived-app lifecycle and verified close as the release suite.
for(let sample=1;sample<=samples;sample++){
  test('Open demo and close Mapper '+sample,async({page})=>{
    await loadDemo(page);
  });
}
