import { Transform } from 'class-transformer';
import { Matches, ValidateIf } from 'class-validator';
import { normalizeReceptionDeskCode } from '../reception-desk-code';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsEnum, IsNotEmpty, IsString, IsUUID } from 'class-validator';
import { ShiftType } from '../../department/enums/shift-type.enum';

export class CreateReceptionShiftDto {
  @ApiProperty({ description: 'Date of shift (YYYY-MM-DD)', example: '2026-11-20' })
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày trực phải theo YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Ngày trực không hợp lệ.' })
  shiftDate: string;

  @ApiProperty({
    enum: ShiftType,
    description: 'Shift slot (MORNING / AFTERNOON)',
    example: ShiftType.MORNING,
  })
  @IsNotEmpty()
  @IsEnum(ShiftType)
  shiftType: ShiftType;

  @ApiProperty({ description: 'Desk 2-digit code (e.g. 01, 02)', example: '01' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => normalizeReceptionDeskCode(value))
  @Matches(/^(0[1-9]|[1-9][0-9])$/, { message: 'Mã quầy phải từ 01 đến 99.' })
  deskCode: string;

  @ApiProperty({ description: 'UUID of receptionist staff assigned to desk' })
  @IsNotEmpty()
  @IsUUID()
  receptionistId: string;

  @ApiPropertyOptional({ description: 'Whether desk is accepting tickets', default: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptingCalls?: boolean = true;
}
