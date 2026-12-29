import {nextDue,day,payment,canCollectRent} from '../packages/domain/index.js';
import assert from 'node:assert/strict';
let tests=0,failures=0,examples=[],full=0,fullFail=0;
for(let s='1996-01-01';s<'2026-01-01';s=day(s,1)){
 for(const cycle of [1,3,6,12]){
  for(const n of [1,2,3,4,12/cycle]){
   if(!Number.isInteger(n))continue;
   let end=s;for(let i=0;i<n;i++)end=nextDue(s,end,cycle);
   for(const inclusive of [false,true]){
    let c={uuid:crypto.randomUUID(),start_date:s,next_due_date:s,end_date:inclusive?end:day(end,-1),pay_cycle:cycle,status:'active',rent_cents:1234567};
    let count=0,sum=0;
    while(canCollectRent(c,c.next_due_date)&&count<=n+2){
      let p=payment(c,crypto.randomUUID(),c.next_due_date);count++;sum+=p[1][1].amount_cents;c=p[0][1];
    }
    tests++;
    if(!inclusive)full++;
    if(count!==n||sum!==n*cycle*c.rent_cents){failures++;if(!inclusive)fullFail++;if(examples.length<5)examples.push({start:s,end:c.end_date,cycle,n,inclusive,count,sum,expected:n*cycle*c.rent_cents})}
   }
  }
 }
}
console.log(JSON.stringify({tests,failures,full,fullFail,examples},null,2))
assert.equal(failures,0);
