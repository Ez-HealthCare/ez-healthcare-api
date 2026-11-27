import 'dotenv/config';
import assert from 'node:assert/strict';
import ds from '../dist/database/data-source.js';
assert.equal(ds.options.database,'tlcn_api_db');assert.equal(Number(ds.options.port),5432);
assert.ok(['localhost','127.0.0.1'].includes(ds.options.host));
await ds.initialize();
try {
  const rooms=await ds.query('SELECT code,"roomType","isActive",archived_at FROM departments ORDER BY code');
  const rules=await ds.query('SELECT r."symptomCode",d.code,d."roomType",d."isActive",d.archived_at FROM triage_rules r JOIN departments d ON d.id=r.target_department_id ORDER BY r."symptomCode"');
  const businessDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
  const today=await ds.query('SELECT d.code,count(*)::int AS assignments FROM doctor_schedules s JOIN departments d ON d.id=s.department_id WHERE s."shiftDate"=$1 GROUP BY d.code ORDER BY d.code',[businessDate]);
  console.log(JSON.stringify({rooms,rules,todayDoctorAssignments:today},null,2));
}finally{await ds.destroy();}
