import test from "node:test";
import assert from "node:assert/strict";
import {nextDue,day,payment,canCollectRent} from "../packages/domain/index.js";
test("月末闰月及到期交接日的整周期不重复收费",()=>{
 for(const year of [1996,2000,2024,2026,2027,2100]){
  for(const start of ["01-29","01-30","01-31","02-28","03-31","08-31","12-31"].map(d=>year+"-"+d)){
   for(const pay_cycle of [1,3,6,12]){
    for(const boundary of [true,false]){
     let due=start;
     const n=12/pay_cycle;
     for(let i=0;i<n;i++)due=nextDue(start,due,pay_cycle);
     let lease={uuid:crypto.randomUUID(),status:"active",start_date:start,next_due_date:start,end_date:boundary?due:day(due,-1),pay_cycle,rent_cents:123456};
     let count=0,total=0;
     while(canCollectRent(lease,lease.next_due_date)){
      const rows=payment(lease,crypto.randomUUID(),lease.next_due_date);count++;total+=rows[1][1].amount_cents;lease=rows[0][1];
      assert(count<=n);
     }
     assert.equal(total,12*123456);
     assert.equal(count,n);
    }
   }
  }
 }
});
