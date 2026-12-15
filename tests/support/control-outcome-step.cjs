const {test}=require('@playwright/test');

// Keep the actual control identity with the assertion, including when one test
// iterates over many fields or rows. A bare click inside a step earns no credit.
function expectControlOutcome(id,result,assert){
  return test.step('control outcome | '+id+' | '+result,assert);
}
module.exports={expectControlOutcome};
