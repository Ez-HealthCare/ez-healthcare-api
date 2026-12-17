import 'reflect-metadata';
import { Specialty } from '../database/entities/profile.entity';
import { expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { Department } from './entities/department.entity';
import { CreateDepartmentDto } from '../admin/dto/create-department.dto';
import { UpdateDepartmentDto } from '../admin/dto/update-department.dto';
import { VisitService } from '../visit/visit.service';
import { Role } from '../user/enums/role.enum';

it('accepts ground floor 0, trims required text and persists known Vietnamese names', async () => {
  const dto = plainToInstance(CreateDepartmentDto, {
    code: ' P.555 ',
    name: ' General Internal Medicine Clinic ',
    roomType: 'CONSULTATION',
    floor: 0,
    avgServiceTimeMin: 1,
    maxQuotaPerSlot: 1,
  });
  expect(await validate(dto)).toEqual([]);
  expect(dto.code).toBe('P.555');
  expect(dto.name).toBe('Phòng khám Nội tổng quát');
});
it.each([
  { name: '   ' },
  { name: null },
  { floor: -1 },
  { floor: 21 },
  { floor: 0.5 },
  { floor: null },
  { avgServiceTimeMin: 0 },
  { maxQuotaPerSlot: 0 },
  { isActive: null },
])('rejects invalid department updates %j', async (input) => {
  expect((await validate(plainToInstance(UpdateDepartmentDto, input))).length).toBeGreaterThan(0);
});
it('allows partial updates while preserving custom room names', async () => {
  expect(await validate(plainToInstance(UpdateDepartmentDto, {}))).toEqual([]);
  expect(plainToInstance(UpdateDepartmentDto, { name: ' Phòng khám chuyên biệt ' }).name).toBe(
    'Phòng khám chuyên biệt',
  );
});
it('keeps UNIQUE code, omits redundant index, and matches floor/check metadata', async () => {
  const ds = new DataSource({
    type: 'postgres',
    database: 'metadata_only',
    entities: [Department, Specialty],
    synchronize: false,
  });
  await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
  const metadata = ds.getMetadata(Department);
  expect(metadata.columns.find((c) => c.propertyName === 'floor')?.default).toBe(0);
  expect(
    metadata.uniques.some((key) => key.columns.map((c) => c.propertyName).join(',') === 'code'),
  ).toBe(true);
  expect(metadata.indices.some((index) => index.name === 'idx_departments_code')).toBe(false);
  expect(metadata.checks.map((check) => check.name)).toEqual(
    expect.arrayContaining([
      'ck_departments_code_present',
      'ck_departments_name_present',
      'ck_departments_floor_range',
      'ck_departments_service_positive',
      'ck_departments_quota_positive',
      'department_archive_inactive',
    ]),
  );
});
it('does not reinterpret floor 0 as floor 1 when calculating route cost', async () => {
  const service = {
    dataSource: { getRepository: () => ({ findOne: async () => null }) },
    visits: {
      findOne: async () => ({
        id: 'visit',
        patientId: 'patient',
        currentDepartment: { floor: 0 },
        steps: [
          { id: 'same', sequenceOrder: 1, department: { floor: 0, avgServiceTimeMin: 10 } },
          { id: 'up', sequenceOrder: 2, department: { floor: 1, avgServiceTimeMin: 10 } },
        ],
      }),
    },
  } as unknown as VisitService;
  const route = await VisitService.prototype.getRoute.call(
    service,
    'visit',
    'patient',
    Role.PATIENT,
  );
  expect(route.currentFloor).toBe(0);
  expect(route.routeStations[0].heuristicCost).toBe(14);
  expect(route.routeStations[1].heuristicCost).toBe(14.3);
});
