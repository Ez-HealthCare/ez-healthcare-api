import 'dotenv/config';
import assert from 'node:assert/strict';
import { DataSource } from 'typeorm';
import { spawnSync } from 'node:child_process';
import { mkdirSync, openSync, closeSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const expected = ['AddVisitDeclarations1792200000000','ProtectAccountRoles1792220000000','VietnameseSymptomNames1792230000000','DepartmentLifecycle1792240000000','UnifyLaboratoryRooms1792250000000'];
const url = new URL(process.env.DATABASE_URL_UNPOOLED);
assert.equal(url.hostname,'ep-wispy-star-ao9lwiw2.c-2.ap-southeast-1.aws.neon.tech');
assert.equal(url.pathname,'/neondb');
const options = {host:url.hostname, port:5432, username:decodeURIComponent(url.username), password:decodeURIComponent(url.password), database:'neondb'};
const db = new DataSource({type:'postgres',...options,ssl:{rejectUnauthorized:true},synchronize:false,logging:false,entities:[],migrations:[path.resolve('dist/database/migrations/*.js')],migrationsTransactionMode:'all',extra:{max:1,options:'-c lock_timeout=5000 -c statement_timeout=120000'}});
const root='C:/Users/user/Documents/Codex/TLCN-backups/neon-before-five-migrations-'+new Date().toISOString().replace(/[:.]/g,'-');
const quote=s=>"'"+s.replaceAll("'", "'\\''")+"'";
let locked=false;
try {
  await db.initialize();
  locked=(await db.query('SELECT pg_try_advisory_lock(179225, 5) AS locked'))[0].locked;
  assert.ok(locked,'Another migration runner holds the lock');
  const applied=await db.query('SELECT name FROM migrations ORDER BY timestamp');
  const appliedNames=new Set(applied.map(x=>x.name));
  const pending=db.migrations.map(x=>x.name||x.constructor.name).filter(x=>!appliedNames.has(x));
  assert.deepEqual([...pending].sort(),[...expected].sort(),'Pending migrations differ from authorized list');
  const snapshot=async()=>({counts:(await db.query('SELECT (SELECT count(*) FROM users)::int users,(SELECT count(*) FROM visits)::int visits,(SELECT count(*) FROM departments)::int departments,(SELECT count(*) FROM doctor_schedules)::int schedules,(SELECT count(*) FROM paraclinical_results)::int results'))[0],roomTypes:await db.query('SELECT "roomType"::text AS type,count(*)::int count FROM departments GROUP BY "roomType"'),roles:await db.query('SELECT role::text role,count(*)::int count FROM users GROUP BY role')});
  const before=await snapshot();
  // A repeatable snapshot pg_dump includes all user tables; no credentials in Docker arguments.
  mkdirSync(root,{recursive:true});
  const backup=path.join(root,'neondb-before.dump');
  const fd=openSync(backup,'wx',0o600);
  const shell=Object.entries({PGHOST:options.host,PGPORT:'5432',PGUSER:options.username,PGPASSWORD:options.password,PGDATABASE:options.database,PGSSLMODE:'verify-full',PGSSLROOTCERT:'system',PGCONNECT_TIMEOUT:'15'}).map(([k,v])=>'export '+k+'='+quote(v)).join('\n')+'\nexec pg_dump --no-password --format=custom\n';
  let dumped;
  try {dumped=spawnSync('docker',['run','--rm','-i','--entrypoint','sh','postgres:18-alpine','-s'],{input:shell,stdio:['pipe',fd,'pipe'],timeout:180000});}finally{closeSync(fd);}
  if(dumped.status!==0) console.error(String(dumped.stderr??dumped.error?.message??'').replaceAll(options.password,'<REDACTED>'));
  assert.equal(dumped.status,0,'Backup command failed; migrations NOT run');
  assert.ok(statSync(backup).size>1000,'Backup unexpectedly small');
  const archive=readFileSync(backup);
  const listing=spawnSync('docker',['run','--rm','-i','--entrypoint','pg_restore','postgres:18-alpine','--list'],{input:archive,maxBuffer:8*1024*1024,timeout:30000});
  assert.equal(listing.status,0,'Backup archive validation failed; migrations NOT run');
  assert.ok(listing.stdout.toString().includes('TABLE DATA public users'),'Backup lacks users data');
  const meta={targetDatabase:'neondb',before,pending,backup,backupBytes:archive.length,sha256:createHash('sha256').update(archive).digest('hex'),backupValidated:true,startedAt:new Date().toISOString()};
  writeFileSync(path.join(root,'verification.json'),JSON.stringify(meta,null,2));
  console.log(JSON.stringify({stage:'BACKUP_VERIFIED',backup,bytes:archive.length,pending,counts:before.counts}));
  const done=await db.runMigrations({transaction:'all'});
  assert.deepEqual(done.map(x=>x.name),expected);
  const after=await snapshot();
  const columns=await db.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND ((table_name='visits' AND column_name IN ('patient_declaration','nurse_declaration','triage_nurse_id')) OR (table_name='users' AND column_name='account_origin') OR (table_name='departments' AND column_name='archived_at'))");
  assert.equal(columns.length,5);
  const origins=await db.query('SELECT account_origin,count(*)::int count FROM users GROUP BY account_origin');
  const noncanonical=(await db.query("SELECT count(*)::int count FROM departments WHERE \"roomType\"::text NOT IN ('RECEPTION','TRIAGE','CONSULTATION','LABORATORY','EMERGENCY')"))[0].count;
  assert.equal(noncanonical,0);
  const preservedCounts=Object.keys(before.counts).every(k=>before.counts[k]===after.counts[k]);
  Object.assign(meta,{completedAt:new Date().toISOString(),applied:done.map(x=>x.name),after,columns,origins,preservedCounts,noncanonical});
  writeFileSync(path.join(root,'verification.json'),JSON.stringify(meta,null,2));
  console.log(JSON.stringify({stage:'MIGRATIONS_COMPLETE',applied:meta.applied,after,origins,preservedCounts,verification:path.join(root,'verification.json')}));
} catch(error) {
  console.error(JSON.stringify({stage:'STOPPED',code:error.code??error.name,reason:String(error.message).replaceAll(options.password,'<REDACTED>')}));
  process.exitCode=1;
} finally {
  if(db.isInitialized){if(locked)await db.query('SELECT pg_advisory_unlock(179225,5)');await db.destroy();}
}