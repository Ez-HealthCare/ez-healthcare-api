import 'dotenv/config';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, openSync, closeSync, statSync } from 'node:fs';
import ds from '../dist/database/data-source.js';
assert.equal(ds.options.database,'tlcn_api_db');assert.equal(Number(ds.options.port),5432);assert.ok(['localhost','127.0.0.1'].includes(ds.options.host));
await ds.initialize();
try {
 const applied=new Set((await ds.query('SELECT name FROM migrations')).map(m=>m.name));
 const pending=ds.migrations.filter(m=>!applied.has(m.name || m.constructor.name));
 const allowed=new Set(['VietnameseSymptomNames1792230000000','DepartmentLifecycle1792240000000']);
 assert.ok(pending.every(m=>allowed.has(m.name || m.constructor.name)),'Unexpected migrations pending; abort');
 if(!pending.length){console.log('No lifecycle migrations pending');} else {
   const dir='C:/Users/user/Documents/Codex/TLCN-backups';mkdirSync(dir,{recursive:true});
   const backup=dir+'/before-room-lifecycle-'+new Date().toISOString().replace(/[:.]/g,'-')+'.dump';
   const fd=openSync(backup,'wx');
   const result=spawnSync('docker',['exec','tlcn-postgres','pg_dump','-U',ds.options.username,'-d',ds.options.database,'-Fc'],{stdio:['ignore',fd,'pipe']});closeSync(fd);
   assert.equal(result.status,0,'Backup failed; migration not run');assert.ok(statSync(backup).size>1000);
   console.log('Verified backup: '+backup);
   const done=await ds.runMigrations({transaction:'each'});console.log(JSON.stringify({applied:done.map(m=>m.name)}));
 }
 const [counts]=await ds.query('SELECT count(*)::int AS rooms,count(*) FILTER(WHERE archived_at IS NOT NULL)::int AS archived FROM departments');
 console.log(JSON.stringify(counts));
}finally{await ds.destroy();}
