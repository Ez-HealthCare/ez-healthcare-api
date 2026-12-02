import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '../user/enums/role.enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { ParaclinicalResult } from './entities/paraclinical-result.entity';
import { VisitStep } from '../visit/entities/visit-step.entity';
import { Visit } from '../visit/entities/visit.entity';
import { Department } from '../department/entities/department.entity';
import { StepStatus } from '../visit/enums/step-status.enum';
import { VisitStatus } from '../visit/enums/visit-status.enum';
import { SubmitResultDto } from './dto/submit-result.dto';

@Injectable()
export class ParaclinicalService {
  constructor(
    @InjectRepository(ParaclinicalResult)
    private readonly resultRepository: Repository<ParaclinicalResult>,
    @InjectRepository(VisitStep)
    private readonly stepRepository: Repository<VisitStep>,
    @InjectRepository(Visit)
    private readonly visitRepository: Repository<Visit>,
    @InjectRepository(Department)
    private readonly departmentRepository: Repository<Department>,
  ) {}

  async getWorklist(departmentCode?: string, completed = false) {
    const query = this.stepRepository
      .createQueryBuilder('step')
      .leftJoinAndSelect('step.visit', 'visit')
      .leftJoinAndSelect('visit.patient', 'patient')
      .leftJoinAndSelect('step.department', 'dept')
      .leftJoinAndSelect('step.prerequisiteStep', 'prerequisite')
      .leftJoinAndSelect('step.order', 'clinical_order')
      .where('step.isReExam = false')
      .andWhere('step.status IN (:...statuses)', {
        statuses: completed
          ? [StepStatus.COMPLETED]
          : [StepStatus.WAITING, StepStatus.IN_PROGRESS, StepStatus.PENDING],
      });

    if (!completed)
      query.andWhere('visit.status = :activeStatus', {
        activeStatus: VisitStatus.PARACLINICAL_PENDING,
      });
    if (completed) query.take(200);
    if (departmentCode) {
      query.andWhere('dept.code = :departmentCode', { departmentCode });
    }

    const steps = await query
      .orderBy(completed ? 'step.updated_at' : 'step.created_at', completed ? 'DESC' : 'ASC')
      .getMany();

    return steps.map((s) => ({
      stepId: s.id,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      prerequisiteStepId: s.prerequisiteStepId,
      prerequisiteStatus: s.prerequisiteStep?.status ?? null,
      workingDiagnosis: s.order?.workingDiagnosis,
      doctorNotes: s.order?.doctorNotes,
      canSubmitResult:
        !completed &&
        s.visit?.status === VisitStatus.PARACLINICAL_PENDING &&
        (!s.prerequisiteStepId || s.prerequisiteStep?.status === StepStatus.COMPLETED),
      sequenceOrder: s.sequenceOrder,
      status: s.status,
      departmentCode: s.department?.code,
      departmentName: s.department?.name,
      roomType: s.department?.roomType,
      floor: s.department?.floor,
      visitId: s.visitId,
      hallTicketNumber: s.visit?.hallTicketNumber,
      clinicTicketNumber: s.visit?.clinicTicketNumber,
      patientName: s.visit?.patient?.name,
      // nationalId intentionally omitted — worklist is visible to LAB_TECHNICIAN role
      // who do not need PII to fulfill the diagnostic order
    }));
  }

  async submitResult(stepId: string, dto: SubmitResultDto, technicianId: string) {
    if (!dto.findings?.trim() && !Object.keys(dto.quantitativeValues ?? {}).length)
      throw new BadRequestException('Nhập chỉ số hoặc nội dung kết quả.');
    if (dto.isPanicValue && !dto.panicAlertDetails?.trim())
      throw new BadRequestException('Nhập chi tiết cảnh báo nguy cấp.');
    const reference = await this.stepRepository.findOneBy({ id: stepId });
    if (!reference) throw new NotFoundException('Paraclinical order step not found');
    return this.stepRepository.manager.transaction(async (manager) => {
      const visit = await manager
        .getRepository(Visit)
        .createQueryBuilder('visit')
        .setLock('pessimistic_write')
        .where('visit.id = :id', { id: reference.visitId })
        .getOne();
      if (!visit || visit.status !== VisitStatus.PARACLINICAL_PENDING) {
        throw new ConflictException(
          'Results may only be recorded while this visit is awaiting diagnostics.',
        );
      }
      const steps = manager.getRepository(VisitStep);
      const results = manager.getRepository(ParaclinicalResult);
      const step = await steps.findOne({
        where: { id: stepId },
        relations: { department: true, visit: true },
      });

      if (!step) {
        throw new NotFoundException('Paraclinical order step not found');
      }
      if (step.isReExam || step.status === StepStatus.COMPLETED) {
        throw new ConflictException('This diagnostic step is not open for result entry.');
      }
      if (step.prerequisiteStepId) {
        const prerequisite = await steps.findOneBy({ id: step.prerequisiteStepId });
        if (prerequisite?.status !== StepStatus.COMPLETED) {
          throw new ConflictException('Complete the prerequisite diagnostic step first.');
        }
      }

      let result = await results.findOne({ where: { stepId } });
      if (!result) {
        result = results.create({
          stepId,
          technicianId,
          serviceName: step.department?.name || 'Diagnostic Service',
        });
      }

      result.technicianId = technicianId;
      result.quantitativeValues = dto.quantitativeValues;
      result.findings = dto.findings;
      result.isPanicValue = !!dto.isPanicValue;
      result.panicAlertDetails = dto.panicAlertDetails;
      result.dicomImageUrls = dto.dicomImageUrls;
      result.approvedAt = new Date();

      const savedResult = await results.save(result);

      // Update step status to COMPLETED
      step.status = StepStatus.COMPLETED;
      await steps.save(step);

      // Evaluate remaining pending paraclinical steps for this visit
      const remainingSteps = await steps.count({
        where: {
          visitId: step.visitId,
          isReExam: false,
          status: Not(StepStatus.COMPLETED),
        },
      });

      let autoRecallTriggered = false;
      if (remainingSteps === 0) {
        visit.status = VisitStatus.RE_EXAM_CALLING;
        visit.isPriority = true;
        visit.priorityReason = 'Priority Recall: All diagnostic results completed';
        await manager.getRepository(Visit).save(visit);
        autoRecallTriggered = true;
      }

      return {
        resultId: savedResult.id,
        stepId: step.id,
        stepStatus: step.status,
        isPanicValue: savedResult.isPanicValue,
        panicAlertDetails: savedResult.panicAlertDetails,
        remainingDiagnosticSteps: remainingSteps,
        autoRecallTriggered,
        message: autoRecallTriggered
          ? 'Diagnostic result recorded. All tests completed! Patient automatically recalled to primary clinic.'
          : 'Diagnostic result recorded successfully.',
      };
    });
  }

  async getResult(stepId: string, caller: { id: string; role: Role }) {
    const result = await this.resultRepository.findOne({
      where: { stepId },
      relations: { step: { visit: true }, technician: true },
    });

    if (!result) {
      throw new NotFoundException(`Result for step ${stepId} not found`);
    }
    if (caller.role === Role.PATIENT && result.step?.visit?.patientId !== caller.id) {
      throw new ForbiddenException('Patients may only access their own diagnostic results.');
    }

    // Map to safe fields — never return raw entity
    return {
      resultId: result.id,
      stepId: result.stepId,
      serviceName: result.serviceName,
      quantitativeValues: result.quantitativeValues,
      findings: result.findings,
      isPanicValue: result.isPanicValue,
      panicAlertDetails: result.panicAlertDetails,
      dicomImageUrls: result.dicomImageUrls,
      approvedAt: result.approvedAt,
      stepStatus: result.step?.status,
      technician: result.technician
        ? { id: result.technician.id, name: result.technician.name }
        : undefined,
    };
  }
}
