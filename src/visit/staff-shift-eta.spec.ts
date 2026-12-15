import 'reflect-metadata';
import { afterEach, expect, it, jest } from '@jest/globals';
import { ReceptionService } from './reception.service';
import { VisitStatus } from './enums/visit-status.enum';

afterEach(() => jest.useRealTimers());

it.each([
  ['11:25', '11:20', null],
  ['16:55', '16:50', null],
  ['14:10', '14:05', '14:20'],
])(
  'clinic ETA at %s is bounded by the staff shift, not all-day ticket issuance',
  async (clock, started, expected) => {
    jest.useFakeTimers({ now: new Date(`2026-12-03T${clock}:00+07:00`) });
    const visit = {
      id: 'waiting',
      status: VisitStatus.CLINIC_WAITING,
      currentDepartmentId: 'room',
      clinicArrivedAt: new Date('2026-12-03T07:00:00+07:00'),
    };
    const tickets = { find: async () => [{ visit }] };
    const visits = {
      manager: {
        getRepository: () => ({
          findOne: async () => ({
            doctorId: 'doctor',
            doctor: { isActive: true },
            department: { code: 'P.102', isActive: true },
            slotDurationMin: 15,
          }),
        }),
      },
      find: async () => [
        { currentDoctorId: 'doctor', clinicStartedAt: new Date(`2026-12-03T${started}:00+07:00`) },
      ],
    };
    const service = new ReceptionService(
      tickets as any,
      visits as any,
      {} as any,
      {
        downstreamEta: { triageCounters: 1, triageMinutes: 7 },
        queueIssuanceWindows: [{ start: '00:00', end: '24:00' }],
      } as any,
      {} as any,
      {} as any,
    );
    const result = await (service as any).getStageEta(visit, '2026-12-03');
    expect(result.estimatedStartAt).toEqual(
      expected ? new Date(`2026-12-03T${expected}:00+07:00`) : null,
    );
  },
);
