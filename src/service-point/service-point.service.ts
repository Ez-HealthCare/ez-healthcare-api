import { pointClosureCheck, PointRecord } from './point-closure';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../common/audit.service';
import { PointInput, PointStatusInput, NurseShiftInput } from './dto';
import { PointActor } from './triage-point-policy';
import { isPastAdminShift } from '../admin/schedule-policy';
@Injectable()
export class ServicePointService {
  constructor(
    private readonly db: DataSource,
    private readonly audit: AuditService,
  ) {}
  list() {
    return this.db.query(
      'SELECT id,kind,code,name,location,status,archived_at AS "archivedAt" FROM service_points ORDER BY kind,code',
    );
  }
  async transaction<T>(fn: (m: EntityManager) => Promise<T>) {
    return this.db.transaction(async (m) => {
      // Common order also used when creating reception assignments and claiming nurse desks.
      await m.query("SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))");
      await m.query("SELECT pg_advisory_xact_lock(hashtext('triage-ready-queue'))");
      await m.query('SELECT pg_advisory_xact_lock(179222,1)');
      return fn(m);
    });
  }
  async point(input: PointInput, actor: PointActor, id?: string) {
    return this.transaction(async (m) => {
      if (!input.name.trim()) throw new BadRequestException('Nhập tên điểm phục vụ.');
      if (!input.location?.trim()) throw new BadRequestException('Vui lòng nhập vị trí / tầng.');
      let previous: { name: string; location: string } | undefined;
      if (id) {
        const [old] = await m.query('SELECT * FROM service_points WHERE id=$1', [id]);
        if (!old) throw new NotFoundException();
        if (old.status === 'ARCHIVED')
          throw new ConflictException(
            'Điểm đã lưu trữ. Khôi phục về Tạm dừng trước khi chỉnh sửa.',
          );
        previous = { name: old.name, location: old.location };
        if (old.kind !== input.kind || old.code !== input.code)
          throw new ConflictException('Loại và mã điểm được giữ cố định để bảo toàn lịch sử.');
      }
      const [duplicate] = await m.query(
        'SELECT id FROM service_points WHERE kind=$1 AND code=$2 AND ($3::uuid IS NULL OR id<>$3)',
        [input.kind, input.code, id ?? null],
      );
      if (duplicate) throw new ConflictException('Mã đã tồn tại trong loại điểm này.');
      const [saved] = id
        ? await m.query(
            'WITH saved AS (UPDATE service_points SET name=$2,location=$3,updated_at=now() WHERE id=$1 RETURNING *) SELECT * FROM saved',
            [id, input.name.trim(), input.location?.trim() ?? ''],
          )
        : await m.query(
            'INSERT INTO service_points(kind,code,name,location) VALUES($1,$2,$3,$4) RETURNING *',
            [input.kind, input.code, input.name.trim(), input.location?.trim() ?? ''],
          );
      await this.log(m, actor, id ? 'UPDATE_SERVICE_POINT' : 'CREATE_SERVICE_POINT', saved.id, {
        kind: saved.kind,
        code: saved.code,
        previous,
        current: { name: saved.name, location: saved.location },
      });
      return saved;
    });
  }
  async closureCheck(id: string) {
    return this.transaction(async (manager) => {
      const [point] = await manager.query('SELECT * FROM service_points WHERE id=$1', [id]);
      if (!point) throw new NotFoundException('Không tìm thấy điểm phục vụ.');
      return pointClosureCheck(manager, point);
    });
  }
  async status(id: string, input: PointStatusInput, actor: PointActor) {
    return this.transaction(async (m) => {
      const [point]: PointRecord[] = await m.query(
        'SELECT * FROM service_points WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (!point) throw new NotFoundException('Không tìm thấy điểm phục vụ.');
      if (point.status === input.status) return point;
      if (input.expectedStatus && point.status !== input.expectedStatus)
        throw new ConflictException(
          'Trạng thái đã thay đổi ở phiên khác. Tải lại danh sách trước khi tiếp tục.',
        );
      if (point.status === 'ACTIVE' && input.status === 'ARCHIVED')
        throw new ConflictException('Cần tạm dừng điểm phục vụ trước khi lưu trữ.');
      if (point.status === 'ARCHIVED' && input.status !== 'PAUSED')
        throw new ConflictException('Khôi phục điểm về Tạm dừng trước khi mở lại.');
      if (point.status !== 'ARCHIVED' && input.status !== 'ACTIVE') {
        const check = await pointClosureCheck(m, point);
        if (!check.canPause)
          throw new ConflictException({ message: check.blockers.join(' '), closureCheck: check });
      }
      const archivedAt = input.status === 'ARCHIVED' ? new Date() : null;
      const [saved] = await m.query(
        'WITH saved AS (UPDATE service_points SET status=$2,archived_at=$3,updated_at=now() WHERE id=$1 RETURNING *) SELECT * FROM saved',
        [id, input.status, archivedAt],
      );
      const action =
        input.status === 'ARCHIVED'
          ? 'ARCHIVE_SERVICE_POINT'
          : point.status === 'ARCHIVED'
            ? 'RESTORE_SERVICE_POINT'
            : input.status === 'ACTIVE'
              ? 'RESUME_SERVICE_POINT'
              : 'PAUSE_SERVICE_POINT';
      await this.log(m, actor, action, id, { from: point.status, to: input.status, archivedAt });
      return saved;
    });
  }
  nurseShifts() {
    return this.db.query(
      `SELECT s.id,s.point_id AS "pointId",s.nurse_id AS "nurseId",s.shift_date::text AS "shiftDate",s.shift_type AS "shiftType",s.shift_starts_at AS "shiftStartsAt",s.shift_ends_at AS "shiftEndsAt",s.accepting_calls AS "acceptingCalls",p.name AS "pointName",p.code,p.location,u.name AS "nurseName",EXISTS(SELECT 1 FROM visits v WHERE v.triage_desk_shift_id=s.id) AS "hasActivity" FROM nurse_desk_shifts s JOIN service_points p ON p.id=s.point_id JOIN users u ON u.id=s.nurse_id ORDER BY s.shift_date DESC,p.code LIMIT 1000`,
    );
  }
  async createNurseShift(input: NurseShiftInput, actor: PointActor) {
    return this.transaction(async (m) => {
      if (isPastAdminShift(input.shiftDate, input.shiftType))
        throw new ConflictException('Không phân công ca đã kết thúc.');
      const [point] = await m.query(
        "SELECT id FROM service_points WHERE id=$1 AND kind='TRIAGE' AND status='ACTIVE'",
        [input.pointId],
      );
      const [nurse] = await m.query(
        `SELECT id, "mustChangePassword" FROM account_roles WHERE id=$1 AND role='NURSE' AND "isActive"=true`,
        [input.nurseId],
      );
      if (!point || !nurse)
        throw new BadRequestException('Chọn bàn hoạt động và Điều dưỡng đang hoạt động.');
      if (nurse.mustChangePassword)
        throw new ConflictException(
          'Nhân viên chưa đổi mật khẩu kích hoạt tài khoản, chưa thể xếp lịch trực.',
        );
      const [existing] = await m.query(
        'SELECT id FROM nurse_desk_shifts WHERE shift_date=$1 AND shift_type=$2 AND (point_id=$3 OR nurse_id=$4)',
        [input.shiftDate, input.shiftType, input.pointId, input.nurseId],
      );
      if (existing)
        throw new ConflictException('Bàn hoặc Điều dưỡng đã có phân công trong ngày/ca này.');
      const [saved] = await m.query(
        'INSERT INTO nurse_desk_shifts(point_id,nurse_id,shift_date,shift_type) VALUES($1,$2,$3,$4) RETURNING *',
        [input.pointId, input.nurseId, input.shiftDate, input.shiftType],
      );
      await this.log(m, actor, 'CREATE_NURSE_SHIFT', saved.id, { ...input });
      return saved;
    });
  }
  async deleteNurseShift(id: string, actor: PointActor) {
    return this.transaction(async (m) => {
      const [shift] = await m.query('SELECT * FROM nurse_desk_shifts WHERE id=$1', [id]);
      if (!shift) throw new NotFoundException();
      const [used] = await m.query('SELECT id FROM visits WHERE triage_desk_shift_id=$1 LIMIT 1', [
        id,
      ]);
      if (used || new Date(shift.shift_ends_at) <= new Date())
        throw new ConflictException(
          'Không hủy ca đã kết thúc hoặc đã phục vụ bệnh nhân. Dừng nhận lượt mới để giữ lịch sử.',
        );
      await m.query('DELETE FROM nurse_desk_shifts WHERE id=$1', [id]);
      await this.log(m, actor, 'DELETE_NURSE_SHIFT', id, {});
      return { id };
    });
  }
  async desk(actor: PointActor) {
    const [shift] = await this.db.query(
      `SELECT s.id,p.name,p.code,p.location,s.accepting_calls AS "acceptingCalls",s.shift_date::text AS "shiftDate",s.shift_type AS "shiftType",s.shift_ends_at AS "shiftEndsAt",(s.shift_starts_at<=now() AND s.shift_ends_at>now() AND p.status='ACTIVE') AS "inShift",v.id AS "currentVisitId",v."hallTicketNumber" AS "ticketNumber" FROM nurse_desk_shifts s JOIN service_points p ON p.id=s.point_id LEFT JOIN visits v ON v.triage_desk_shift_id=s.id AND v.status='TRIAGE_PENDING' WHERE s.nurse_id=$1 AND s.shift_date=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AND ((s.shift_starts_at<=now() AND s.shift_ends_at>now()) OR v.id IS NOT NULL) ORDER BY (v.id IS NOT NULL) DESC,s.shift_starts_at DESC LIMIT 1`,
      [actor.id],
    );
    return shift ?? null;
  }
  async availability(actor: PointActor, accepting: boolean) {
    return this.transaction(async (m) => {
      const [shift] = await m.query(
        'SELECT id FROM nurse_desk_shifts WHERE nurse_id=$1 AND shift_starts_at<=now() AND shift_ends_at>now()',
        [actor.id],
      );
      if (!shift) throw new ConflictException('Không có ca hiện tại để thay đổi nhận lượt mới.');
      await m.query(
        'UPDATE nurse_desk_shifts SET accepting_calls=$2,updated_at=now() WHERE id=$1',
        [shift.id, accepting],
      );
      await this.log(m, actor, accepting ? 'RESUME_NURSE_DESK' : 'PAUSE_NURSE_DESK', shift.id, {});
      return { acceptingCalls: accepting };
    });
  }
  private log(
    m: EntityManager,
    actor: PointActor,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.log(
      {
        action,
        actorId: actor.id,
        actorRole: actor.role,
        targetEntityType: 'ServicePoint',
        targetEntityId: id,
        metadata,
      },
      m,
    );
  }
}
