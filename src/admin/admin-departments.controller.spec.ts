import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

describe('Admin department HTTP query contract', () => {
  let app: INestApplication;
  let base: string;
  const managed = { id: 'active', code: 'P.001', isActive: true, archivedAt: null };
  const archived = {
    id: 'archived',
    code: 'P.102',
    isActive: false,
    archivedAt: '2026-11-26T12:57:12.857Z',
  };
  const service = {
    listDepartments: jest
      .fn<any>()
      .mockImplementation(async (archive: boolean) => (archive ? [archived] : [managed])),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [{ provide: AdminService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = {
            role: context.switchToHttp().getRequest().headers['x-test-role'] || 'ADMIN',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
  });
  it('forwards archived=true from HTTP to the service and includes its timestamp', async () => {
    const response = await fetch(base + '/admin/departments?archived=true');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([archived]);
    expect(service.listDepartments).toHaveBeenLastCalledWith(true);
  });
  it.each(['', '?archived=false'])('keeps managed catalog for %s', async (query) => {
    const response = await fetch(base + '/admin/departments' + query);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([managed]);
    expect(service.listDepartments).toHaveBeenLastCalledWith(false);
  });
  it('rejects invalid query flags rather than silently showing the wrong list', async () => {
    const response = await fetch(base + '/admin/departments?archived=wrong');
    expect(response.status).toBe(400);
  });
  it('keeps archived data restricted to Admin', async () => {
    const response = await fetch(base + '/admin/departments?archived=true', {
      headers: { 'x-test-role': 'PATIENT' },
    });
    expect(response.status).toBe(403);
  });
});
