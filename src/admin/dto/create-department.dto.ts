import { Transform } from 'class-transformer';
import { IsNotEmpty as RequiredText, MaxLength, ValidateIf } from 'class-validator';
import { vietnameseDepartmentName } from '../../department/department-labels';
import { IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsString, Max, Min } from 'class-validator';
import { RoomType } from '../../department/enums/room-type.enum';

export class CreateDepartmentDto {
  @ApiPropertyOptional({ description: 'Chuyên khoa của bác sĩ hoặc phòng khám' })
  @IsUUID()
  @ValidateIf((_, value) => value !== undefined)
  specialtyId?: string;

  @ApiProperty({ description: 'Unique code for department (e.g. P.109)', example: 'P.109' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(50)
  code: string;

  @ApiProperty({
    description: 'Department or clinic name',
    example: 'Phòng khám Da liễu',
  })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? vietnameseDepartmentName(value.trim()) : value,
  )
  @RequiredText()
  @MaxLength(255)
  name: string;

  @ApiProperty({ enum: RoomType, description: 'Type of room', example: RoomType.CONSULTATION })
  @IsNotEmpty()
  @IsEnum(RoomType)
  roomType: RoomType;

  @ApiPropertyOptional({ description: 'Floor number; ground floor is 0', example: 0, default: 0 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(5)
  floor?: number;

  @ApiPropertyOptional({
    description: 'Average service duration in minutes',
    example: 15,
    default: 15,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  avgServiceTimeMin?: number;

  @ApiPropertyOptional({
    description: 'Maximum quota of patients per shift slot',
    example: 35,
    default: 40,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  maxQuotaPerSlot?: number;
}
