import { assertClinicCapacity } from './clinic-capacity';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { AuditService } from '../common/audit.service';
import { MAX_QUEUE_CALL_ATTEMPTS } from '../common/constants/clinical.constants';
import { ApiConfigService } from '../config/api-config.service';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { NotificationService } from '../notification/notification.service';
import { Role } from '../user/enums/role.enum';
import { getBusinessTime } from './business-time';
import { clinicalConflict, clinicalForbidden } from './clinical-error';
import { RequeueVisitDto } from './dto/queue-action.dto';
import { TransferClinicDto } from './dto/transfer-clinic.dto';
import { QueueTicket } from './entities/queue-ticket.entity';
import { Visit } from './entities/visit.entity';
import { VisitStep } from './entities/visit-step.entity';
import { StepStatus } from './enums/step-status.enum';
import {
  QueueTicketKind,
  QueueTicketOperation,
  QueueTicketStatus,
} from './enums/queue-ticket.enum';
import { VisitStatus } from './enums/visit-status.enum';
import { QueueTicketService } from './queue-ticket.service';
import { compareReadyQueue } from './ready-queue';

@Injectable()
export class ClinicQueueService {
  constructor(
    @InjectRepository(DoctorSchedule)
    private readonly schedules: Repository<DoctorSchedule>,
    private readonly queue: QueueTicketService,
    private readonly config: ApiConfigService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
  ) {}

  async getDoctorRooms(doctorId: string) {
    await this.queue.expireDueTickets();
    const { businessDate, shiftType } = getBusinessTime(
      new Date(),
      this.config.queueIssuanceWindows,
    );
    const schedules = shiftType
      ? await this.schedules.find({
          where: { doctorId, shiftDate: new Date(businessDate), shiftType },
          relations: { department: true },
          order: { shiftType: 'ASC' },
        })
      : [];
    for (const schedule of schedules) {
      await this.queue.transaction((manager) =>
        this.assertDoctorAssignment(doctorId, schedule.departmentId, manager),
      );
    }
    const rooms = schedules.map((schedule) => ({
      code: schedule.department.code,
      name: schedule.department.name,
      shiftType: schedule.shiftType as string | null,
      acceptingNewPatients: true,
    }));
    const held = await this.schedules.manager.getRepository(Visit).find({
      where: { currentDoctorId: doctorId, status: VisitStatus.IN_EXAMINATION },
      relations: { currentDepartment: true },
    });
    for (const visit of held) {
      if (
        getBusinessTime(visit.createdAt, this.config.queueIssuanceWindows).businessDate !==
        businessDate
      )
        continue;
      if (
        visit.currentDepartment &&
        !rooms.some((room) => room.code === visit.currentDepartment!.code)
      ) {
        rooms.push({
          code: visit.currentDepartment.code,
          name: visit.currentDepartment.name,
          shiftType: null,
          acceptingNewPatients: false,
        });
      }
    }
    return rooms;
  }

  async getQueue(departmentCode: string, actor: { id: string; role: Role }) {
    await this.queue.expireDueTickets();
    const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
    const department = await this.schedules.manager
      .getRepository(Department)
      .findOne({ where: { code: departmentCode, isActive: true } });
    if (!department) {
      throw new NotFoundException(`Department with code ${departmentCode} not found`);
    }
    let acceptingNewPatients = true;
    if (actor.role === Role.DOCTOR) {
      try {
        await this.queue.transaction((manager) =>
          this.assertDoctorAssignment(actor.id, department.id, manager),
        );
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
        const held = await this.schedules.manager.getRepository(Visit).find({
          where: {
            currentDoctorId: actor.id,
            currentDepartmentId: department.id,
            status: VisitStatus.IN_EXAMINATION,
          },
        });
        if (
          !held.some(
            (visit) =>
              getBusinessTime(visit.createdAt, this.config.queueIssuanceWindows).businessDate ===
              businessDate,
          )
        )
          throw error;
        acceptingNewPatients = false;
      }
    }
    const tickets = acceptingNewPatients
      ? await this.schedules.manager.getRepository(QueueTicket).find({
          where: {
            kind: QueueTicketKind.CLINIC,
            scopeKey: departmentCode,
            businessDate,
            status: In([QueueTicketStatus.ACTIVE, QueueTicketStatus.PAUSED]),
          },
          relations: { visit: { patient: true, vital: true, currentDoctor: true } },
          order: { queuedAt: 'ASC' },
        })
      : [];
    const waitingQueue = tickets
      .filter((ticket) =>
        [
          VisitStatus.CLINIC_WAITING,
          VisitStatus.CLINIC_CALLED,
          VisitStatus.TEMPORARILY_ABSENT,
        ].includes(ticket.visit.status),
      )
      .map((ticket) => ({
        visitId: ticket.visit.id,
        hallTicketNumber: ticket.visit.hallTicketNumber,
        clinicTicketNumber: ticket.visit.clinicTicketNumber,
        patientName: ticket.visit.patient?.name ?? '—',
        chiefComplaint: ticket.visit.chiefComplaint,
        status: ticket.visit.status,
        returnReportedAt: ticket.visit.returnReportedAt,
        currentDoctor: ticket.visit.currentDoctor
          ? { id: ticket.visit.currentDoctor.id, name: ticket.visit.currentDoctor.name }
          : null,
        isPriority: ticket.visit.isPriority,
        priorityReason: ticket.visit.priorityReason,
        queuedAt: ticket.queuedAt,
        clinicArrivedAt: this.config.downstreamEta
          ? (ticket.visit.clinicArrivedAt ?? null)
          : undefined,
        callAttempts: ticket.callAttempts,
        vitals: ticket.visit.vital
          ? {
              bp: `${ticket.visit.vital.bloodPressureSystolic}/${ticket.visit.vital.bloodPressureDiastolic}`,
              hr: ticket.visit.vital.heartRate,
              temp: ticket.visit.vital.temperature,
              spo2: ticket.visit.vital.spo2,
              isRedFlag: ticket.visit.vital.isRedFlag,
            }
          : null,
      }));

    // Retrieve active in-consultation, paraclinical pending, and priority re-exam visits assigned to this department
    const inProgressVisits = await this.schedules.manager.getRepository(Visit).find({
      where: {
        currentDepartmentId: department.id,
        ...(actor.role === Role.DOCTOR ? { currentDoctorId: actor.id } : {}),
        status: In(
          acceptingNewPatients
            ? [
                VisitStatus.IN_EXAMINATION,
                VisitStatus.RE_EXAM_CALLING,
                VisitStatus.PARACLINICAL_PENDING,
              ]
            : [VisitStatus.IN_EXAMINATION],
        ),
      },
      relations: { patient: true, vital: true, currentDoctor: true },
      order: { updatedAt: 'DESC' },
    });

    const ownedVisits = acceptingNewPatients
      ? inProgressVisits
      : inProgressVisits.filter(
          (visit) =>
            getBusinessTime(visit.createdAt, this.config.queueIssuanceWindows).businessDate ===
            businessDate,
        );
    const activeVisitIds = ownedVisits.map((v) => v.id);
    let activeTickets: QueueTicket[] = [];
    if (activeVisitIds.length > 0) {
      activeTickets = await this.schedules.manager.getRepository(QueueTicket).find({
        where: {
          visitId: In(activeVisitIds),
          kind: QueueTicketKind.CLINIC,
        },
        order: { queuedAt: 'DESC' },
      });
    }
    const ticketByVisitId = new Map(activeTickets.map((t) => [t.visitId, t]));

    const inProgressQueue = ownedVisits.map((v) => {
      const ticket = ticketByVisitId.get(v.id);
      return {
        visitId: v.id,
        hallTicketNumber: v.hallTicketNumber,
        clinicTicketNumber: v.clinicTicketNumber,
        patientName: v.patient?.name ?? '—',
        chiefComplaint: v.chiefComplaint,
        status: v.status,
        returnReportedAt: v.returnReportedAt,
        currentDoctor: v.currentDoctor
          ? { id: v.currentDoctor.id, name: v.currentDoctor.name }
          : null,
        isPriority: v.isPriority,
        priorityReason: v.priorityReason,
        queuedAt: ticket?.queuedAt || v.updatedAt,
        clinicArrivedAt: undefined,
        callAttempts: ticket?.callAttempts || 0,
        vitals: v.vital
          ? {
              bp: `${v.vital.bloodPressureSystolic}/${v.vital.bloodPressureDiastolic}`,
              hr: v.vital.heartRate,
              temp: v.vital.temperature,
              spo2: v.vital.spo2,
              isRedFlag: v.vital.isRedFlag,
            }
          : null,
      };
    });

    const statusPriority: Record<string, number> = {
      [VisitStatus.IN_EXAMINATION]: 0,
      [VisitStatus.RE_EXAM_CALLING]: 1,
      [VisitStatus.CLINIC_CALLED]: 2,
      [VisitStatus.CLINIC_WAITING]: 3,
      [VisitStatus.PARACLINICAL_PENDING]: 4,
      [VisitStatus.TEMPORARILY_ABSENT]: 5,
    };

    const combinedQueue = [...inProgressQueue, ...waitingQueue].sort((a, b) => {
      const rankA = statusPriority[a.status] ?? 99;
      const rankB = statusPriority[b.status] ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      if (
        this.config.downstreamEta &&
        a.status === VisitStatus.CLINIC_WAITING &&
        b.status === VisitStatus.CLINIC_WAITING
      ) {
        return compareReadyQueue(
          { ...a, readyAt: a.clinicArrivedAt },
          { ...b, readyAt: b.clinicArrivedAt },
        );
      }
      if (b.isPriority !== a.isPriority) return Number(b.isPriority) - Number(a.isPriority);
      return new Date(a.queuedAt).getTime() - new Date(b.queuedAt).getTime();
    });

    return {
      departmentCode: department.code,
      departmentName: department.name,
      queueLength: combinedQueue.length,
      acceptingNewPatients,
      queue: combinedQueue,
    };
  }

  private async assertDoctorAssignment(
    doctorId: string,
    departmentId: string | undefined,
    manager: EntityManager,
  ) {
    if (!departmentId) {
      throw clinicalForbidden('ROOM_ACCESS_DENIED', 'Visit is not assigned to a clinic room.');
    }
    const { businessDate, shiftType } = getBusinessTime(
      new Date(),
      this.config.queueIssuanceWindows,
    );
    if (!shiftType) throw clinicalForbidden('ROOM_ACCESS_DENIED', 'No active doctor shift.');
    const schedules = await manager.getRepository(DoctorSchedule).find({
      where: { departmentId, shiftDate: new Date(businessDate), shiftType },
    });
    if (schedules.length > 1)
      throw clinicalConflict(
        'ROOM_SCHEDULE_CONFLICT',
        'Room has overlapping doctor schedules. Resolve the schedule before examining patients.',
      );
    if (schedules.length !== 1 || schedules[0].doctorId !== doctorId) {
      throw clinicalForbidden('ROOM_ACCESS_DENIED', 'Doctor is not assigned to this clinic room.');
    }
  }

  private async assertRoomAvailable(manager: EntityManager, departmentId: string, visitId: string) {
    await manager
      .getRepository(Department)
      .createQueryBuilder('room')
      .setLock('pessimistic_write')
      .where('room.id = :departmentId', { departmentId })
      .getOne();
    const occupied = await manager
      .getRepository(Visit)
      .createQueryBuilder('visit')
      .where('visit.current_department_id = :departmentId', { departmentId })
      .andWhere('visit.status = :status', { status: VisitStatus.IN_EXAMINATION })
      .andWhere('visit.id <> :visitId', { visitId })
      .getCount();
    if (occupied)
      throw clinicalConflict(
        'ROOM_BUSY',
        'Finish the current examination before calling or receiving another patient.',
      );
  }

  async callPatient(id: string, doctorId: string) {
    return this.queue.transaction(async (manager) => {
      await this.queue.expireDueTickets(new Date(), manager);
      const visit = await this.queue.lockVisit(manager, id);
      if (![VisitStatus.CLINIC_WAITING, VisitStatus.CLINIC_CALLED].includes(visit.status)) {
        throw clinicalConflict('VISIT_STATE_CONFLICT', 'Only a waiting patient can be called.');
      }
      await this.assertDoctorAssignment(doctorId, visit.currentDepartmentId, manager);
      await this.assertRoomAvailable(manager, visit.currentDepartmentId!, visit.id);
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.CLINIC, manager);
      if (!ticket || ticket.status !== QueueTicketStatus.ACTIVE) {
        throw clinicalConflict('TICKET_EXPIRED', 'Visit has no active clinic ticket.');
      }
      if (visit.status === VisitStatus.CLINIC_CALLED && visit.currentDoctorId !== doctorId)
        throw clinicalForbidden(
          'ROOM_ACCESS_DENIED',
          'Only the calling doctor may recall this patient.',
        );
      if (this.config.downstreamEta && visit.status === VisitStatus.CLINIC_WAITING) {
        const roomTickets = await manager.getRepository(QueueTicket).find({
          where: {
            kind: QueueTicketKind.CLINIC,
            scopeKey: ticket.scopeKey,
            businessDate: ticket.businessDate,
            status: QueueTicketStatus.ACTIVE,
          },
          relations: { visit: true },
        });
        if (roomTickets.some((entry) => entry.visit.status === VisitStatus.CLINIC_CALLED)) {
          throw clinicalConflict('ROOM_BUSY', 'A patient has already been called to this room.');
        }
        const next = roomTickets
          .filter(
            (entry) =>
              entry.visit.status === VisitStatus.CLINIC_WAITING && entry.visit.clinicArrivedAt,
          )
          .sort((a, b) =>
            compareReadyQueue(
              {
                visitId: a.visitId,
                isPriority: a.visit.isPriority,
                readyAt: a.visit.clinicArrivedAt,
              },
              {
                visitId: b.visitId,
                isPriority: b.visit.isPriority,
                readyAt: b.visit.clinicArrivedAt,
              },
            ),
          )[0];
        if (next?.visitId !== id) {
          throw clinicalConflict(
            'VISIT_STATE_CONFLICT',
            'Call the next eligible patient who has arrived.',
          );
        }
      }
      if (ticket.callAttempts === 0) visit.returnReportedAt = null;
      ticket.callAttempts += 1;
      ticket.lastCalledAt = new Date();
      const absent = ticket.callAttempts >= MAX_QUEUE_CALL_ATTEMPTS;
      ticket.status = absent ? QueueTicketStatus.PAUSED : QueueTicketStatus.ACTIVE;
      visit.status = absent ? VisitStatus.TEMPORARILY_ABSENT : VisitStatus.CLINIC_CALLED;
      visit.currentDoctorId = doctorId;
      await manager.getRepository(QueueTicket).save(ticket);
      await manager.getRepository(Visit).save(visit);
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: visit.id,
          eventKey: `${ticket.id}:${ticket.queuedAt?.toISOString()}:${ticket.callAttempts}`,
          type: absent ? 'TEMPORARILY_ABSENT' : 'PATIENT_CALLED',
          title: absent ? 'Tạm vắng' : 'Đến lượt khám',
          message: absent
            ? `Bạn đã vắng mặt sau ${ticket.callAttempts} lần gọi. Khi quay lại, hãy báo có mặt trên trang chủ.`
            : `Mời số ${visit.clinicTicketNumber} vào phòng khám.`,
        },
        manager,
      );
      await this.audit.log(
        {
          action: 'CALL_PATIENT',
          actorId: doctorId,
          actorRole: Role.DOCTOR,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { status: visit.status },
        },
        manager,
      );
      return {
        visitId: id,
        status: visit.status,
        currentDoctorId: doctorId,
        callAttempts: ticket.callAttempts,
      };
    });
  }

  async startExamination(id: string, doctorId: string) {
    return this.queue.transaction(async (manager) => {
      await this.queue.expireDueTickets(new Date(), manager);
      const visit = await this.queue.lockVisit(manager, id);
      if (![VisitStatus.CLINIC_CALLED, VisitStatus.RE_EXAM_CALLING].includes(visit.status)) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Call the patient before starting examination.',
        );
      }
      await this.assertDoctorAssignment(doctorId, visit.currentDepartmentId, manager);
      await this.assertRoomAvailable(manager, visit.currentDepartmentId!, visit.id);
      if (visit.currentDoctorId !== doctorId) {
        throw clinicalForbidden(
          'ROOM_ACCESS_DENIED',
          'Only the doctor who called or examined this visit may receive it.',
        );
      }
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.CLINIC, manager);
      if (ticket) {
        ticket.status = QueueTicketStatus.COMPLETED;
        await manager.getRepository(QueueTicket).save(ticket);
      }
      if (visit.status === VisitStatus.RE_EXAM_CALLING) {
        await manager
          .getRepository(VisitStep)
          .update(
            { visitId: id, isReExam: true, status: In([StepStatus.PENDING, StepStatus.WAITING]) },
            { status: StepStatus.IN_PROGRESS },
          );
      }
      visit.status = VisitStatus.IN_EXAMINATION;
      visit.clinicStartedAt = new Date();
      visit.clinicArrivedAt ??= visit.clinicStartedAt;
      visit.currentDoctorId = doctorId;
      await manager.getRepository(Visit).save(visit);
      await this.audit.log(
        {
          action: 'START_EXAMINATION',
          actorId: doctorId,
          actorRole: Role.DOCTOR,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { status: visit.status },
        },
        manager,
      );
      return { visitId: id, status: visit.status, currentDoctorId: doctorId };
    });
  }

  async reportPatientReturn(id: string, patientId: string) {
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      if (visit.patientId !== patientId)
        throw clinicalForbidden('ROOM_ACCESS_DENIED', 'Patients may only report their own return.');
      if (visit.status !== VisitStatus.TEMPORARILY_ABSENT)
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only a temporarily absent patient can report returning.',
        );
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.CLINIC, manager);
      if (!ticket || ticket.status !== QueueTicketStatus.PAUSED)
        throw clinicalConflict('TICKET_EXPIRED', 'A valid paused clinic ticket is required.');
      if (!visit.returnReportedAt) {
        visit.returnReportedAt = new Date();
        await manager.getRepository(Visit).save(visit);
        const { businessDate, shiftType } = getBusinessTime(
          new Date(),
          this.config.queueIssuanceWindows,
        );
        const schedule =
          shiftType && visit.currentDepartmentId
            ? await manager.getRepository(DoctorSchedule).findOne({
                where: {
                  departmentId: visit.currentDepartmentId,
                  shiftDate: new Date(businessDate),
                  shiftType,
                },
              })
            : null;
        const doctorId = schedule?.doctorId || visit.currentDoctorId;
        if (doctorId)
          await this.notifications.create(
            {
              userId: doctorId,
              visitId: id,
              type: 'PATIENT_RETURN_REPORTED',
              eventKey: visit.returnReportedAt.toISOString(),
              title: 'Người bệnh báo đã quay lại',
              message:
                'Số ' +
                visit.clinicTicketNumber +
                ' đã báo có mặt tại phòng khám. Vui lòng kiểm tra và xếp lại hàng.',
              metadata: { returnReportedAt: visit.returnReportedAt },
            },
            manager,
          );
        await this.audit.log(
          {
            action: 'REPORT_PATIENT_RETURN',
            actorId: patientId,
            actorRole: Role.PATIENT,
            targetEntityType: 'Visit',
            targetEntityId: id,
            metadata: { returnReportedAt: visit.returnReportedAt },
          },
          manager,
        );
      }
      return { visitId: id, status: visit.status, returnReportedAt: visit.returnReportedAt };
    });
  }

  async requeueVisit(id: string, dto: RequeueVisitDto, actor: { id: string; role: Role }) {
    return this.queue.transaction(async (manager) => {
      await this.queue.expireDueTickets(new Date(), manager);
      const visit = await this.queue.lockVisit(manager, id);
      if (actor.role === Role.DOCTOR) {
        await this.assertDoctorAssignment(actor.id, visit.currentDepartmentId, manager);
      }
      if (visit.status !== VisitStatus.TEMPORARILY_ABSENT) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only a temporarily absent visit can be requeued.',
        );
      }
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.CLINIC, manager);
      if (!ticket || ticket.status !== QueueTicketStatus.PAUSED) {
        throw clinicalConflict('TICKET_EXPIRED', 'Paused clinic ticket not found.');
      }
      ticket.status = QueueTicketStatus.ACTIVE;
      ticket.callAttempts = 0;
      ticket.queuedAt = new Date();
      visit.status = VisitStatus.CLINIC_WAITING;
      visit.clinicArrivedAt = null;
      visit.clinicStartedAt = null;
      visit.returnReportedAt = null;
      await manager.getRepository(QueueTicket).save(ticket);
      await manager.getRepository(Visit).save(visit);
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: id,
          type: 'VISIT_REQUEUED',
          eventKey: `${ticket.id}:${ticket.queuedAt.toISOString()}`,
          title: 'Đã đưa lại vào hàng đợi',
          message: `Số ${visit.clinicTicketNumber} đã được đưa về cuối hàng đợi.`,
          metadata: { reason: dto.reason },
        },
        manager,
      );
      await this.audit.log(
        {
          action: 'REQUEUE_VISIT',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { reason: dto.reason },
        },
        manager,
      );
      return { visitId: id, status: visit.status, clinicTicketNumber: visit.clinicTicketNumber };
    });
  }

  async transferClinic(
    id: string,
    dto: TransferClinicDto,
    actor: { id: string; role: Role },
    idempotencyHeader?: string,
  ) {
    const idempotencyKey = this.queue.requireIdempotencyKey(idempotencyHeader);
    const { businessDate, expiresAt } = this.queue.requireIssuanceWindow();
    const operation = QueueTicketOperation.CLINIC_TRANSFER;
    const fingerprint = this.queue.fingerprint({
      actorId: actor.id,
      operation,
      visitId: id,
      targetDepartmentCode: dto.targetDepartmentCode,
      transferReason: dto.transferReason,
    });
    return this.queue.runIdempotent(
      idempotencyKey,
      { actor, operation, fingerprint, visitId: id },
      async (manager) => {
        const visit = await this.queue.lockVisit(manager, id);
        if (visit.status !== VisitStatus.IN_EXAMINATION) {
          throw clinicalConflict(
            'VISIT_STATE_CONFLICT',
            'Only the examining doctor may transfer this visit.',
          );
        }
        await this.assertDoctorAssignment(actor.id, visit.currentDepartmentId, manager);
        const target = await manager.getRepository(Department).findOne({
          where: { code: dto.targetDepartmentCode },
          lock: { mode: 'pessimistic_write' },
        });
        if (!target)
          throw new NotFoundException(`Target clinic ${dto.targetDepartmentCode} not found`);
        const capacity = await assertClinicCapacity(manager, target, businessDate, id);
        const sequence = await this.queue.nextSequence(
          manager,
          QueueTicketKind.CLINIC,
          target.code,
          businessDate,
        );
        const displayNumber = this.queue.displayNumber(
          QueueTicketKind.CLINIC,
          target.code,
          sequence,
        );
        const ticketRepo = manager.getRepository(QueueTicket);
        const ticket = await ticketRepo.save(
          ticketRepo.create({
            visitId: id,
            kind: QueueTicketKind.CLINIC,
            scopeKey: target.code,
            businessDate,
            sequence,
            displayNumber,
            status: QueueTicketStatus.ACTIVE,
            issuedById: actor.id,
            reissueReason: dto.transferReason,
            idempotencyKey,
            operation,
            requestFingerprint: fingerprint,
            createdAt: capacity.admittedAt,
            queuedAt: capacity.admittedAt,
            expiresAt,
          }),
        );
        Object.assign(visit, {
          currentDepartmentId: target.id,
          currentDoctorId: null,
          clinicTicketNumber: displayNumber,
          status: VisitStatus.CLINIC_WAITING,
          clinicArrivedAt: null,
          clinicStartedAt: null,
          isPriority: true,
          priorityReason: `Transferred: ${dto.transferReason}`,
        });
        await manager.getRepository(Visit).save(visit);
        await this.notifications.create(
          {
            userId: visit.patientId,
            visitId: id,
            type: 'CLINIC_TRANSFERRED',
            eventKey: ticket.id,
            title: 'Đã chuyển phòng khám',
            message: `${target.name}: số khám ${displayNumber}.`,
          },
          manager,
        );
        await this.audit.log(
          {
            action: 'TRANSFER_CLINIC',
            actorId: actor.id,
            actorRole: actor.role,
            targetEntityType: 'Visit',
            targetEntityId: id,
            metadata: { targetDepartmentCode: target.code, reason: dto.transferReason },
          },
          manager,
        );
        return { ...this.queue.ticketResponse(visit, ticket), targetDepartmentName: target.name };
      },
    );
  }
}
