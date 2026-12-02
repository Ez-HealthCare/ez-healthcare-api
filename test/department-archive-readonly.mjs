// Read-only controller + Next BFF integration against explicitly verified local DB.
import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Test } from '@nestjs/testing';
import ds from '../dist/database/data-source.js';
import { Department } from '../dist/department/entities/department.entity.js';
import { AdminService } from '../dist/admin/admin.service.js';
import { AdminController } from '../dist/admin/admin.controller.js';
import { JwtAuthGuard } from '../dist/auth/guards/jwt-auth.guard.js';
assert.equal(ds.options.database,'tlcn_api_db');assert.equal(Number(ds.options.port),5432);
assert.ok(['localhost','127.0.0.1'].includes(ds.options.host));
ds.setOptions({logging:false});
let app,web;
try {
 await ds.initialize();
 const service={listDepartments:(archived)=>AdminService.prototype.listDepartments.call({departmentRepository:ds.getRepository(Department)},archived)};
 const module=await Test.createTestingModule({controllers:[AdminController],providers:[{provide:AdminService,useValue:service}]}).overrideGuard(JwtAuthGuard).useValue({canActivate:context=>{const req=context.switchToHttp().getRequest();if(!req.headers.cookie?.includes('ez_access=fixture'))return false;req.user={role:'ADMIN'};return true;}}).compile();
 app=module.createNestApplication({logger:false});app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1');
 const api=await app.getUrl();
 const root=fileURLToPath(new URL('../../ez-healthcare-dashboard/',import.meta.url));
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','14572'],{cwd:root,env:{...process.env,API_URL:api+'/api'},stdio:'ignore',windowsHide:true});
 const base='http://127.0.0.1:14572/api/clinical/admin/departments';
 let response;
 for(let i=0;i<60;i++){try{response=await fetch(base+'?archived=true',{headers:{Cookie:'ez_access=fixture'}});if(response.status===200)break;}catch{}await new Promise(r=>setTimeout(r,250));}
 assert.equal(response?.status,200);
 const archived=await response.json();assert.ok(archived.every(room=>room.archivedAt && !room.isActive));
 const managedResponse=await fetch(base,{headers:{Cookie:'ez_access=fixture'}});assert.equal(managedResponse.status,200);const managed=await managedResponse.json();assert.ok(managed.every(room=>!room.archivedAt));
 const sql=await ds.query('SELECT id,code,archived_at FROM departments WHERE archived_at IS NOT NULL ORDER BY code');
 assert.deepEqual(archived.map(r=>r.code).sort(),sql.map(r=>r.code).sort());
 for(const room of archived) assert.equal(new Date(room.archivedAt).toISOString(),sql.find(r=>r.id===room.id).archived_at.toISOString());
 assert.ok(!managed.some(m=>archived.some(a=>a.id===m.id)));
 const invalid=await fetch(base+'?archived=wrong',{headers:{Cookie:'ez_access=fixture'}});assert.equal(invalid.status,400);
 console.log(JSON.stringify({ok:true,pipeline:'Next BFF -> real Nest controller -> service -> local DB (read only)',archived:archived.map(r=>({code:r.code,archivedAt:r.archivedAt})),managedCount:managed.length}));
}finally{web?.kill();await app?.close();if(ds.isInitialized)await ds.destroy();}
