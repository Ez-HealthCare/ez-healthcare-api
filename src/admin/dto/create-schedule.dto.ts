import { Transform } from 'class-transformer';
import { IsDateString, Matches, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsString, IsUUID, Min } from 'class-validator';
import { ShiftType } from '../../department/enums/shift-type.enum';

export class CreateScheduleDto {
  @ApiProperty({ description: 'Doctor UUID', example: 'uuid-doctor' })
  @IsNotEmpty()
  @IsUUID()
  doctorId: string;

  @ApiProperty({ description: 'Department code (e.g. P.102)', example: 'P.102' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  departmentCode: string;

  @ApiProperty({ description: 'Shift date (YYYY-MM-DD)', example: '2026-10-15' })
  @IsNotEmpty()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày trực phải có định dạng YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Ngày trực không hợp lệ.' })
  shiftDate: string;

  @ApiProperty({
    enum: ShiftType,
    description: 'Shift type (MORNING or AFTERNOON)',
    example: ShiftType.MORNING,
  })
  @IsNotEmpty()
  @IsEnum(ShiftType)
  shiftType: ShiftType;

  @ApiPropertyOptional({
    description:
      'Admission quota for this shift; defaults to the department maxQuotaPerSlot when omitted',
    example: 40,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  maxQuota?: number;

  @ApiPropertyOptional({
    description:
      'Service duration in minutes for this shift; defaults to the department avgServiceTimeMin',
    example: 15,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  slotDurationMin?: number;
}
