const {targets, source, ranges} = require('../rc/mutation-scope.cjs');
const {inspect, approvedKeys} = require('../rc/mutation-review.cjs');
const reviews = require('../rc/mutation-reviews.json');

function reportFixture() {
  const files = {};
  for (const file of Object.keys(targets)) {
    const mutants = ranges(file).map(({start}, i) => ({
      id:String(i), status:'Killed', mutatorName:'BlockStatement', replacement:'{}',
      location:{start:{line:start,column:1}, end:{line:start,column:2}}
    }));
    files[file] = {source:source(file), mutants};
  }
  return {files};
}

function planFixture(report) {
  return {mutantPlans:Object.entries(report.files).flatMap(([fileName,file]) =>
    file.mutants.map(m=>{
      const mutant=structuredClone({...m,fileName});
      for(const point of [mutant.location.start,mutant.location.end]){
        point.line--;
        point.column--;
      }
      return {mutant};
    }))};
}

function candidateMutation() {
  const report = reportFixture();
  const {summary} = inspect(report,planFixture(report));
  summary.keys = approvedKeys(reviews);
  summary.survived = summary.keys.length;
  summary.total += summary.survived;
  return summary;
}

module.exports = {reportFixture, candidateMutation, planFixture};
