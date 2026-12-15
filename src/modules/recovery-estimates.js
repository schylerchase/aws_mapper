export function durationMinutes(value){
  const text=String(value??'').trim().toLowerCase();
  if(text==='0')return 0;
  const match=/^~?\s*(\d+(?:\.\d+)?)\s*(s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hrs?|hours?|d|days?|w|weeks?)$/.exec(text);
  if(!match)return null;
  const scale={s:1/60,m:1,h:60,d:1440,w:10080};
  const minutes=Number(match[1])*scale[match[2][0]];
  return Number.isFinite(minutes)?minutes:null;
}

export function recoveryEstimate(a,defaults,override,format){
  const estimate={...defaults};
  a.overridden=Boolean(override);
  if(!override && !(a.type==='EC2' && a.signals.Snapshots===true))return estimate;
  const profile={...a.profile};
  if(a.type==='EC2' && a.signals.Snapshots===true){
    const age=a.signals.SnapAgeMinutes;
    estimate.rpo=age??null;
    estimate.rpoWhy='Age of the oldest latest completed snapshot across attached volumes.';
    profile.rpo=age==null?'Unknown':format(age)+' since backup';
    if(age==null)profile.tier='unknown';
    else if(age>10080)profile.tier='at_risk';
  }
  if(override) a.autoProfile={...profile};
  for(const key of ['rto','rpo']){
    const value=override?.[key];
    if(!value || value===profile[key])continue;
    profile[key]=value;
    estimate[key]=durationMinutes(value);
    estimate[key+'Why']=estimate[key]==null?'Unrecognized manual duration.':'Manual estimate.';
  }
  a.profile=profile;
  return estimate;
}
