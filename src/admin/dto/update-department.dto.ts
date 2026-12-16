import { Transform } from 'class-transformer';
import { IsNotEmpty as RequiredText, MaxLength, ValidateIf } from 'class-validator';
import { vietnameseDepartmentName } from '../../department/department-labels';
import { IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsString, Max, Min } from 'class-validator';
import { RoomType } from '../../department/enums/room-type.enum';

export class UpdateDepartmentDto {
  @ApiPropertyOptional({ description: 'Chuyên khoa của bác sĩ hoặc phòng khám' })
  @IsUUID()
  @ValidateIf((_, value) => value !== undefined)
  specialtyId?: string;

  @ApiPropertyOptional({
    description: 'Department or clinic name',
    example: 'Phòng khám Da liễu',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? vietnameseDepartmentName(value.trim()) : value,
  )
  @RequiredText()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({
    enum: RoomType,
    description: 'Type of room',
    example: RoomType.CONSULTATION,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(RoomType)
  roomType?: RoomType;

  @ApiPropertyOptional({ description: 'Floor number; ground floor is 0', example: 0 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(5)
  floor?: number;

  @ApiPropertyOptional({
    description: 'Average service duration in minutes',
    example: 15,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  avgServiceTimeMin?: number;

  @ApiPropertyOptional({
    description: 'Maximum quota of patients per shift slot',
    example: 40,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  maxQuotaPerSlot?: number;

  @ApiPropertyOptional({ description: 'Whether the department is currently active', example: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
