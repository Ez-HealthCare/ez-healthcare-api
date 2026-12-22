import { SystemConfig } from '../admin/entities/system-config.entity';
import { QUEUE_PRIORITY_CONFIG_KEY } from '../common/constants/clinical.constants';
import { resolveQueuePriorityConfig, routeHeuristicCost } from '../common/queue-priority-config';
import { labWait } from './lab-wait';
import { NotificationService } from '../notification/notification.service';
import { DiagnosticService } from '../department/entities/diagnostic-service.entity';
import { ParaclinicalResult } from '../paraclinical/entities/paraclinical-result.entity';
import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Visit } from '../visit/entities/visit.entity';
import { VisitOrder } from '../visit/entities/visit-order.entity';
import { VisitStep } from '../visit/entities/visit-step.entity';
import { Department } from '../department/entities/department.entity';
import { DEPARTMENT_CODES } from '../common/constants/clinical.constants';
import { TriageRule } from './entities/triage-rule.entity';
import { StepStatus } from '../visit/enums/step-status.enum';
import { VisitStatus } from '../visit/enums/visit-status.enum';
import { assertTransition } from '../visit/visit-state-machine';

export interface DagEdge {
  from: string;
  to: string;
  type: string;
  reason: string;
}

export function runKahnAlgorithm(
  vertices: string[],
  edges: DagEdge[],
  cost?: (candidate: string, previous?: string) => number,
): { isAcyclic: boolean; sortedOrder?: string[]; error?: string } {
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  vertices.forEach((v) => {
    inDegree.set(v, 0);
    adjacency.set(v, []);
  });

  edges.forEach((e) => {
    if (inDegree.has(e.to)) {
      inDegree.set(e.to, inDegree.get(e.to)! + 1);
    }
    if (adjacency.has(e.from)) {
      adjacency.get(e.from)!.push(e.to);
    }
  });

  const queue: string[] = [];
  inDegree.forEach((degree, vertex) => {
    if (degree === 0) queue.push(vertex);
  });

  const sorted: string[] = [];
  while (queue.length > 0) {
    if (cost) {
      const prev = sorted[sorted.length - 1];
      queue.sort((a, b) => cost(a, prev) - cost(b, prev) || a.localeCompare(b));
    }
    const current = queue.shift()!;
    sorted.push(current);

    const neighbors = adjacency.get(current) || [];
    for (const neighbor of neighbors) {
      inDegree.set(neighbor, inDegree.get(neighbor)! - 1);
      if (inDegree.get(neighbor) === 0) {
        queue.push(neighbor);
      }
    }
  }

  if (sorted.length !== vertices.length) {
    return {
      isAcyclic: false,
      error:
        'Cyclic dependency detected in clinical orders. Order graph must be directed and acyclic.',
    };
  }

  return {
    isAcyclic: true,
    sortedOrder: sorted,
  };
}

interface ClinicalOrderInput {
  orders: string[];
  workingDiagnosis?: string;
  pregnancySuspected?: boolean;
  symptoms?: string[];
  doctorNotes?: string;
}

interface RequestedDiagnostic {
  code: string;
  service?: { code: string; name: string; room: string };
}

@Injectable()
export class TriageDagService {
  constructor(
    @InjectRepository(Visit)
    private readonly visitRepository: Repository<Visit>,
    @InjectRepository(VisitOrder)
    private readonly orderRepository: Repository<VisitOrder>,
    @InjectRepository(VisitStep)
    private readonly stepRepository: Repository<VisitStep>,
    @InjectRepository(Department)
    private readonly departmentRepository: Repository<Department>,
    @InjectRepository(TriageRule)
    private readonly ruleRepository: Repository<TriageRule>,
    private readonly notifications: NotificationService,
  ) {}

  async processClinicalOrders(visitId: string, doctorId: string, dto: ClinicalOrderInput) {
    return this.visitRepository.manager.transaction(async (manager) => {
      const visit = await this.loadAndValidateVisitForOrder(manager, visitId, doctorId);

      // 1. STAT Emergency Protocol Intercept
      const isStat = await this.isStatEmergency(manager, dto.symptoms);
      const targetStatus = isStat
        ? VisitStatus.EMERGENCY_DISPATCHED
        : VisitStatus.PARACLINICAL_PENDING;
      assertTransition(visit.status, targetStatus);

      if (isStat) {
        return this.dispatchStatEmergencyOrder(manager, visit, doctorId, dto);
      }

      // 2. Diagnostic Catalog Resolution & Radiation Hazard Intercept
      const requested = await this.resolveRequestedDiagnostics(manager, dto);
      const clinicCode =
        visit.currentDepartment?.code ??
        visit.initialDepartment?.code ??
        DEPARTMENT_CODES.GENERAL_MEDICINE;

      // 3. Build DAG, Validate Acyclicity & Room Availability
      const depts = await manager.getRepository(Department).find();
      const deptMap = new Map(depts.map((d) => [d.code, d]));
      const { cleanOrders, vertices, edges, initialOrder } = this.buildAndValidateOrderGraph(
        clinicCode,
        dto.orders,
        requested,
        deptMap,
      );

      // 4. Guard Against Overwriting Active/Completed Steps
      const { priorSteps, appendRound } = await this.resolveAppendRoundAndGuardPriorSteps(
        manager,
        visitId,
      );

      // 5. Compute Optimal Lab Route & Persist Order + Steps
      const rooms = await this.computeOptimalRoomOrder(
        manager,
        visitId,
        clinicCode,
        cleanOrders,
        vertices,
        edges,
        initialOrder,
        deptMap,
      );

      return this.persistOrderAndSteps(manager, {
        visit,
        doctorId,
        dto,
        clinicCode,
        requested,
        rooms,
        edges,
        deptMap,
        priorSteps,
        appendRound,
      });
    });
  }

  private async loadAndValidateVisitForOrder(
    manager: EntityManager,
    visitId: string,
    doctorId: string,
  ): Promise<Visit> {
    const visitRepository = manager.getRepository(Visit);
    // Serialize order changes with result entry and visit conclusion.
    await visitRepository.findOne({
      where: { id: visitId },
      lock: { mode: 'pessimistic_write' },
    });
    const visit = await visitRepository.findOne({
      where: { id: visitId },
      relations: { initialDepartment: true, currentDepartment: true, vital: true },
    });
    if (!visit) {
      throw new NotFoundException(`Visit with ID ${visitId} not found`);
    }
    if (visit.currentDoctorId !== doctorId || visit.status !== VisitStatus.IN_EXAMINATION) {
      throw new ForbiddenException('Only the doctor examining this visit may create orders.');
    }
    if (!visit.vital) {
      throw new BadRequestException(
        'Mandatory vital signs must be recorded before clinical orders can be submitted.',
      );
    }
    return visit;
  }

  private async isStatEmergency(manager: EntityManager, symptoms?: string[]): Promise<boolean> {
    const redFlagRules = await manager
      .getRepository(TriageRule)
      .find({ where: { isRedFlag: true } });
    const redFlagCodes = new Set(redFlagRules.map((r) => r.symptomCode));
    return (symptoms || []).some((s) => redFlagCodes.has(s));
  }

  private async dispatchStatEmergencyOrder(
    manager: EntityManager,
    visit: Visit,
    doctorId: string,
    dto: ClinicalOrderInput,
  ) {
    const emergencyDept = await manager.getRepository(Department).findOne({
      where: { code: DEPARTMENT_CODES.EMERGENCY },
    });
    visit.status = VisitStatus.EMERGENCY_DISPATCHED;
    visit.currentDepartmentId = emergencyDept ? emergencyDept.id : visit.initialDepartmentId;
    await manager.getRepository(Visit).save(visit);

    const orderRepository = manager.getRepository(VisitOrder);
    let order = await orderRepository.findOne({ where: { visitId: visit.id } });
    if (!order) {
      order = orderRepository.create({
        visitId: visit.id,
        doctorId,
        workingDiagnosis: dto.workingDiagnosis,
        isStat: true,
        pregnancySuspected: !!dto.pregnancySuspected,
        doctorNotes: dto.doctorNotes,
      });
    } else {
      order.isStat = true;
    }
    await orderRepository.save(order);

    return {
      isStatEmergency: true,
      destinationRoom: DEPARTMENT_CODES.EMERGENCY,
      alert: '🚨 STAT EMERGENCY PROTOCOL ACTIVATED: Immediate transfer to P.001 Emergency Unit!',
    };
  }

  private async resolveRequestedDiagnostics(
    manager: EntityManager,
    dto: ClinicalOrderInput,
  ): Promise<RequestedDiagnostic[]> {
    const catalog = await manager
      .getRepository(DiagnosticService)
      .createQueryBuilder('service')
      .innerJoinAndSelect('service.department', 'room')
      .where('service.code IN (:...codes) OR room.code IN (:...codes)', { codes: dto.orders })
      .setLock('pessimistic_read')
      .getMany();

    const requested: RequestedDiagnostic[] = [...new Set(dto.orders)].map((code) => {
      const entry = catalog.find((s) => s.code === code);
      if (!entry) {
        if (code.startsWith('LAB_') || catalog.some((s) => s.department.code === code))
          throw new ConflictException(
            'Hãy tải lại danh mục và chọn một dịch vụ CLS đang hoạt động.',
          );
        return { code, service: undefined };
      }
      if (!entry.isActive) throw new ConflictException('Dịch vụ đã tạm dừng. Vui lòng chọn lại.');
      return {
        code,
        service: { code: entry.code, name: entry.name, room: entry.department.code },
      };
    });

    const roomCodes = requested.map((item) => item.service?.room ?? item.code);
    if (dto.pregnancySuspected && roomCodes.includes(DEPARTMENT_CODES.CHEST_XRAY)) {
      throw new UnprocessableEntityException(
        'RADIATION HAZARD: Chest X-Ray P.302 is contraindicated for pregnant patients. Please substitute with Ultrasound or MRI.',
      );
    }

    return requested;
  }

  private buildAndValidateOrderGraph(
    clinicCode: string,
    rawOrders: string[],
    requested: RequestedDiagnostic[],
    deptMap: Map<string, Department>,
  ) {
    const cleanOrders = [...new Set(requested.map((item) => item.service?.room ?? item.code))];
    if (
      !cleanOrders.length ||
      cleanOrders.includes(clinicCode) ||
      requested.some((item) => item.service && rawOrders.includes(item.service.room))
    ) {
      throw new BadRequestException(
        'Hãy chọn dịch vụ cụ thể hoặc mã phòng, không chọn cả hai cho cùng phòng.',
      );
    }

    const vertices = [...cleanOrders, clinicCode];
    const edges: DagEdge[] = cleanOrders.map((o) => ({
      from: o,
      to: clinicCode,
      type: 'CONCLUSION_DEPENDENCY',
      reason: 'Diagnostic test must conclude at primary consultation clinic',
    }));

    // Physiological prerequisite: Abdominal Ultrasound P.104 before Urinalysis P.203
    if (
      cleanOrders.includes(DEPARTMENT_CODES.ULTRASOUND) &&
      cleanOrders.includes(DEPARTMENT_CODES.URINALYSIS)
    ) {
      edges.push({
        from: DEPARTMENT_CODES.ULTRASOUND,
        to: DEPARTMENT_CODES.URINALYSIS,
        type: 'PHYSIOLOGICAL_PREREQUISITE',
        reason: 'Abdominal ultrasound requires full bladder prior to urinalysis voiding',
      });
    }

    const validation = runKahnAlgorithm(vertices, edges);
    if (!validation.isAcyclic) {
      throw new BadRequestException(validation.error);
    }

    for (const code of vertices) {
      const room = deptMap.get(code);
      if (code !== clinicCode && room && room.roomType !== 'LABORATORY')
        throw new BadRequestException('Điểm thực hiện phải là phòng cận lâm sàng.');
      if (!room?.isActive || room.archivedAt)
        throw new ConflictException(
          'Phòng ' + code + ' đang tạm dừng hoặc đã lưu trữ; không thể tạo chỉ định mới.',
        );
    }

    return { cleanOrders, vertices, edges, initialOrder: validation.sortedOrder! };
  }

  private async resolveAppendRoundAndGuardPriorSteps(manager: EntityManager, visitId: string) {
    const priorSteps = await manager.getRepository(VisitStep).find({ where: { visitId } });
    const appendRound =
      priorSteps.some((step) => step.isReExam && step.status === StepStatus.IN_PROGRESS) &&
      priorSteps.some((step) => !step.isReExam) &&
      priorSteps
        .filter((step) => !step.isReExam)
        .every((step) => step.status === StepStatus.COMPLETED);

    if (priorSteps.length && !appendRound) {
      const results = await manager
        .getRepository(ParaclinicalResult)
        .createQueryBuilder('result')
        .innerJoin('result.step', 'step')
        .where('step.visit_id = :visitId', { visitId })
        .getCount();
      if (
        results ||
        priorSteps.some((step) =>
          [StepStatus.IN_PROGRESS, StepStatus.COMPLETED].includes(step.status),
        )
      ) {
        throw new ConflictException(
          'Chỉ định đã được thực hiện hoặc có kết quả; không thể xóa để tạo lại.',
        );
      }
    }

    return { priorSteps, appendRound };
  }

  private async computeOptimalRoomOrder(
    manager: EntityManager,
    visitId: string,
    clinicCode: string,
    cleanOrders: string[],
    vertices: string[],
    edges: DagEdge[],
    initialOrder: string[],
    deptMap: Map<string, Department>,
  ): Promise<string[]> {
    if (cleanOrders.filter((code) => !edges.some((e) => e.to === code)).length <= 1) {
      return initialOrder;
    }
    const config = await manager
      .getRepository(SystemConfig)
      .findOne({ where: { configKey: QUEUE_PRIORITY_CONFIG_KEY } });
    const weights = resolveQueuePriorityConfig(config?.configValue);
    const wait = await labWait(
      manager.getRepository(VisitStep),
      visitId,
      cleanOrders.map((code) => deptMap.get(code)!.id),
    );
    return runKahnAlgorithm(vertices, edges, (code, prev = clinicCode) => {
      const room = deptMap.get(code)!;
      return routeHeuristicCost(
        wait(room),
        Math.abs(room.floor - deptMap.get(prev)!.floor),
        weights,
      );
    }).sortedOrder!;
  }

  private async persistOrderAndSteps(
    manager: EntityManager,
    params: {
      visit: Visit;
      doctorId: string;
      dto: ClinicalOrderInput;
      clinicCode: string;
      requested: RequestedDiagnostic[];
      rooms: string[];
      edges: DagEdge[];
      deptMap: Map<string, Department>;
      priorSteps: VisitStep[];
      appendRound: boolean;
    },
  ) {
    const {
      visit,
      doctorId,
      dto,
      clinicCode,
      requested,
      rooms,
      edges,
      deptMap,
      priorSteps,
      appendRound,
    } = params;
    const orderRepository = manager.getRepository(VisitOrder);
    const stepRepository = manager.getRepository(VisitStep);

    let order = await orderRepository.findOne({ where: { visitId: visit.id } });
    if (!order) {
      order = orderRepository.create({
        visitId: visit.id,
        doctorId,
        workingDiagnosis: dto.workingDiagnosis,
        isStat: false,
        pregnancySuspected: !!dto.pregnancySuspected,
        doctorNotes: dto.doctorNotes,
      });
    } else {
      order.workingDiagnosis = dto.workingDiagnosis;
      order.isStat = false;
      order.doctorNotes = appendRound
        ? [order.doctorNotes, dto.doctorNotes ? 'Bổ sung sau CLS:\n' + dto.doctorNotes : undefined]
            .filter(Boolean)
            .join('\n\n')
        : dto.doctorNotes;
    }
    const savedOrder = await orderRepository.save(order);

    // Remove old steps for idempotency or close prior re-exam step when appending
    if (!appendRound) {
      await stepRepository.delete({ visitId: visit.id });
    } else {
      for (const previous of priorSteps.filter(
        (step) => step.isReExam && step.status !== StepStatus.COMPLETED,
      )) {
        previous.status = StepStatus.COMPLETED;
        await stepRepository.save(previous);
      }
    }

    const sequenceOffset = appendRound
      ? Math.max(...priorSteps.map((step) => step.sequenceOrder))
      : 0;

    // Preserve the room DAG but persist one result-bearing step per requested service.
    const plan = rooms.flatMap((room) =>
      room === clinicCode
        ? [{ room, service: undefined }]
        : requested
            .filter((item) => (item.service?.room ?? item.code) === room)
            .map((item) => ({ room, service: item.service })),
    );
    const sortedOrder = plan.map((item) => item.service?.code ?? item.room);
    const serviceEdges = edges.flatMap((edge) =>
      plan
        .filter((entry) => entry.room === edge.from)
        .flatMap((from) =>
          plan
            .filter((entry) => entry.room === edge.to)
            .map((to) => ({
              ...edge,
              from: from.service?.code ?? from.room,
              to: to.service?.code ?? to.room,
            })),
        ),
    );

    const savedStepsMap = new Map<string, VisitStep>();
    for (let i = 0; i < sortedOrder.length; i++) {
      const { room: code, service } = plan[i];
      const dept = deptMap.get(code);
      if (!dept) continue;

      const step = stepRepository.create({
        visitId: visit.id,
        orderId: savedOrder.id,
        departmentId: dept.id,
        sequenceOrder: sequenceOffset + i + 1,
        serviceCode: service?.code,
        serviceName: service?.name,
        status: edges.some((edge) => edge.to === code) ? StepStatus.PENDING : StepStatus.WAITING,
        isReExam: code === clinicCode,
      });
      savedStepsMap.set(sortedOrder[i], await stepRepository.save(step));
    }

    for (const edge of serviceEdges) {
      const targetStep = savedStepsMap.get(edge.to);
      const sourceStep = savedStepsMap.get(edge.from);
      if (targetStep && sourceStep && !targetStep.prerequisiteStepId) {
        targetStep.prerequisiteStepId = sourceStep.id;
        await stepRepository.save(targetStep);
      }
    }

    await this.notifications.create(
      {
        userId: visit.patientId,
        visitId: visit.id,
        type: 'LAB_ORDERED',
        eventKey: savedStepsMap.get(clinicCode)!.id,
        title: appendRound ? 'Có chỉ định CLS bổ sung' : 'Có chỉ định cận lâm sàng',
        message: `Bạn có ${requested.length} chỉ định mới. Xem hành trình để biết phòng thực hiện.`,
      },
      manager,
    );

    visit.status = VisitStatus.PARACLINICAL_PENDING;
    visit.currentDoctorId = doctorId;
    await manager.getRepository(Visit).save(visit);

    return {
      isStatEmergency: false,
      isAcyclic: true,
      sortedOrder,
      edges: serviceEdges,
      stepsCount: sortedOrder.length,
    };
  }
}
