import {
  IsIn,
  IsString,
  Length,
  Matches,
  IsUUID,
  IsDateString,
  IsOptional,
  IsBoolean,
} from 'class-validator';
export class PointInput {
  @IsIn(['RECEPTION', 'TRIAGE']) kind: 'RECEPTION' | 'TRIAGE';
  @Matches(/^(0[1-9]|[1-9][0-9])$/) code: string;
  @IsString() @Length(1, 120) name: string;
  @IsString()
  @Length(1, 255)
  @Matches(/\S/, { message: 'Vui lòng nhập vị trí / tầng.' })
  location: string;
}
export class PointStatusInput {
  @IsOptional() @IsIn(['ACTIVE', 'PAUSED', 'ARCHIVED']) expectedStatus?:
    'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  @IsIn(['ACTIVE', 'PAUSED', 'ARCHIVED']) status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
}
export class NurseShiftInput {
  @IsUUID() pointId: string;
  @IsUUID() nurseId: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) shiftDate: string;
  @IsIn(['MORNING', 'AFTERNOON']) shiftType: string;
}
export class AvailabilityInput {
  @IsBoolean() acceptingCalls: boolean;
}
