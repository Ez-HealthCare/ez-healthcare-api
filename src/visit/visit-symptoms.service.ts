import { assertNurseVisitToday, isNurseVisitToday } from './nurse-day';
import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { QueueTicketService } from './queue-ticket.service';
import { Visit } from './entities/visit.entity';
import { TriageRule } from '../triage/entities/triage-rule.entity';
import { Role } from '../user/enums/role.enum';
import { VisitStatus } from './enums/visit-status.enum';
import { SymptomDeclarationDto } from './dto/symptom-declaration.dto';
import {
  assertPatientDeclarationEditable,
  recommendSymptoms,
  validateDeclaration,
} from './symptom-workflow';
import { AuditService } from '../common/audit.service';

type Actor = { id: string; role: Role };
@Injectable()
export class VisitSymptomsService {
  constructor(
    private readonly queue: QueueTicketService,
    private readonly audit: AuditService,
  ) {}

  async options() {
    return this.queue.transaction(async (manager) => {
      const rules = await manager.getRepository(TriageRule).find({ order: { symptomName: 'ASC' } });
      return rules.map(({ symptomCode, symptomName }) => ({
        code: symptomCode,
        name: symptomName,
      }));
    });
  }

  async get(id: string, actor: Actor) {
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      this.authorize(visit, actor);
      return this.response(visit, actor);
    });
  }

  async save(id: string, input: SymptomDeclarationDto, actor: Actor) {
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      this.authorize(visit, actor);
      assertNurseVisitToday(visit);
      const patient = actor.role === Role.PATIENT;
      if (patient) assertPatientDeclarationEditable(visit, actor.id);
      else if (
        visit.status !== VisitStatus.TRIAGE_PENDING ||
        !visit.triageStartedAt ||
        visit.intakeCompletedAt
      ) {
        throw new ConflictException(
          'Bắt đầu sàng lọc trước khi ghi bổ sung; không sửa bản đã hoàn tất sàng lọc.',
        );
      }
      validateDeclaration(input);
      const old = patient ? visit.patientDeclaration : visit.nurseDeclaration;
      if (input.revision !== (old?.revision ?? 0))
        throw new ConflictException(
          'Bản khai đã thay đổi ở phiên khác. Vui lòng tải lại trước khi sửa.',
        );
      const rules = await manager.getRepository(TriageRule).find();
      const known = new Set(rules.map((rule) => rule.symptomCode));
      if ((input.symptomCodes ?? []).some((code) => !known.has(code)))
        throw new ConflictException('Danh mục triệu chứng đã thay đổi. Vui lòng tải lại.');
      const declaration = {
        chiefComplaint: input.chiefComplaint?.trim() ?? '',
        symptomCodes: [...new Set(input.symptomCodes ?? [])],
        noCurrentSymptoms: !!input.noCurrentSymptoms,
        symptomOnset: input.symptomOnset,
        symptomDuration: input.symptomDuration,
        symptomSeverity: input.symptomSeverity,
        patientNote: input.patientNote?.trim(),
        completed: !!input.completed,
        revision: (old?.revision ?? 0) + 1,
        savedAt: new Date().toISOString(),
        recordedBy: actor.id,
      };
      if (patient) visit.patientDeclaration = declaration;
      else {
        visit.nurseDeclaration = declaration;
        visit.triageNurseId = actor.id;
      }
      await manager.getRepository(Visit).save(visit);
      await this.audit.log(
        {
          action: patient ? 'SAVE_PATIENT_DECLARATION' : 'SAVE_NURSE_DECLARATION',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'Visit',
          targetEntityId: id,
          metadata: { revision: declaration.revision, completed: declaration.completed },
        },
        manager,
      );
      return this.response(visit, actor);
    });
  }

  async recommendation(id: string, actor: Actor) {
    return this.queue.transaction(async (manager) => {
      const visit = await this.queue.lockVisit(manager, id);
      this.authorize(visit, actor);
      const rules = await manager
        .getRepository(TriageRule)
        .find({ relations: { targetDepartment: true } });
      const declaration = visit.nurseDeclaration ?? visit.patientDeclaration;
      return {
        ...recommendSymptoms(declaration?.symptomCodes ?? [], rules),
        revision: declaration?.revision ?? 0,
        source: visit.nurseDeclaration ? 'NURSE' : 'PATIENT',
      };
    });
  }

  private authorize(visit: Visit, actor: Actor) {
    if (actor.role === Role.PATIENT && visit.patientId !== actor.id)
      throw new ForbiddenException('Bạn chỉ được xem bản khai của mình.');
    if (![Role.PATIENT, Role.NURSE].includes(actor.role)) throw new ForbiddenException();
  }

  private response(visit: Visit, actor: Actor) {
    const editable =
      isNurseVisitToday(visit) &&
      !visit.triageStartedAt &&
      !visit.intakeCompletedAt &&
      [
        VisitStatus.HALL_WAITING,
        VisitStatus.RECEPTION_VERIFIED,
        VisitStatus.TRIAGE_PENDING,
      ].includes(visit.status);
    return {
      visitId: visit.id,
      patientDeclaration: visit.patientDeclaration ?? null,
      nurseDeclaration: actor.role === Role.NURSE ? (visit.nurseDeclaration ?? null) : undefined,
      triageStartedAt: visit.triageStartedAt ?? null,
      patientEditable: editable,
      nurseEditable:
        isNurseVisitToday(visit) &&
        !!visit.triageStartedAt &&
        !visit.intakeCompletedAt &&
        visit.status === VisitStatus.TRIAGE_PENDING,
    };
  }
}
