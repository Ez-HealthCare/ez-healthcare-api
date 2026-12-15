import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';
import { Role } from '../user/enums/role.enum';
import { User } from '../database/entities/user.entity';
import { ParaclinicalResult } from './entities/paraclinical-result.entity';
import { VisitStep } from '../visit/entities/visit-step.entity';
import { Visit } from '../visit/entities/visit.entity';
import { Department } from '../department/entities/department.entity';
import { StepStatus } from '../visit/enums/step-status.enum';
import { VisitStatus } from '../visit/enums/visit-status.enum';
import { SubmitResultDto } from './dto/submit-result.dto';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../common/audit.service';
import { normalizeLabResult, sameLabResult } from './lab-result-validation';

const OPEN_STEPS = [StepStatus.PENDING, StepStatus.WAITING, StepStatus.IN_PROGRESS];

@Injectable()
export class ParaclinicalService {
  constructor(
    @InjectRepository(ParaclinicalResult)
    private readonly resultRepository: Repository<ParaclinicalResult>,
    @InjectRepository(VisitStep) private readonly stepRepository: Repository<VisitStep>,
    @InjectRepository(Visit) private readonly visitRepository: Repository<Visit>,
    @InjectRepository(Department) private readonly departmentRepository: Repository<Department>,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
  ) {}

  async getWorklist(
    departmentCode?: string,
    completed = false,
    caller?: { id: string; role: Role },
  ) {
    const query = this.stepRepository
      .createQueryBuilder('step')
      .leftJoinAndSelect('step.visit', 'visit')
      .leftJoinAndSelect('visit.patient', 'patient')
      .leftJoinAndSelect('step.department', 'dept')
      .leftJoinAndSelect('step.prerequisiteStep', 'prerequisite')
      .leftJoinAndSelect('step.order', 'clinical_order')
      .leftJoinAndSelect('step.startedBy', 'technician')
      .where('step.isReExam = false')
      .andWhere('dept."roomType" = :roomType', { roomType: 'LABORATORY' })
      .andWhere('step.status IN (:...statuses)', {
        statuses: completed ? [StepStatus.COMPLETED] : OPEN_STEPS,
      });
    if (!completed)
      query.andWhere('visit.status = :activeStatus', {
        activeStatus: VisitStatus.PARACLINICAL_PENDING,
      });
    else query.take(200);
    if (departmentCode) query.andWhere('dept.code = :departmentCode', { departmentCode });
    const steps = await query
      .orderBy(completed ? 'step.updated_at' : 'step.created_at', completed ? 'DESC' : 'ASC')
      .getMany();
    return steps.map((step) => {
      const ready =
        !step.prerequisiteStepId ||
        (step.prerequisiteStep?.visitId === step.visitId &&
          step.prerequisiteStep?.status === StepStatus.COMPLETED);
      const operating = step.department?.isActive && !step.department.archivedAt;
      const lab = caller?.role === Role.LAB_TECHNICIAN;
      return {
        stepId: step.id,
        serviceCode: step.serviceCode,
        serviceName: step.serviceName,
        createdAt: step.createdAt,
        updatedAt: step.updatedAt,
        prerequisiteStepId: step.prerequisiteStepId,
        prerequisiteStatus: step.prerequisiteStep?.status ?? null,
        workingDiagnosis: step.order?.workingDiagnosis,
        doctorNotes: step.order?.doctorNotes,
        canStart: !completed && lab && ready && operating && !step.startedById,
        canSubmitResult:
          !completed &&
          lab &&
          ready &&
          operating &&
          step.status === StepStatus.IN_PROGRESS &&
          step.startedById === caller?.id,
        blockedReason: completed
          ? null
          : !lab
            ? 'Tài khoản chỉ có quyền xem chỉ định.'
            : !operating
              ? 'Phòng xét nghiệm đang tạm dừng hoặc đã lưu trữ.'
              : !ready
                ? 'Cần hoàn tất bước tiên quyết trước.'
                : step.startedById && step.startedById !== caller?.id
                  ? 'Chỉ định đang do kỹ thuật viên khác thực hiện.'
                  : null,
        startedAt: step.startedAt ?? null,
        startedBy: step.startedBy ? { id: step.startedBy.id, name: step.startedBy.name } : null,
        sequenceOrder: step.sequenceOrder,
        status: step.status,
        departmentCode: step.department?.code,
        departmentName: step.department?.name,
        roomType: step.department?.roomType,
        floor: step.department?.floor,
        visitId: step.visitId,
        hallTicketNumber: step.visit?.hallTicketNumber,
        clinicTicketNumber: step.visit?.clinicTicketNumber,
        patientName: step.visit?.patient?.name,
        isPriority: !!step.visit?.isPriority,
        priorityReason: step.visit?.priorityReason ?? null,
      };
    });
  }

  private async assertTechnician(manager: EntityManager, id: string) {
    await manager.query('SELECT pg_advisory_xact_lock(179222, 1)');
    const user = await manager
      .getRepository(User)
      .createQueryBuilder('user')
      .where('user.id = :id', { id })
      .getOne();
    if (!user?.isActive || user.role !== Role.LAB_TECHNICIAN)
      throw new ForbiddenException(
        'Chỉ kỹ thuật viên xét nghiệm đang hoạt động được thực hiện hoặc trả kết quả.',
      );
  }

  private async lockContext(manager: EntityManager, stepId: string) {
    const repo = manager.getRepository(VisitStep);
    const reference = await repo.findOneBy({ id: stepId });
    if (!reference) throw new NotFoundException('Không tìm thấy chỉ định.');
    // Same lock order as order replacement and result submission: Visit, then Step.
    const visit = await manager
      .getRepository(Visit)
      .createQueryBuilder('visit')
      .setLock('pessimistic_write')
      .where('visit.id = :id', { id: reference.visitId })
      .getOne();
    const step = await repo.findOne({
      where: { id: stepId },
      relations: { department: true, order: true },
    });
    if (!visit || !step || step.visitId !== visit.id)
      throw new NotFoundException('Chỉ định không còn tồn tại.');
    return { visit, step, repo };
  }

  private async assertOpen(manager: EntityManager, visit: Visit, step: VisitStep) {
    if (
      visit.status !== VisitStatus.PARACLINICAL_PENDING ||
      step.isReExam ||
      !OPEN_STEPS.includes(step.status)
    )
      throw new ConflictException('Lượt khám hoặc chỉ định không còn chờ thực hiện xét nghiệm.');
    if (
      step.department?.roomType !== 'LABORATORY' ||
      !step.department.isActive ||
      step.department.archivedAt
    )
      throw new ConflictException('Phòng xét nghiệm không còn hoạt động.');
    if (step.prerequisiteStepId) {
      const previous = await manager
        .getRepository(VisitStep)
        .findOneBy({ id: step.prerequisiteStepId });
      if (previous?.visitId !== visit.id || previous.status !== StepStatus.COMPLETED)
        throw new ConflictException('Cần hoàn tất bước tiên quyết trước.');
    }
  }

  async startExecution(stepId: string, technicianId: string) {
    return this.stepRepository.manager.transaction(async (manager) => {
      const { visit, step, repo } = await this.lockContext(manager, stepId);
      await this.assertTechnician(manager, technicianId);
      await this.assertOpen(manager, visit, step);
      if (step.startedById && step.startedById !== technicianId)
        throw new ConflictException(
          'Chỉ định đã được kỹ thuật viên khác bắt đầu. Vui lòng tải lại.',
        );
      const replayed = !!step.startedAt;
      if (!replayed) {
        step.startedAt = new Date();
        step.startedById = technicianId;
        step.status = StepStatus.IN_PROGRESS;
        await repo.save(step);
        await this.audit.log(
          {
            action: 'START_LAB_EXECUTION',
            actorId: technicianId,
            actorRole: Role.LAB_TECHNICIAN,
            targetEntityType: 'VisitStep',
            targetEntityId: step.id,
            metadata: {
              visitId: visit.id,
              departmentId: step.departmentId,
              startedAt: step.startedAt.toISOString(),
            },
          },
          manager,
        );
        await this.notifications.create(
          {
            userId: visit.patientId,
            visitId: visit.id,
            type: 'LAB_STARTED',
            title: 'Đang thực hiện xét nghiệm',
            message: `Kỹ thuật viên đã bắt đầu thực hiện tại ${step.department.name}.`,
            metadata: { stepId: step.id, departmentCode: step.department.code },
          },
          manager,
        );
      }
      return {
        stepId: step.id,
        status: step.status,
        startedAt: step.startedAt,
        startedById: step.startedById,
        replayed,
      };
    });
  }

  async submitResult(stepId: string, dto: SubmitResultDto, technicianId: string) {
    const input = normalizeLabResult(dto);
    return this.stepRepository.manager.transaction(async (manager) => {
      const { visit, step, repo } = await this.lockContext(manager, stepId);
      await this.assertTechnician(manager, technicianId);
      const results = manager.getRepository(ParaclinicalResult);
      const existing = await results.findOne({ where: { stepId } });
      if (existing?.approvedAt) {
        if (existing.technicianId !== technicianId || !sameLabResult(existing, input))
          throw new ConflictException('Kết quả đã chốt; không thể ghi đè.');
        return this.submissionResponse(manager, step, existing, true);
      }
      await this.assertOpen(manager, visit, step);
      if (step.status !== StepStatus.IN_PROGRESS || !step.startedAt)
        throw new ConflictException('Hãy bắt đầu thực hiện trước khi trả kết quả.');
      if (step.startedById !== technicianId)
        throw new ForbiddenException('Chỉ kỹ thuật viên đã bắt đầu chỉ định được trả kết quả.');
      const result = results.create({
        ...existing,
        ...input,
        stepId,
        technicianId,
        serviceName: step.serviceName ?? step.department.name,
        approvedAt: new Date(),
      });
      const saved = await results.save(result);
      step.status = StepStatus.COMPLETED;
      await repo.save(step);
      await repo.update(
        {
          visitId: step.visitId,
          prerequisiteStepId: step.id,
          isReExam: false,
          status: StepStatus.PENDING,
        },
        { status: StepStatus.WAITING },
      );
      const response = await this.submissionResponse(manager, step, saved, false);
      if (response.remainingDiagnosticSteps === 0) {
        visit.status = VisitStatus.RE_EXAM_CALLING;
        visit.isPriority = true;
        visit.priorityReason = 'Đã đủ kết quả xét nghiệm, chờ khám lại';
        await manager.getRepository(Visit).save(visit);
      }
      const doctorId = visit.currentDoctorId ?? step.order?.doctorId;
      if (doctorId)
        await this.notifications.create(
          {
            userId: doctorId,
            visitId: visit.id,
            type: input.isPanicValue ? 'LAB_CRITICAL_RESULT' : 'LAB_RESULT_READY',
            title: input.isPanicValue
              ? 'Kết quả xét nghiệm có cảnh báo nguy cấp'
              : 'Đã có kết quả xét nghiệm',
            message: input.isPanicValue
              ? 'Kết quả có cảnh báo nguy cấp. Vui lòng xem nội dung và đánh giá người bệnh.'
              : response.autoRecallTriggered
                ? 'Đã đủ kết quả xét nghiệm; lượt khám đang chờ khám lại.'
                : 'Một kết quả đã được trả; còn bước chưa hoàn tất.',
            metadata: { stepId: step.id, departmentCode: step.department.code },
          },
          manager,
        );
      await this.notifications.create(
        {
          userId: visit.patientId,
          visitId: visit.id,
          type: response.autoRecallTriggered ? 'RE_EXAM_READY' : 'LAB_RESULT_READY',
          title: response.autoRecallTriggered
            ? 'Mời quay lại phòng khám'
            : 'Đã có thêm kết quả xét nghiệm',
          message: response.autoRecallTriggered
            ? 'Đã đủ kết quả xét nghiệm. Vui lòng quay lại phòng khám và theo dõi hướng dẫn của bác sĩ.'
            : `Còn ${response.remainingDiagnosticSteps} chỉ định chưa hoàn tất. Xem hành trình để biết bước tiếp theo.`,
          metadata: {
            stepId: step.id,
            remainingDiagnosticSteps: response.remainingDiagnosticSteps,
          },
        },
        manager,
      );
      await this.audit.log(
        {
          action: 'SUBMIT_LAB_RESULT',
          actorId: technicianId,
          actorRole: Role.LAB_TECHNICIAN,
          targetEntityType: 'VisitStep',
          targetEntityId: step.id,
          metadata: {
            visitId: visit.id,
            resultId: saved.id,
            isPanicValue: saved.isPanicValue,
            remainingDiagnosticSteps: response.remainingDiagnosticSteps,
          },
        },
        manager,
      );
      return response;
    });
  }

  private async submissionResponse(
    manager: EntityManager,
    step: VisitStep,
    result: ParaclinicalResult,
    replayed: boolean,
  ) {
    const remainingDiagnosticSteps = await manager.getRepository(VisitStep).count({
      where: {
        visitId: step.visitId,
        isReExam: false,
        status: Not(StepStatus.COMPLETED),
      },
    });
    return {
      resultId: result.id,
      stepId: step.id,
      stepStatus: step.status,
      approvedAt: result.approvedAt,
      isPanicValue: result.isPanicValue,
      remainingDiagnosticSteps,
      autoRecallTriggered: remainingDiagnosticSteps === 0,
      replayed,
    };
  }

  async getResult(stepId: string, caller: { id: string; role: Role }) {
    const result = await this.resultRepository.findOne({
      where: { stepId },
      relations: {
        step: { visit: true, startedBy: true },
        technician: true,
      },
    });
    if (!result) throw new NotFoundException('Chưa có kết quả đã lưu cho chỉ định này.');
    if (caller.role === Role.PATIENT && result.step?.visit?.patientId !== caller.id)
      throw new ForbiddenException('Người bệnh chỉ được xem kết quả của mình.');
    return {
      resultId: result.id,
      stepId: result.stepId,
      serviceName: result.serviceName,
      quantitativeValues: result.quantitativeValues,
      findings: result.findings,
      resultSummary: result.resultSummary,
      isPanicValue: result.isPanicValue,
      panicAlertDetails: result.panicAlertDetails,
      dicomImageUrls: result.dicomImageUrls,
      approvedAt: result.approvedAt,
      startedAt: result.step?.startedAt ?? null,
      stepStatus: result.step?.status,
      technician: result.technician
        ? { id: result.technician.id, name: result.technician.name }
        : undefined,
    };
  }
}
