import { PatientProfile } from '../database/entities/profile.entity';
import {
  activeTriageShifts,
  claimTriagePoint,
  assertTriageOwner,
} from '../service-point/triage-point-policy';
import { toSymptomDeclaration } from './symptom-workflow';
import { reviewClinicalSnapshot } from './clinical-snapshot';
import { assertClinicCapacity } from './clinic-capacity';
import { assertNurseVisitToday, isNurseVisitToday, nurseDayBounds } from './nurse-day';
import { hasCompleteVitals, isIntakeReady } from './intake-readiness';
import { TriageRule } from '../triage/entities/triage-rule.entity';
import { assertKeywordReview, recommendVisitSymptoms } from './keyword-review';
import { assertAssignmentReason, validateDeclaration } from './symptom-workflow';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, IsNull, Repository, Raw } from 'typeorm';
import { AuditService } from '../common/audit.service';
import { ELDERLY_PRIORITY_AGE, VN_OFFSET_MS } from '../common/constants/clinical.constants';
import { ApiConfigService } from '../config/api-config.service';
import { User } from '../database/entities/user.entity';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { RoomType } from '../department/enums/room-type.enum';
import { NotificationService } from '../notification/notification.service';
import { Role } from '../user/enums/role.enum';
import { getBusinessTime } from './business-time';
import { clinicalConflict, clinicalForbidden } from './clinical-error';
import { AssignClinicDto } from './dto/assign-clinic.dto';
import { RecordIntakeDto } from './dto/record-intake.dto';
import { ReceptionRecordsQueryDto } from './dto/reception-records-query.dto';
import { RejectVerificationDto, VerifyVisitDto } from './dto/verify-visit.dto';
import { PauseHallTicketDto } from './dto/queue-action.dto';
import { ReceptionDeskShift } from './entities/reception-desk-shift.entity';
import { QueueTicket } from './entities/queue-ticket.entity';
import { VisitVital } from './entities/visit-vital.entity';
import { Visit } from './entities/visit.entity';
import {
  QueueTicketKind,
  QueueTicketOperation,
  QueueTicketStatus,
} from './enums/queue-ticket.enum';
import { VisitStatus } from './enums/visit-status.enum';
import { QueueTicketService } from './queue-ticket.service';
import { ageOnDate } from './hall-priority';
import { estimateReceptionStart } from './reception-eta';
import { ReceptionEtaForecast } from './entities/reception-eta-forecast.entity';
import { refreshReceptionEtaHistory } from './reception-eta-history';
import { compareReadyQueue } from './ready-queue';
import { assertTransition } from './visit-state-machine';

type Actor = { id: string; role: Role };

@Injectable()
export class ReceptionService {
  constructor(
    @InjectRepository(QueueTicket)
    private readonly tickets: Repository<QueueTicket>,
    @InjectRepository(Visit)
    private readonly visits: Repository<Visit>,
    private readonly queue: QueueTicketService,
    private readonly config: ApiConfigService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
  ) {}

  private receptionTransaction<T>(operation: (manager: EntityManager) => Promise<T>) {
    return this.queue.transaction(async (manager) => {
      if (this.config.receptionDeskShiftsEnabled) {
        await manager.query("SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))");
      }
      const result = await operation(manager);
      await refreshReceptionEtaHistory(manager, this.config);
      return result;
    });
  }

  private async currentDesk(manager: EntityManager, receptionistId: string) {
    const { businessDate, shiftType } = getBusinessTime(
      new Date(),
      this.config.queueIssuanceWindows,
    );
    if (!shiftType) return null;
    return manager
      .getRepository(ReceptionDeskShift)
      .findOneBy({ shiftDate: businessDate, shiftType, receptionistId });
  }

  private async requireDesk(manager: EntityManager, receptionistId: string) {
    const desk = await this.currentDesk(manager, receptionistId);
    if (!desk) {
      throw clinicalForbidden(
        'RECEPTION_DESK_ACCESS_DENIED',
        'Bạn chưa được phân quầy trong ca hiện tại.',
      );
    }
    const [point] = await manager.query(
      "SELECT id FROM service_points WHERE kind='RECEPTION' AND code=$1 AND status='ACTIVE'",
      [desk.deskCode],
    );
    if (!point)
      throw clinicalForbidden('RECEPTION_DESK_ACCESS_DENIED', 'Quầy đã tạm dừng hoặc lưu trữ.');
    return desk;
  }

  private async heldTicket(manager: EntityManager, deskCode: string) {
    const now = new Date();
    const { businessDate } = getBusinessTime(now, this.config.queueIssuanceWindows);
    return manager.getRepository(QueueTicket).findOneBy({
      kind: QueueTicketKind.HALL,
      status: QueueTicketStatus.CALLED,
      receptionDeskCode: deskCode,
      expiresAt: Raw(
        (alias) =>
          `(${alias} > :now OR (verification_started_at IS NOT NULL AND reception_released_at IS NULL AND business_date = :businessDate))`,
        { now, businessDate },
      ),
    });
  }

  private async requireFreeDesk(manager: EntityManager, desk: ReceptionDeskShift) {
    if (await this.heldTicket(manager, desk.deskCode)) {
      throw clinicalConflict('RECEPTION_DESK_BUSY', 'Quầy đang giữ một lượt tiếp nhận.');
    }
  }

  async getReceptionDesk(receptionistId: string) {
    const manager = this.tickets.manager;
    const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
    let desk = await this.currentDesk(manager, receptionistId);
    if (!desk) {
      const [held] = await manager.query(
        `SELECT s.id FROM reception_desk_shifts s JOIN queue_tickets t ON t.reception_desk_shift_id=s.id WHERE s.receptionist_id=$1 AND t.business_date=$2 AND t.status='CALLED' AND t.reception_released_at IS NULL ORDER BY s.shift_ends_at DESC LIMIT 1`,
        [receptionistId, businessDate],
      );
      if (held) desk = await manager.getRepository(ReceptionDeskShift).findOneBy({ id: held.id });
    }
    if (!desk) return null;
    const [point] = await manager.query(
      "SELECT name,location FROM service_points WHERE kind='RECEPTION' AND code=$1",
      [desk.deskCode],
    );
    const held = await this.heldTicket(manager, desk.deskCode);
    return {
      code: desk.deskCode,
      name: point?.name ?? 'Quầy tiếp đón ' + desk.deskCode,
      location: point?.location ?? '',
      shiftDate: desk.shiftDate,
      shiftStartsAt: desk.shiftStartsAt,
      shiftEndsAt: desk.shiftEndsAt,
      inShift: desk.shiftStartsAt <= new Date() && desk.shiftEndsAt > new Date(),
      shiftType: desk.shiftType,
      acceptingCalls: desk.acceptingCalls,
      workflowEnabled: this.config.receptionDeskShiftsEnabled,
      occupied: !!held,
      currentVisitId: held?.receptionDeskShiftId === desk.id ? held.visitId : null,
    };
  }

  async setReceptionDeskAvailability(actor: Actor, acceptingCalls: boolean) {
    if (!this.config.receptionDeskShiftsEnabled) throw new NotFoundException();
    return this.receptionTransaction(async (manager) => {
      const desk = await this.requireDesk(manager, actor.id);
      if (desk.acceptingCalls !== acceptingCalls) {
        desk.acceptingCalls = acceptingCalls;
        await manager.getRepository(ReceptionDeskShift).save(desk);
        await this.audit.log(
          {
            action: acceptingCalls ? 'RESUME_RECEPTION_DESK' : 'PAUSE_RECEPTION_DESK',
            actorId: actor.id,
            actorRole: actor.role,
            targetEntityType: 'ReceptionDeskShift',
            targetEntityId: desk.id,
            metadata: { deskCode: desk.deskCode },
          },
          manager,
        );
      }
      return { code: desk.deskCode, acceptingCalls };
    });
  }

  private async assertDeskOwnsTicket(manager: EntityManager, ticket: QueueTicket, actor: Actor) {
    const shift = ticket.receptionDeskShiftId
      ? await manager
          .getRepository(ReceptionDeskShift)
          .findOneBy({ id: ticket.receptionDeskShiftId })
      : null;
    if (!shift || shift.receptionistId !== actor.id) {
      throw clinicalForbidden(
        'RECEPTION_DESK_ACCESS_DENIED',
        'Lượt tiếp nhận chưa được gắn với quầy của bạn.',
      );
    }
  }

  async startVerification(id: string, actor: Actor) {
    if (!this.config.receptionDeskShiftsEnabled) throw new NotFoundException();
    return this.receptionTransaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.HALL, manager);
      if (
        visit.status !== VisitStatus.HALL_WAITING ||
        ticket?.status !== QueueTicketStatus.CALLED
      ) {
        throw clinicalConflict('VISIT_STATE_CONFLICT', 'Chỉ bắt đầu xác minh lượt đã được gọi.');
      }
      if (!ticket.receptionDeskShiftId) {
        const desk = await this.requireDesk(manager, actor.id);
        if (!desk.acceptingCalls) {
          throw clinicalConflict('RECEPTION_DESK_PAUSED', 'Hãy mở lại quầy trước khi nhận lượt.');
        }
        await this.requireFreeDesk(manager, desk);
        ticket.receptionDeskShiftId = desk.id;
        ticket.receptionDeskCode = desk.deskCode;
      } else {
        await this.assertDeskOwnsTicket(manager, ticket, actor);
      }
      if (!ticket.verificationStartedAt) {
        ticket.verificationStartedAt = new Date();
        await manager.getRepository(QueueTicket).save(ticket);
        if (this.config.receptionEta) {
          await manager
            .getRepository(ReceptionEtaForecast)
            .update(
              { ticketId: ticket.id, queuedAt: ticket.queuedAt, actualStartedAt: IsNull() },
              { actualStartedAt: ticket.verificationStartedAt },
            );
        }
        await this.audit.log(
          {
            action: 'START_RECEPTION_VERIFICATION',
            actorId: actor.id,
            actorRole: actor.role,
            targetEntityType: 'Visit',
            targetEntityId: id,
            metadata: {
              ticketId: ticket.id,
              deskCode: ticket.receptionDeskCode,
              startedAt: ticket.verificationStartedAt,
            },
          },
          manager,
        );
      }
      return { visitId: id, ...this.receptionTicketDetails(ticket) };
    });
  }

  private receptionTicketDetails(ticket?: QueueTicket) {
    return {
      receptionDeskCode: ticket?.receptionDeskCode ?? null,
      verificationStartedAt: ticket?.verificationStartedAt ?? null,
      receptionReleasedAt: ticket?.receptionReleasedAt ?? null,
    };
  }

  private async completeDeskVerification(
    manager: EntityManager,
    ticket: QueueTicket,
    actor: Actor,
  ) {
    if (!this.config.receptionDeskShiftsEnabled) return;
    if (!ticket.verificationStartedAt) {
      throw clinicalConflict(
        'VERIFICATION_NOT_STARTED',
        'Hãy bắt đầu xác minh trước khi gửi kết quả.',
      );
    }
    await this.assertDeskOwnsTicket(manager, ticket, actor);
    ticket.receptionReleasedAt = new Date();
    await manager.getRepository(QueueTicket).save(ticket);
  }

  private queueVisit(visit: Visit, ticket?: QueueTicket) {
    return {
      visitId: visit.id,
      hallTicketNumber: visit.hallTicketNumber,
      clinicTicketNumber: visit.clinicTicketNumber,
      status: visit.status,
      returnReportedAt: visit.returnReportedAt,
      ...this.receptionTicketDetails(ticket),
      receptionWorkflowEnabled: this.config.receptionDeskShiftsEnabled,
      ticketKind: ticket?.kind,
      ticketStatus: ticket?.status,
      callAttempts: ticket?.callAttempts,
      lastCalledAt: ticket?.lastCalledAt,
      businessDate: ticket?.businessDate,
      expiresAt: ticket?.expiresAt,
      patient: {
        id: visit.patient.id,
        name: visit.patient.name,
        dateOfBirth: visit.patient.dateOfBirth,
        age: ageOnDate(
          visit.patient.dateOfBirth,
          ticket?.businessDate ??
            getBusinessTime(new Date(), this.config.queueIssuanceWindows).businessDate,
        ),
        gender: visit.patient.gender,
        isPregnant: visit.clinicalSnapshot?.isPregnant ?? undefined,
        nationalId: visit.patient.nationalId,
        insuranceCardNumber: visit.patient.insuranceCardNumber,
        allergies: visit.clinicalSnapshot?.allergies ?? undefined,
      },
      chiefComplaint: visit.chiefComplaint,
      symptomOnset: visit.symptomOnset,
      symptomSeverity: visit.symptomSeverity,
      triageStartedAt: visit.triageStartedAt,
      triageNurseId: visit.triageNurseId,
      triageDesk: visit.triageDeskShift?.point
        ? {
            name: visit.triageDeskShift.point.name,
            code: visit.triageDeskShift.point.code,
            location: visit.triageDeskShift.point.location,
          }
        : null,
      patientDeclaration: toSymptomDeclaration(visit.patientDeclaration),
      nurseDeclaration: toSymptomDeclaration(visit.nurseDeclaration),
      intakeCompleted: isIntakeReady(visit),
      intakeNeedsCompletion: !!visit.intakeCompletedAt && !isIntakeReady(visit),
      isPriority: visit.isPriority,
      hallReissued: ticket?.kind === QueueTicketKind.HALL && !!ticket.reissueOfId,
      priorityReason: visit.priorityReason,
      createdAt: visit.createdAt,
      room: visit.currentDepartment
        ? { code: visit.currentDepartment.code, name: visit.currentDepartment.name }
        : null,
      vital: visit.vital ?? null,
    };
  }

  async getMyCurrentVisit(patientId: string) {
    await this.queue.expireDueTickets();
    const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
    const ticket = await this.tickets
      .createQueryBuilder('ticket')
      .innerJoinAndSelect('ticket.visit', 'visit')
      .leftJoinAndSelect('visit.triageDeskShift', 'triageDeskShift')
      .leftJoinAndSelect('triageDeskShift.point', 'triagePoint')
      .leftJoinAndSelect('visit.currentDepartment', 'department')
      .leftJoinAndSelect('visit.vital', 'vital')
      .where('visit.patient_id = :patientId', { patientId })
      .andWhere('ticket.business_date = :businessDate', { businessDate })
      .andWhere('ticket.status IN (:...statuses)', {
        statuses: [
          QueueTicketStatus.ACTIVE,
          QueueTicketStatus.CALLED,
          QueueTicketStatus.PAUSED,
          QueueTicketStatus.EXPIRED,
          QueueTicketStatus.COMPLETED,
        ],
      })
      .orderBy("CASE WHEN ticket.status IN ('ACTIVE', 'PAUSED') THEN 0 ELSE 1 END", 'ASC')
      .addOrderBy('ticket.created_at', 'DESC')
      .getOne();
    if (!ticket) return null;
    const visit = ticket.visit;
    const [receptionEta, stageEta] = await Promise.all([
      this.getReceptionEta(ticket),
      ticket.status === QueueTicketStatus.EXPIRED
        ? undefined
        : this.getStageEta(visit, ticket.businessDate),
    ]);
    return {
      visitId: visit.id,
      ...this.receptionTicketDetails(ticket.kind === QueueTicketKind.HALL ? ticket : undefined),
      triageStartedAt: visit.triageStartedAt,
      ...(receptionEta && { receptionEta }),
      ...(stageEta && { stageEta }),
      hallTicketNumber: visit.hallTicketNumber,
      clinicTicketNumber: visit.clinicTicketNumber,
      status: visit.status,
      triageDesk: visit.triageDeskShift?.point
        ? {
            name: visit.triageDeskShift.point.name,
            code: visit.triageDeskShift.point.code,
            location: visit.triageDeskShift.point.location,
          }
        : null,
      returnReportedAt: visit.returnReportedAt,
      room: visit.currentDepartment
        ? { code: visit.currentDepartment.code, name: visit.currentDepartment.name }
        : null,
      canReportReturn:
        visit.status === VisitStatus.TEMPORARILY_ABSENT &&
        ticket.kind === QueueTicketKind.CLINIC &&
        ticket.status === QueueTicketStatus.PAUSED,
      ticketStatus: ticket.status,
      businessDate: ticket.businessDate,
      expiresAt: ticket.expiresAt,
      intakeCompleted: !!visit.intakeCompletedAt,
    };
  }

  async confirmStageArrival(id: string, actor: Actor, station: string, ticketNumber?: string) {
    if (!this.config.downstreamEta) throw new NotFoundException();
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      if (actor.role === Role.PATIENT && visit.patientId !== actor.id)
        throw new NotFoundException();
      const staffAllowed =
        station === 'triage' ? actor.role === Role.NURSE : actor.role === Role.DOCTOR;
      if (actor.role !== Role.PATIENT && !staffAllowed) throw new NotFoundException();
      const expected =
        station === 'triage' ? VisitStatus.TRIAGE_PENDING : VisitStatus.CLINIC_WAITING;
      if (!['triage', 'clinic'].includes(station) || visit.status !== expected) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'The visit is no longer waiting at this station.',
        );
      }
      const alreadyArrived = station === 'triage' ? visit.triageArrivedAt : visit.clinicArrivedAt;
      const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
      const refreshTriageArrival =
        station === 'triage' &&
        !!alreadyArrived &&
        new Date(alreadyArrived.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10) !==
          businessDate;
      if (station === 'triage') {
        assertNurseVisitToday(visit);
        visit.vital =
          (await manager.getRepository(VisitVital).findOne({ where: { visitId: id } })) ??
          undefined;
        if (isIntakeReady(visit))
          throw clinicalConflict('VISIT_STATE_CONFLICT', 'Triage already completed.');
        if (refreshTriageArrival || !visit.triageArrivedAt) visit.triageArrivedAt = new Date();
      } else {
        const ticket = await this.queue.activeTicket(id, QueueTicketKind.CLINIC, manager);
        if (
          !ticket ||
          ticket.status !== QueueTicketStatus.ACTIVE ||
          ticket.displayNumber !== ticketNumber ||
          ticket.expiresAt <= new Date()
        ) {
          throw clinicalConflict('TICKET_EXPIRED', 'The clinic ticket is no longer active.');
        }
        if (actor.role === Role.DOCTOR) {
          const { shiftType, businessDate } = getBusinessTime(
            new Date(),
            this.config.queueIssuanceWindows,
          );
          const schedule =
            shiftType &&
            visit.currentDepartmentId &&
            (await manager.getRepository(DoctorSchedule).findOneBy({
              doctorId: actor.id,
              departmentId: visit.currentDepartmentId,
              shiftDate: new Date(businessDate),
              shiftType,
            }));
          if (!schedule) throw new NotFoundException();
        }
        visit.clinicArrivedAt ??= new Date();
      }
      if (!alreadyArrived || refreshTriageArrival) {
        await manager.getRepository(Visit).save(visit);
        await this.audit.log(
          {
            action: 'CONFIRM_STATION_ARRIVAL',
            actorId: actor.id,
            actorRole: actor.role,
            targetEntityType: 'Visit',
            targetEntityId: id,
            metadata: { station, ticketNumber },
          },
          manager,
        );
      }
      return { arrived: true };
    });
  }

  async startTriage(id: string, actor: Actor) {
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      assertNurseVisitToday(visit);
      await claimTriagePoint(manager, visit, actor);
      visit.vital =
        (await manager.getRepository(VisitVital).findOne({ where: { visitId: id } })) ?? undefined;
      if (visit.status !== VisitStatus.TRIAGE_PENDING || isIntakeReady(visit)) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'The visit is no longer waiting for triage.',
        );
      }
      if (visit.triageStartedAt) {
        if (!isIntakeReady(visit)) {
          visit.intakeCompletedAt = null as unknown as Date;
          await manager.getRepository(Visit).save(visit);
        }
        return { started: true };
      }
      visit.intakeCompletedAt = null as unknown as Date;
      if (!this.config.downstreamEta) {
        const queue = await manager.getRepository(Visit).find({
          where: { status: VisitStatus.TRIAGE_PENDING },
          relations: { vital: true },
          order: { isPriority: 'DESC', createdAt: 'ASC', id: 'ASC' },
        });
        if (
          queue.find((row) => isNurseVisitToday(row) && !row.triageStartedAt && !isIntakeReady(row))
            ?.id !== id
        )
          throw clinicalConflict('VISIT_STATE_CONFLICT', 'Hãy nhận người bệnh đầu hàng sàng lọc.');
        visit.triageStartedAt = new Date();
        await this.notifications.create(
          {
            userId: visit.patientId,
            visitId: id,
            type: 'TRIAGE_STARTED',
            title: 'Điều dưỡng bắt đầu sàng lọc',
            message: 'Vui lòng làm theo hướng dẫn của Điều dưỡng tại khu sàng lọc.',
          },
          manager,
        );
        await this.audit.log(
          {
            action: 'START_TRIAGE',
            actorId: actor.id,
            actorRole: actor.role,
            targetEntityType: 'Visit',
            targetEntityId: id,
            metadata: { shiftId: visit.triageDeskShiftId },
          },
          manager,
        );
        await manager.getRepository(Visit).save(visit);
        return { started: true };
      }
      if (!visit.triageArrivedAt) {
        throw clinicalConflict('VISIT_STATE_CONFLICT', 'Confirm arrival before starting triage.');
      }
      // claimTriagePoint already holds the queue lock until this transaction ends.
      const rows = await manager.getRepository(Visit).find({
        where: { status: VisitStatus.TRIAGE_PENDING, triageArrivedAt: Not(IsNull()) },
        relations: { vital: true },
      });
      const config = this.config.downstreamEta;
      if (!config) throw new NotFoundException();
      const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
      const today = rows.filter(
        (row) =>
          !isIntakeReady(row) &&
          isNurseVisitToday(row) &&
          new Date(row.triageArrivedAt!.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10) ===
            businessDate,
      );

      const next = today
        .filter((row) => !row.triageStartedAt)
        .sort((a, b) =>
          compareReadyQueue(
            { visitId: a.id, isPriority: a.isPriority, readyAt: a.triageArrivedAt },
            { visitId: b.id, isPriority: b.isPriority, readyAt: b.triageArrivedAt },
          ),
        )[0];
      if (next?.id !== id) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Hãy nhận người bệnh đủ điều kiện đầu hàng sàng lọc.',
        );
      }
      visit.triageStartedAt = new Date();
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: id,
          type: 'TRIAGE_STARTED',
          title: 'Điều dưỡng bắt đầu sàng lọc',
          message: 'Vui lòng làm theo hướng dẫn của Điều dưỡng tại khu sàng lọc.',
        },
        manager,
      );
      await this.audit.log(
        {
          action: 'START_TRIAGE',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { shiftId: visit.triageDeskShiftId },
        },
        manager,
      );
      await manager.getRepository(Visit).save(visit);
      return { started: true };
    });
  }

  private async getStageEta(visit: Visit, businessDate: string) {
    const settings = this.config.downstreamEta;
    if (!settings) return undefined;
    const triage = visit.status === VisitStatus.TRIAGE_PENDING && !visit.intakeCompletedAt;
    const clinic = visit.status === VisitStatus.CLINIC_WAITING && !!visit.currentDepartmentId;
    if (!triage && !clinic) return undefined;
    const station = triage ? 'triage' : 'clinic';
    const readyAt = triage ? visit.triageArrivedAt : visit.clinicArrivedAt;
    const now = new Date();
    const status =
      triage && visit.triageStartedAt ? 'in-service' : readyAt ? 'waiting' : 'travelling';
    const result = {
      station,
      status,
      estimatedStartAt: null as Date | null,
      calculatedAt: now,
      waitingAhead: undefined as number | undefined,
      reason: undefined as 'CLOSED' | 'NO_DESK' | 'DELAYED' | 'SHIFT_LIMIT' | undefined,
    };
    if (status !== 'waiting') return result;

    const localTime = new Date(now.getTime() + VN_OFFSET_MS).toISOString();
    const localClock = localTime.slice(11, 16);
    const windows = this.config.queueIssuanceWindows;
    const window = windows.find(({ start, end }) => localClock >= start && localClock < end);
    if (!window || localTime.slice(0, 10) !== businessDate) return { ...result, reason: 'CLOSED' };
    const midnight = Date.parse(businessDate + 'T00:00:00Z') - VN_OFFSET_MS;
    const [hours, minutes] = window.end.split(':').map(Number);
    let closesAt = new Date(midnight + (hours * 60 + minutes) * 60_000);
    const dayEnd = midnight + 86_400_000;
    const today = (date?: Date | null) =>
      !!date && date.getTime() >= midnight && date.getTime() < dayEnd;
    let starts: (Date | undefined)[];
    let waiting: Visit[];
    let counters = settings.triageCounters;
    let duration = settings.triageMinutes;
    const arrivedAt = (row: Visit) => (triage ? row.triageArrivedAt : row.clinicArrivedAt);
    if (triage) {
      const rows = await this.visits.find({
        where: { status: VisitStatus.TRIAGE_PENDING, triageArrivedAt: Not(IsNull()) },
        relations: { triageDeskShift: true, vital: true },
      });
      const desks: { id: string; point_id: string; nurse_id: string }[] = await activeTriageShifts(
        this.visits.manager,
        now,
      );
      const { shiftEndsAt } = getBusinessTime(now, windows);
      if (!shiftEndsAt) return { ...result, reason: 'CLOSED' };
      closesAt = new Date(Math.min(closesAt.getTime(), shiftEndsAt.getTime()));
      counters = desks.length;
      const held = rows.filter((row) => isNurseVisitToday(row) && row.triageStartedAt);
      starts = [];
      for (const desk of desks) {
        const current = held.find(
          (row) =>
            row.triageDeskShiftId === desk.id ||
            row.triageDeskShift?.pointId === desk.point_id ||
            row.triageNurseId === desk.nurse_id,
        );
        if (current) starts.push(current.triageStartedAt!);
      }
      waiting = rows.filter(
        (row) =>
          isNurseVisitToday(row) &&
          !row.triageStartedAt &&
          !isIntakeReady(row) &&
          today(row.triageArrivedAt),
      );
    } else {
      const { shiftType, shiftEndsAt } = getBusinessTime(now, windows);
      if (!shiftType || !shiftEndsAt) return result;
      closesAt = new Date(Math.min(closesAt.getTime(), shiftEndsAt.getTime()));
      const schedule =
        shiftType &&
        (await this.visits.manager.getRepository(DoctorSchedule).findOne({
          where: {
            departmentId: visit.currentDepartmentId,
            shiftDate: new Date(businessDate),
            shiftType,
          },
          relations: { doctor: true, department: true },
        }));
      if (!schedule || !schedule.doctor?.isActive || !schedule.department?.isActive) return result;
      const roomTickets = await this.tickets.find({
        where: {
          businessDate,
          kind: QueueTicketKind.CLINIC,
          scopeKey: schedule.department.code,
          status: QueueTicketStatus.ACTIVE,
        },
        relations: { visit: true },
      });
      waiting = roomTickets
        .map((ticket) => ticket.visit)
        .filter((row) => row.status === VisitStatus.CLINIC_WAITING && today(row.clinicArrivedAt));
      const inExam = await this.visits.find({
        where: {
          currentDepartmentId: visit.currentDepartmentId,
          status: VisitStatus.IN_EXAMINATION,
        },
      });
      starts = [
        ...inExam
          .filter((row) => row.currentDoctorId === schedule.doctorId)
          .map((row) => row.clinicStartedAt ?? undefined),
        ...roomTickets
          .filter((ticket) => ticket.visit.status === VisitStatus.CLINIC_CALLED)
          .map((ticket) => ticket.lastCalledAt),
      ];
      counters = 1;
      duration = schedule.slotDurationMin;
    }

    waiting.sort((a, b) =>
      compareReadyQueue(
        { visitId: a.id, isPriority: a.isPriority, readyAt: arrivedAt(a) },
        { visitId: b.id, isPriority: b.isPriority, readyAt: arrivedAt(b) },
      ),
    );
    const ahead = waiting.findIndex((row) => row.id === visit.id);
    if (ahead >= 0 && duration > 0) {
      result.waitingAhead = ahead;
      if (!counters) return { ...result, reason: 'NO_DESK' };
      result.estimatedStartAt = estimateReceptionStart(
        now,
        closesAt,
        counters,
        duration,
        ahead,
        starts,
      );
      if (!result.estimatedStartAt) {
        result.reason = starts.some((t) => !t || t.getTime() + duration * 60000 <= now.getTime())
          ? 'DELAYED'
          : 'SHIFT_LIMIT';
      }
    }
    return result;
  }

  private async getReceptionEta(ticket: QueueTicket) {
    if (
      !this.config.receptionEta ||
      ticket.kind !== QueueTicketKind.HALL ||
      ticket.status !== QueueTicketStatus.ACTIVE ||
      ticket.visit.status !== VisitStatus.HALL_WAITING
    ) {
      return undefined;
    }
    const forecast = await this.tickets.manager.getRepository(ReceptionEtaForecast).findOne({
      where: { ticketId: ticket.id, queuedAt: ticket.queuedAt },
      order: { version: 'DESC' },
    });
    return forecast
      ? { estimatedStartAt: forecast.estimatedStartAt, calculatedAt: forecast.calculatedAt }
      : { estimatedStartAt: null, calculatedAt: new Date() };
  }

  refreshEtaHistory() {
    return this.queue.transaction((manager) => refreshReceptionEtaHistory(manager, this.config));
  }

  async getReceptionQueue() {
    await this.queue.expireDueTickets();
    const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
    const tickets = await this.tickets.find({
      where: {
        kind: QueueTicketKind.HALL,
        businessDate,
        status: In([QueueTicketStatus.ACTIVE, QueueTicketStatus.CALLED]),
      },
      relations: {
        visit: { patient: true, vital: true, currentDepartment: true },
      },
      order: { queuedAt: 'ASC' },
    });
    return tickets
      .filter((ticket) => ticket.visit.status === VisitStatus.HALL_WAITING)
      .sort(
        (a, b) =>
          Number(!b.reissueOfId && b.visit.isPriority) -
            Number(!a.reissueOfId && a.visit.isPriority) ||
          a.queuedAt.getTime() - b.queuedAt.getTime() ||
          a.sequence - b.sequence,
      )
      .map((ticket) => this.queueVisit(ticket.visit, ticket));
  }

  async getReceptionRecords(input: ReceptionRecordsQueryDto) {
    await this.queue.expireDueTickets();
    const businessDate =
      input.businessDate ||
      getBusinessTime(new Date(), this.config.queueIssuanceWindows).businessDate;
    const query = this.visits
      .createQueryBuilder('visit')
      .innerJoinAndSelect('visit.patient', 'patient')
      .leftJoinAndSelect('visit.currentDepartment', 'department')
      .where(
        'EXISTS (SELECT 1 FROM queue_tickets day_ticket WHERE day_ticket.visit_id = visit.id AND day_ticket.business_date = :businessDate)',
        { businessDate },
      );
    if (input.status) query.andWhere('visit.status = :status', { status: input.status });
    if (input.search?.trim()) {
      // Search both current and superseded numbers so a reissued ticket remains traceable.
      query.andWhere(
        "(patient.name ILIKE :search ESCAPE '!' OR patient.nationalId ILIKE :search ESCAPE '!' OR EXISTS (SELECT 1 FROM patients pp WHERE pp.user_id=patient.id AND pp.\"insuranceCardNumber\" ILIKE :search ESCAPE '!') OR CAST(patient.id AS text) ILIKE :search ESCAPE '!' OR CAST(visit.id AS text) ILIKE :search ESCAPE '!' OR EXISTS (SELECT 1 FROM queue_tickets search_ticket WHERE search_ticket.visit_id = visit.id AND search_ticket.display_number ILIKE :search ESCAPE '!'))",
        {
          search: '%' + input.search.trim().replace(/[!%_]/g, (character) => '!' + character) + '%',
        },
      );
    }
    const [visits, total] = await query
      .orderBy('visit.created_at', 'DESC')
      .addOrderBy('visit.id', 'DESC')
      .skip((input.page - 1) * input.pageSize)
      .take(input.pageSize)
      .getManyAndCount();
    const tickets = visits.length
      ? await this.tickets.find({
          where: { visitId: In(visits.map((visit) => visit.id)) },
          order: { createdAt: 'DESC', id: 'DESC' },
        })
      : [];
    const byVisit = new Map<string, QueueTicket[]>();
    for (const ticket of tickets) {
      const history = byVisit.get(ticket.visitId) || [];
      history.push(ticket);
      byVisit.set(ticket.visitId, history);
    }
    return {
      businessDate,
      total,
      page: input.page,
      pageSize: input.pageSize,
      items: visits.map((visit) => {
        const history = byVisit.get(visit.id) || [];
        return {
          ...this.queueVisit(visit, history[0]),
          updatedAt: visit.updatedAt,
          isVerified: visit.isVerified,
          ticketHistory: history.map((ticket) => ({
            id: ticket.id,
            kind: ticket.kind,
            number: ticket.displayNumber,
            status: ticket.status,
            businessDate: ticket.businessDate,
            createdAt: ticket.createdAt,
            queuedAt: ticket.queuedAt,
            lastCalledAt: ticket.lastCalledAt,
            callAttempts: ticket.callAttempts,
            reissueReason: ticket.reissueReason,
          })),
        };
      }),
    };
  }

  async getTriageQueue(actor?: Actor) {
    const today = getBusinessTime(new Date(), this.config.queueIssuanceWindows).businessDate;
    const { start, end } = nurseDayBounds(today);
    const rows = await this.visits.find({
      where: {
        status: VisitStatus.TRIAGE_PENDING,
        createdAt: Raw((alias) => `${alias} >= :dayStart AND ${alias} < :dayEnd`, {
          dayStart: start,
          dayEnd: end,
        }),
      },
      relations: { patient: true, vital: true, currentDepartment: true },
      order: { isPriority: 'DESC', createdAt: 'ASC', id: 'ASC' },
    });
    const visits = rows.filter((visit) => isNurseVisitToday(visit));
    const config = this.config.downstreamEta;
    const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
    const isReadyToday = (visit: Visit) =>
      visit.triageArrivedAt &&
      new Date(visit.triageArrivedAt.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10) ===
        businessDate;
    const activeDesks = await activeTriageShifts(this.visits.manager);
    const ownDesk = actor
      ? activeDesks.find((s: { nurse_id: string }) => s.nurse_id === actor.id)
      : undefined;
    const occupiedPoints = await this.visits.manager.query(
      `SELECT DISTINCT s.point_id FROM visits v JOIN nurse_desk_shifts s ON s.id=v.triage_desk_shift_id WHERE v.status='TRIAGE_PENDING' AND v.created_at >= $1 AND v.created_at < $2`,
      [start, end],
    );
    const occupiedIds = new Set(occupiedPoints.map((s: { point_id: string }) => s.point_id));
    const canReceive = actor
      ? !!ownDesk && !occupiedIds.has(ownDesk.point_id)
      : activeDesks.some((s: { point_id: string }) => !occupiedIds.has(s.point_id));
    let next: Visit | undefined;
    if (config) {
      visits.sort((a, b) =>
        compareReadyQueue(
          { visitId: a.id, isPriority: a.isPriority, readyAt: a.triageArrivedAt },
          { visitId: b.id, isPriority: b.isPriority, readyAt: b.triageArrivedAt },
        ),
      );
      const eligible = visits.filter((visit) => isReadyToday(visit) && !isIntakeReady(visit));
      if (canReceive) {
        next = eligible.find((visit) => !visit.triageStartedAt);
      }
    }
    if (!config) next = visits.find((row) => !row.triageStartedAt && !isIntakeReady(row));
    return visits.map((visit) => ({
      ...this.queueVisit(visit),
      triageArrival:
        this.config.downstreamEta && !isIntakeReady(visit)
          ? visit.triageStartedAt
            ? 'in-service'
            : visit.triageArrivedAt
              ? 'waiting'
              : 'travelling'
          : undefined,
      canStartTriage: canReceive && next?.id === visit.id,
      triageNeedsArrivalConfirmation:
        !!config && !isIntakeReady(visit) && !visit.triageStartedAt && !isReadyToday(visit),
    }));
  }

  async getNurseHistory(input: ReceptionRecordsQueryDto) {
    const today = getBusinessTime(new Date(), this.config.queueIssuanceWindows).businessDate;
    const { start: todayStart } = nurseDayBounds(today);
    const query = this.visits
      .createQueryBuilder('visit')
      .innerJoinAndSelect('visit.patient', 'patient')
      .leftJoinAndSelect('visit.vital', 'vital')
      .leftJoinAndSelect('visit.currentDepartment', 'department')
      .where(
        '(visit.status = :pending OR visit.triage_started_at IS NOT NULL OR visit.triage_nurse_id IS NOT NULL)',
        { pending: VisitStatus.TRIAGE_PENDING },
      )
      .andWhere('(visit.created_at < :todayStart OR visit.status <> :pending)', {
        todayStart,
        pending: VisitStatus.TRIAGE_PENDING,
      });
    if (input.businessDate) {
      const { start, end } = nurseDayBounds(input.businessDate);
      query.andWhere('visit.created_at >= :start AND visit.created_at < :end', { start, end });
    }
    if (input.status) query.andWhere('visit.status = :status', { status: input.status });
    if (input.search?.trim())
      query.andWhere(
        "(patient.name ILIKE :term ESCAPE '!' OR CAST(patient.id AS text) ILIKE :term ESCAPE '!' OR CAST(visit.id AS text) ILIKE :term ESCAPE '!' OR visit.hallTicketNumber ILIKE :term ESCAPE '!')",
        { term: '%' + input.search.trim().replace(/[!%_]/g, (c) => '!' + c) + '%' },
      );
    const [rows, total] = await query
      .orderBy('visit.created_at', 'DESC')
      .addOrderBy('visit.id', 'DESC')
      .skip((input.page - 1) * input.pageSize)
      .take(input.pageSize)
      .getManyAndCount();
    return {
      items: rows.map((visit) => {
        const historyUnfinished =
          visit.createdAt < todayStart && visit.status === VisitStatus.TRIAGE_PENDING;
        const ready = isIntakeReady(visit);
        return {
          ...this.queueVisit(visit),
          businessDate: getBusinessTime(visit.createdAt).businessDate,
          intakeCompletedAt: visit.intakeCompletedAt,
          triageNurseId: visit.triageNurseId,
          historyUnfinished,
          historyLabel: historyUnfinished
            ? ready
              ? 'Chưa phân phòng khi kết thúc ngày'
              : visit.triageStartedAt
                ? 'Sàng lọc chưa hoàn tất khi kết thúc ngày'
                : 'Chưa sàng lọc khi kết thúc ngày'
            : visit.currentDepartmentId
              ? 'Đã bàn giao'
              : visit.status === 'EMERGENCY_DISPATCHED'
                ? 'Đã chuyển cấp cứu'
                : 'Đã xử lý',
        };
      }),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  async getExpiredReceptionQueue(businessDate?: string) {
    await this.queue.expireDueTickets();
    if (businessDate && !/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
      throw new BadRequestException('businessDate must use YYYY-MM-DD.');
    }
    const tickets = await this.tickets.find({
      where: { ...(businessDate ? { businessDate } : {}), status: QueueTicketStatus.EXPIRED },
      relations: { visit: { patient: true, vital: true, currentDepartment: true } },
      order: { queuedAt: 'DESC' },
      take: 200,
    });
    const latest = new Map<string, QueueTicket>();
    for (const ticket of tickets) latest.set(ticket.visitId, ticket);
    return [...latest.values()].map((ticket) => this.queueVisit(ticket.visit, ticket));
  }

  async callHallTicket(id: string, actor: Actor) {
    return this.receptionTransaction(async (manager) => {
      if (this.config.receptionDeskShiftsEnabled) {
        await this.queue.expireDueTickets(new Date(), manager);
        const desk = await this.requireDesk(manager, actor.id);
        const next = await this.findNextHallTicket(
          manager.getRepository(QueueTicket),
          desk.shiftDate,
        );
        if (next?.visitId !== id) {
          throw clinicalConflict('VISIT_STATE_CONFLICT', 'Hãy gọi lượt đủ điều kiện đầu hàng.');
        }
        return this.claimHallTicket(manager, id, actor, desk);
      }
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))");
      await this.queue.expireDueTickets(new Date(), manager);
      const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
      const next = await this.findNextHallTicket(manager.getRepository(QueueTicket), businessDate);
      if (next?.visitId !== id)
        throw clinicalConflict('VISIT_STATE_CONFLICT', 'Hãy gọi lượt đủ điều kiện đầu hàng.');
      return this.claimHallTicket(manager, id, actor);
    });
  }

  private async claimHallTicket(
    manager: EntityManager,
    id: string,
    actor: Actor,
    desk?: ReceptionDeskShift,
  ) {
    if (desk) {
      if (!desk.acceptingCalls) {
        throw clinicalConflict('RECEPTION_DESK_PAUSED', 'Quầy đang tạm ngừng nhận lượt mới.');
      }
      await this.requireFreeDesk(manager, desk);
    } else if (
      await manager
        .getRepository(QueueTicket)
        .findOneBy({ kind: QueueTicketKind.HALL, status: QueueTicketStatus.CALLED })
    ) {
      throw clinicalConflict(
        'RECEPTION_DESK_BUSY',
        'Hoàn tất lượt hiện tại trước khi gọi người tiếp theo.',
      );
    }
    const visit = await this.queue.lockVisit(manager, id);
    if (visit.status !== VisitStatus.HALL_WAITING) {
      throw clinicalConflict(
        'VISIT_STATE_CONFLICT',
        'Only a patient waiting at reception can be called.',
      );
    }
    const ticket = await this.queue.activeTicket(id, QueueTicketKind.HALL, manager);
    if (!ticket || ticket.status !== QueueTicketStatus.ACTIVE) {
      throw clinicalConflict('TICKET_EXPIRED', 'Visit has no active hall ticket.');
    }
    ticket.callAttempts += 1;
    ticket.lastCalledAt = new Date();
    ticket.status = QueueTicketStatus.CALLED;
    if (desk) {
      ticket.receptionDeskShiftId = desk.id;
      ticket.receptionDeskCode = desk.deskCode;
      ticket.verificationStartedAt = null;
      ticket.receptionReleasedAt = null;
    }
    await manager.getRepository(QueueTicket).save(ticket);
    await this.notifications.create(
      {
        userId: visit.patientId,
        visitId: visit.id,
        type: 'HALL_TICKET_CALLED',
        eventKey: `${ticket.id}:${ticket.callAttempts}`,
        metadata: { deskCode: ticket.receptionDeskCode, attempt: ticket.callAttempts },
        title: 'Mời đến quầy tiếp nhận',
        message: `Mời số ${visit.hallTicketNumber} đến ${desk ? `Quầy tiếp đón ${desk.deskCode}` : 'quầy tiếp nhận'}.`,
      },
      manager,
    );
    await this.audit.log(
      {
        action: 'CALL_HALL_TICKET',
        actorId: actor.id,
        actorRole: actor.role,
        targetEntityType: 'Visit',
        targetEntityId: id,
        metadata: {
          hallTicketNumber: visit.hallTicketNumber,
          callAttempts: ticket.callAttempts,
          deskCode: ticket.receptionDeskCode,
        },
      },
      manager,
    );
    return {
      visitId: id,
      status: visit.status,
      ticketStatus: ticket.status,
      callAttempts: ticket.callAttempts,
      lastCalledAt: ticket.lastCalledAt,
      ...this.receptionTicketDetails(ticket),
    };
  }

  async callNextHallTicket(actor: Actor) {
    return this.receptionTransaction(async (manager) => {
      if (!this.config.receptionDeskShiftsEnabled)
        await manager.query("SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))");
      await this.queue.expireDueTickets(new Date(), manager);
      const { businessDate } = getBusinessTime(new Date(), this.config.queueIssuanceWindows);
      const desk = this.config.receptionDeskShiftsEnabled
        ? await this.requireDesk(manager, actor.id)
        : undefined;
      const next = await this.findNextHallTicket(manager.getRepository(QueueTicket), businessDate);
      if (!next) throw new NotFoundException('No patient is waiting at reception.');
      return this.claimHallTicket(manager, next.visitId, actor, desk);
    });
  }

  private findNextHallTicket(tickets: Repository<QueueTicket>, businessDate: string) {
    return tickets
      .createQueryBuilder('ticket')
      .innerJoinAndSelect('ticket.visit', 'visit')
      .where('ticket.kind = :kind', { kind: QueueTicketKind.HALL })
      .andWhere('ticket.business_date = :businessDate', { businessDate })
      .andWhere('ticket.status = :ticketStatus', { ticketStatus: QueueTicketStatus.ACTIVE })
      .andWhere('visit.status = :visitStatus', { visitStatus: VisitStatus.HALL_WAITING })
      .orderBy(
        'CASE WHEN ticket.reissue_of_id IS NULL AND visit."isPriority" THEN 1 ELSE 0 END',
        'DESC',
      )
      .addOrderBy('ticket.queued_at', 'ASC')
      .addOrderBy('ticket.sequence', 'ASC')
      .getOne();
  }

  async pauseHallTicket(id: string, dto: PauseHallTicketDto, actor: Actor) {
    return this.receptionTransaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      if (visit.status !== VisitStatus.HALL_WAITING) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only a patient waiting at reception can be temporarily skipped.',
        );
      }
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.HALL, manager);
      if (!ticket) {
        throw clinicalConflict('TICKET_EXPIRED', 'Visit has no active hall ticket.');
      }
      if (
        ticket.status !== QueueTicketStatus.ACTIVE &&
        ticket.status !== QueueTicketStatus.CALLED
      ) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only waiting or called tickets can be paused.',
        );
      }
      if (this.config.receptionDeskShiftsEnabled && ticket.status === QueueTicketStatus.CALLED) {
        if (ticket.receptionDeskShiftId) await this.assertDeskOwnsTicket(manager, ticket, actor);
        else await this.requireDesk(manager, actor.id);
        ticket.receptionReleasedAt = new Date();
      }
      ticket.status = QueueTicketStatus.PAUSED;
      ticket.reissueReason = dto.reason.trim();
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: id,
          type: 'HALL_PAUSED',
          eventKey: `${ticket.id}:${ticket.queuedAt?.toISOString()}:${ticket.callAttempts}`,
          title: 'Tạm hoãn tiếp nhận',
          message: 'Vui lòng liên hệ quầy tiếp đón để được hỗ trợ.',
        },
        manager,
      );
      await manager.getRepository(QueueTicket).save(ticket);
      await this.audit.log(
        {
          action: 'PAUSE_HALL_TICKET',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: {
            hallTicketNumber: visit.hallTicketNumber,
            reason: dto.reason.trim(),
            deskCode: ticket.receptionDeskCode,
            releasedAt: ticket.receptionReleasedAt,
          },
        },
        manager,
      );
      return { visitId: id, status: visit.status, ticketStatus: ticket.status };
    });
  }

  async recallHallTicket(id: string, actor: Actor) {
    return this.receptionTransaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      if (visit.status !== VisitStatus.HALL_WAITING) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only a patient waiting at reception can be recalled.',
        );
      }
      const ticket = await this.queue.activeTicket(id, QueueTicketKind.HALL, manager);
      if (!ticket) throw clinicalConflict('TICKET_EXPIRED', 'Hall ticket not found.');
      if (ticket.status === QueueTicketStatus.PAUSED) {
        if (ticket.callAttempts > 3) {
          throw clinicalConflict(
            'VISIT_STATE_CONFLICT',
            'Vé đã quá 3 lần gọi và cần được cấp lại.',
          );
        }
        ticket.status = QueueTicketStatus.ACTIVE;
        ticket.queuedAt = new Date();
        if (this.config.receptionDeskShiftsEnabled) {
          ticket.receptionDeskShiftId = null;
          ticket.receptionDeskCode = null;
          ticket.verificationStartedAt = null;
        }
      } else if (ticket.status === QueueTicketStatus.CALLED) {
        if (this.config.receptionDeskShiftsEnabled) {
          await this.assertDeskOwnsTicket(manager, ticket, actor);
          if (ticket.verificationStartedAt) {
            throw clinicalConflict('VISIT_STATE_CONFLICT', 'Lượt đã bắt đầu xác minh.');
          }
        }
        ticket.callAttempts += 1;
        ticket.lastCalledAt = new Date();
        await this.notifications.create(
          {
            userId: visit.patientId,
            visitId: visit.id,
            type: 'HALL_TICKET_CALLED',
            eventKey: `${ticket.id}:${ticket.callAttempts}`,
            metadata: { deskCode: ticket.receptionDeskCode, attempt: ticket.callAttempts },
            title: 'Mời đến quầy tiếp nhận',
            message: `Mời lại số ${visit.hallTicketNumber} đến ${ticket.receptionDeskCode ? `Quầy tiếp đón ${ticket.receptionDeskCode}` : 'quầy tiếp nhận'}.`,
          },
          manager,
        );
      } else {
        throw clinicalConflict('VISIT_STATE_CONFLICT', 'Chỉ gọi lại vé đã gọi hoặc đã tạm hoãn.');
      }
      await manager.getRepository(QueueTicket).save(ticket);
      await this.audit.log(
        {
          action: 'RECALL_HALL_TICKET',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: {
            hallTicketNumber: visit.hallTicketNumber,
            callAttempts: ticket.callAttempts,
            deskCode: ticket.receptionDeskCode,
          },
        },
        manager,
      );
      return {
        visitId: id,
        status: visit.status,
        ticketStatus: ticket.status,
        callAttempts: ticket.callAttempts,
        lastCalledAt: ticket.lastCalledAt,
      };
    });
  }

  async verifyVisit(id: string, dto: VerifyVisitDto, actor: Actor) {
    if (!dto.nationalIdVerified)
      throw new BadRequestException(
        'Để từ chối tiếp nhận, sử dụng thao tác Từ chối và nhập lý do.',
      );
    return this.receptionTransaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      const hallTicket = await this.queue.activeTicket(id, QueueTicketKind.HALL, manager);
      if (!hallTicket || hallTicket.status !== QueueTicketStatus.CALLED) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only the patient currently called to the reception desk can be verified.',
        );
      }
      await this.completeDeskVerification(manager, hallTicket, actor);
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: id,
          type: dto.nationalIdVerified ? 'RECEPTION_VERIFIED' : 'VISIT_CANCELLED',
          title: dto.nationalIdVerified ? 'Đã xác minh thông tin' : 'Lượt tiếp nhận đã hủy',
          message: dto.nationalIdVerified
            ? 'Vui lòng đến khu sàng lọc và xác nhận khi đã đến.'
            : 'Vui lòng liên hệ quầy tiếp đón để được hỗ trợ.',
        },
        manager,
      );
      const patient = await manager.getRepository(User).findOne({ where: { id: visit.patientId } });
      if (!patient) throw new NotFoundException('Patient not found.');
      const targetStatus = dto.nationalIdVerified
        ? VisitStatus.RECEPTION_VERIFIED
        : VisitStatus.CANCELLED;
      assertTransition(visit.status, targetStatus);
      visit.status = targetStatus;
      visit.receptionistId = actor.id;
      visit.isVerified = dto.nationalIdVerified;
      if (dto.insuranceCardNumber) {
        patient.insuranceCardNumber = dto.insuranceCardNumber;
        await manager.update(
          PatientProfile,
          { userId: patient.id },
          { insuranceCardNumber: dto.insuranceCardNumber },
        );
      }
      if (dto.nationalIdVerified) {
        assertTransition(visit.status, VisitStatus.TRIAGE_PENDING);
        visit.status = VisitStatus.TRIAGE_PENDING;
        await manager
          .getRepository(QueueTicket)
          .createQueryBuilder()
          .update(QueueTicket)
          .set({ status: QueueTicketStatus.COMPLETED })
          .where('visit_id = :id', { id })
          .andWhere('kind = :kind', { kind: QueueTicketKind.HALL })
          .andWhere('status IN (:...statuses)', {
            statuses: [QueueTicketStatus.ACTIVE, QueueTicketStatus.CALLED],
          })
          .execute();
      }
      await manager.getRepository(Visit).save(visit);
      if (!dto.nationalIdVerified) {
        await manager
          .getRepository(QueueTicket)
          .createQueryBuilder()
          .update(QueueTicket)
          .set({ status: QueueTicketStatus.SUPERSEDED })
          .where('visit_id = :id', { id })
          .andWhere('status IN (:...statuses)', {
            statuses: [
              QueueTicketStatus.ACTIVE,
              QueueTicketStatus.CALLED,
              QueueTicketStatus.PAUSED,
            ],
          })
          .execute();
      }
      await this.audit.log(
        {
          action: 'VERIFY_VISIT',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { status: visit.status, verified: dto.nationalIdVerified },
        },
        manager,
      );
      return dto.nationalIdVerified
        ? {
            visitId: visit.id,
            hallTicketNumber: visit.hallTicketNumber,
            status: visit.status,
            isVerified: visit.isVerified,
          }
        : { status: visit.status, message: 'Identity verification failed. Visit cancelled.' };
    });
  }

  async rejectVerification(id: string, dto: RejectVerificationDto, actor: Actor) {
    return this.receptionTransaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      const hallTicket = await this.queue.activeTicket(id, QueueTicketKind.HALL, manager);
      if (!hallTicket || hallTicket.status !== QueueTicketStatus.CALLED) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Only the patient currently called to the reception desk can be rejected.',
        );
      }
      await this.completeDeskVerification(manager, hallTicket, actor);
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: id,
          type: 'VISIT_CANCELLED',
          title: 'Lượt tiếp nhận đã hủy',
          message: 'Vui lòng liên hệ quầy tiếp đón để được hỗ trợ.',
        },
        manager,
      );
      assertTransition(visit.status, VisitStatus.CANCELLED);
      visit.status = VisitStatus.CANCELLED;
      visit.receptionistId = actor.id;
      await manager.getRepository(Visit).save(visit);
      await manager
        .getRepository(QueueTicket)
        .createQueryBuilder()
        .update(QueueTicket)
        .set({ status: QueueTicketStatus.SUPERSEDED })
        .where('visit_id = :id', { id })
        .andWhere('status IN (:...statuses)', {
          statuses: [QueueTicketStatus.ACTIVE, QueueTicketStatus.CALLED, QueueTicketStatus.PAUSED],
        })
        .execute();
      await this.audit.log(
        {
          action: 'REJECT_VERIFICATION',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { status: visit.status, reason: dto.reason },
        },
        manager,
      );
      return {
        visitId: id,
        status: visit.status,
        reason: dto.reason,
        message: 'Visit verification rejected by reception.',
      };
    });
  }

  async assignClinic(id: string, dto: AssignClinicDto, actor: Actor, idempotencyHeader?: string) {
    const idempotencyKey = this.queue.requireIdempotencyKey(idempotencyHeader);
    const { businessDate, expiresAt } = this.queue.requireIssuanceWindow();
    const operation = QueueTicketOperation.CLINIC_ASSIGN;
    const fingerprint = this.queue.fingerprint({
      actorId: actor.id,
      operation,
      visitId: id,
      departmentCode: dto.departmentCode,
      isPriority: !!dto.isPriority,
      priorityReason: dto.priorityReason ?? '',
      overrideReason: dto.overrideReason?.trim() ?? '',
      keywordReviewConfirmed: dto.keywordReviewConfirmed ?? false,
      keywordReviewToken: dto.keywordReviewToken ?? '',
    });
    return this.queue.runIdempotent(
      idempotencyKey,
      { actor, operation, fingerprint, visitId: id },
      async (manager) => {
        const visit = await this.queue.lockVisit(manager, id);
        assertNurseVisitToday(visit);
        await assertTriageOwner(manager, visit, actor);
        const patient = await manager
          .getRepository(User)
          .findOne({ where: { id: visit.patientId } });
        if (!patient) throw new NotFoundException('Patient not found.');
        if (visit.status !== VisitStatus.TRIAGE_PENDING || !visit.intakeCompletedAt) {
          throw clinicalConflict(
            'VISIT_STATE_CONFLICT',
            'Complete identity verification and intake before assignment.',
          );
        }
        const vital = await manager.getRepository(VisitVital).findOne({ where: { visitId: id } });
        if (!isIntakeReady({ ...visit, vital: vital ?? undefined })) {
          throw clinicalConflict(
            'INTAKE_INCOMPLETE',
            'Cần lưu đầy đủ triệu chứng và sáu chỉ số sinh hiệu trước khi phân phòng.',
          );
        }
        const department = await manager
          .getRepository(Department)
          .findOne({ where: { code: dto.departmentCode }, lock: { mode: 'pessimistic_write' } });
        const rules = await manager
          .getRepository(TriageRule)
          .find({ relations: { targetDepartment: true } });
        const recommendation = recommendVisitSymptoms(visit, rules);
        assertKeywordReview(recommendation, dto);
        assertAssignmentReason(dto.departmentCode, recommendation, dto.overrideReason);
        if (!department) {
          throw new NotFoundException(`Department with code ${dto.departmentCode} not found`);
        }
        if (!department.isActive || department.roomType !== RoomType.CONSULTATION) {
          throw clinicalConflict(
            'ROOM_NOT_ASSIGNABLE',
            'Phòng đã chọn không tiếp nhận phân phòng khám thường. Vui lòng chọn phòng khám đang hoạt động; phòng cấp cứu dùng luồng xử lý riêng.',
          );
        }
        const capacity = await assertClinicCapacity(manager, department, businessDate, id);
        let isPriority = !!dto.isPriority;
        let priorityReason = dto.priorityReason;
        if (patient.dateOfBirth) {
          const age = Math.abs(
            new Date(Date.now() - new Date(patient.dateOfBirth).getTime()).getUTCFullYear() - 1970,
          );
          if (age >= ELDERLY_PRIORITY_AGE) {
            isPriority = true;
            priorityReason ||= 'Elderly patient over 80 years old';
          }
        }
        const sequence = await this.queue.nextSequence(
          manager,
          QueueTicketKind.CLINIC,
          department.code,
          businessDate,
        );
        const displayNumber = this.queue.displayNumber(
          QueueTicketKind.CLINIC,
          department.code,
          sequence,
        );
        Object.assign(visit, {
          initialDepartmentId: department.id,
          currentDepartmentId: department.id,
          clinicTicketNumber: displayNumber,
          status: VisitStatus.CLINIC_WAITING,
          isPriority,
          priorityReason,
          triageNurseId: actor.id,
        });
        await manager.getRepository(Visit).save(visit);
        const ticketRepo = manager.getRepository(QueueTicket);
        const ticket = await ticketRepo.save(
          ticketRepo.create({
            visitId: id,
            kind: QueueTicketKind.CLINIC,
            scopeKey: department.code,
            businessDate,
            sequence,
            displayNumber,
            status: QueueTicketStatus.ACTIVE,
            issuedById: actor.id,
            idempotencyKey,
            operation,
            requestFingerprint: fingerprint,
            createdAt: capacity.admittedAt,
            queuedAt: capacity.admittedAt,
            expiresAt,
          }),
        );
        await ticketRepo.update(
          { visitId: id, kind: QueueTicketKind.HALL, status: QueueTicketStatus.ACTIVE },
          { status: QueueTicketStatus.COMPLETED },
        );
        await this.notifyAssignment(visit, department, manager);
        await this.audit.log(
          {
            action: 'ASSIGN_CLINIC',
            actorId: actor.id,
            actorRole: actor.role,
            targetEntityType: 'Visit',
            targetEntityId: id,
            metadata: {
              status: visit.status,
              clinicTicketNumber: displayNumber,
              departmentCode: department.code,
              overrideReason: dto.overrideReason?.trim(),
              keywordReview: recommendation.keywordReview.required
                ? {
                    confirmed: true,
                    version: recommendation.keywordReview.version,
                    token: recommendation.keywordReview.token,
                    reviewReasons: recommendation.keywordReview.reviewReasons,
                    evidence: recommendation.keywordReview.evidence.map((item) => ({
                      ruleId: item.ruleId,
                      finding: item.finding,
                      assertion: item.assertion,
                      source: item.source,
                      revision: item.revision,
                      departmentCode: item.departmentCode,
                    })),
                  }
                : null,
              recommendationStatus: recommendation.status,
              evidence: recommendation.evidence,
              isPriority,
            },
          },
          manager,
        );
        return {
          ...this.queue.ticketResponse(visit, ticket),
          departmentCode: department.code,
          departmentName: department.name,
          isPriority,
          priorityReason,
        };
      },
    );
  }

  async recordIntake(id: string, dto: RecordIntakeDto, actor: Actor) {
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      assertNurseVisitToday(visit);
      await assertTriageOwner(manager, visit, actor);
      if (!visit.triageStartedAt)
        throw new BadRequestException('Bắt đầu sàng lọc trước khi hoàn tất phiếu.');
      if (visit.nurseDeclaration && dto.declarationRevision !== visit.nurseDeclaration.revision)
        throw new BadRequestException(
          'Bản bổ sung đã thay đổi ở phiên khác. Tải lại trước khi hoàn tất sàng lọc.',
        );
      const codes =
        dto.symptomCodes ??
        visit.nurseDeclaration?.symptomCodes ??
        visit.patientDeclaration?.symptomCodes ??
        [];
      const noCurrentSymptoms =
        dto.noCurrentSymptoms ??
        visit.nurseDeclaration?.noCurrentSymptoms ??
        visit.patientDeclaration?.noCurrentSymptoms ??
        false;
      validateDeclaration(
        {
          chiefComplaint: dto.chiefComplaint,
          symptomCodes: codes,
          noCurrentSymptoms,
          completed: true,
          freeTextSymptomsVerified: dto.freeTextSymptomsVerified,
        },
        true,
      );
      const knownRules = await manager.getRepository(TriageRule).find();
      if (codes.some((code) => !knownRules.some((rule) => rule.symptomCode === code)))
        throw new BadRequestException('Mã triệu chứng không còn trong danh mục.');
      if (
        ![
          VisitStatus.RECEPTION_VERIFIED,
          VisitStatus.TRIAGE_PENDING,
          VisitStatus.CLINIC_WAITING,
          VisitStatus.CLINIC_CALLED,
          VisitStatus.TEMPORARILY_ABSENT,
        ].includes(visit.status)
      ) {
        throw clinicalConflict(
          'VISIT_STATE_CONFLICT',
          'Intake is locked after examination starts.',
        );
      }
      if (
        this.config.downstreamEta &&
        visit.status === VisitStatus.TRIAGE_PENDING &&
        !visit.triageStartedAt &&
        !visit.intakeCompletedAt
      ) {
        throw clinicalConflict('VISIT_STATE_CONFLICT', 'Start triage before saving intake.');
      }
      const patient = await manager.getRepository(User).findOne({ where: { id: visit.patientId } });
      if (!patient) throw new NotFoundException('Patient not found.');
      if (!hasCompleteVitals(dto))
        throw new BadRequestException(
          'Nhập đầy đủ sáu chỉ số sinh hiệu hợp lệ trước khi hoàn tất sàng lọc.',
        );
      const isRedFlag = dto.spo2 < 90 || dto.bloodPressureSystolic < 90 || !!dto.isRedFlag;
      const vitalRepo = manager.getRepository(VisitVital);
      let vital = await vitalRepo.findOne({ where: { visitId: id } });
      vital ??= vitalRepo.create({ visitId: id, nurseId: actor.id });
      Object.assign(vital, {
        nurseId: actor.id,
        bloodPressureSystolic: dto.bloodPressureSystolic,
        bloodPressureDiastolic: dto.bloodPressureDiastolic,
        heartRate: dto.heartRate,
        temperature: dto.temperature,
        spo2: dto.spo2,
        respiratoryRate: dto.respiratoryRate,
        weightKg: dto.weightKg,
        heightCm: dto.heightCm,
        notes: dto.notes,
        isRedFlag,
        redFlagReason: isRedFlag
          ? dto.redFlagReason ||
            (dto.spo2 < 90
              ? 'SpO₂ dưới ngưỡng cảnh báo'
              : dto.bloodPressureSystolic < 90
                ? 'Huyết áp tâm thu dưới ngưỡng cảnh báo'
                : 'Dấu hiệu nguy cấp đã được xác minh')
          : undefined,
      });
      Object.assign(visit, {
        chiefComplaint: dto.chiefComplaint.trim(),
        symptomOnset: dto.symptomOnset,
        symptomSeverity: dto.symptomSeverity,
        intakeCompletedAt: new Date(),
        triageNurseId: actor.id,
        nurseDeclaration: {
          chiefComplaint: dto.chiefComplaint.trim(),
          symptomCodes: [...new Set(codes)],
          patientNote: dto.patientNote?.trim() ?? visit.nurseDeclaration?.patientNote,
          freeTextSymptomsVerified:
            !noCurrentSymptoms && !codes.length && dto.freeTextSymptomsVerified === true,
          noCurrentSymptoms,
          symptomOnset: dto.symptomOnset,
          symptomSeverity: dto.symptomSeverity,
          completed: true,
          revision: (visit.nurseDeclaration?.revision ?? 0) + 1,
          savedAt: new Date().toISOString(),
          recordedBy: actor.id,
        },
      });
      visit.isPriority ||= !!dto.isPriority;
      visit.priorityReason ||= dto.priorityReason;
      if (dto.isPregnant === true && patient.gender !== 'FEMALE')
        throw new BadRequestException(
          'Chỉ ghi nhận mang thai cho hồ sơ giới tính Nữ đã được đối chiếu.',
        );
      visit.clinicalSnapshot = reviewClinicalSnapshot(
        visit.clinicalSnapshot,
        patient,
        dto,
        actor.id,
      );
      if (dto.allergies !== undefined)
        patient.allergies = visit.clinicalSnapshot.allergies ?? undefined;
      if (dto.isPregnant !== undefined) patient.isPregnant = dto.isPregnant;
      if (isRedFlag) {
        const emergency = await manager
          .getRepository(Department)
          .findOne({ where: { code: 'P.001' } });
        visit.status = VisitStatus.EMERGENCY_DISPATCHED;
        visit.currentDepartmentId = emergency?.id;
        visit.isPriority = true;
        visit.priorityReason = vital.redFlagReason;
      } else if (visit.status === VisitStatus.RECEPTION_VERIFIED) {
        visit.status = VisitStatus.TRIAGE_PENDING;
      }
      if (dto.allergies !== undefined || dto.isPregnant !== undefined) {
        await manager.update(
          PatientProfile,
          { userId: patient.id },
          {
            ...(dto.allergies !== undefined ? { allergies: patient.allergies } : {}),
            ...(dto.isPregnant !== undefined ? { isPregnant: dto.isPregnant } : {}),
          },
        );
      }
      await vitalRepo.save(vital);
      visit.vital = vital;
      await manager.getRepository(Visit).save(visit);
      await this.audit.log(
        {
          action: 'RECORD_INTAKE',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: {
            status: visit.status,
            isRedFlag,
            freeTextSymptomsVerified: visit.nurseDeclaration?.freeTextSymptomsVerified ?? false,
          },
        },
        manager,
      );
      return { visitId: id, status: visit.status, vital, isRedFlag };
    });
  }

  private async notifyAssignment(
    visit: Visit,
    department: Department,
    manager: import('typeorm').EntityManager,
  ) {
    await this.notifications.create(
      {
        userId: visit.patientId,
        visitId: visit.id,
        type: 'CLINIC_ASSIGNED',
        eventKey: visit.clinicTicketNumber,
        title: 'Đã phân phòng khám',
        message: `${department.name}: số khám ${visit.clinicTicketNumber}.`,
      },
      manager,
    );
    const { businessDate, shiftType } = getBusinessTime(
      new Date(),
      this.config.queueIssuanceWindows,
    );
    if (!shiftType) return;
    const schedules = await manager.getRepository(DoctorSchedule).find({
      where: { departmentId: department.id, shiftDate: new Date(businessDate), shiftType },
    });
    await Promise.all(
      schedules.map((schedule) =>
        this.notifications.create(
          {
            userId: schedule.doctorId,
            visitId: visit.id,
            type: 'ROOM_QUEUE_UPDATED',
            eventKey: visit.clinicTicketNumber,
            title: 'Hàng đợi phòng khám cập nhật',
            message: `${visit.clinicTicketNumber} đã được phân vào ${department.code}.`,
          },
          manager,
        ),
      ),
    );
  }
}
