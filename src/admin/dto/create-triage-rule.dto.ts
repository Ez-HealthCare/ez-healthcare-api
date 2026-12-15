import { Matches } from 'class-validator';
import { Transform } from 'class-transformer';
import { Max, MaxLength, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsInt, IsNotEmpty, IsString, IsUUID, Min } from 'class-validator';

export class CreateTriageRuleDto {
  @ApiProperty({
    description: 'Unique symptom code (e.g. SYM_CHEST_PAIN)',
    example: 'SYM_CHEST_PAIN',
  })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @MaxLength(50)
  symptomCode: string;

  @ApiProperty({ description: 'Human readable symptom name', example: 'Đau thắt ngực cấp tính' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(255)
  symptomName: string;

  @ApiProperty({ description: 'Target department UUID' })
  @IsNotEmpty()
  @IsUUID()
  targetDepartmentId: string;

  @ApiPropertyOptional({
    description: 'Flag whether this symptom requires STAT emergency',
    default: false,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isRedFlag?: boolean = false;

  @ApiPropertyOptional({ description: 'Contraindication symptom tags', type: [String] })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((tag) => (typeof tag === 'string' ? tag.trim() : tag)) : value,
  )
  @Matches(/\S/, { each: true })
  contraindicationTags?: string[];

  @ApiPropertyOptional({
    description: 'Priority weight for triage evaluation (higher evaluated first)',
    default: 1,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10)
  priorityWeight?: number = 1;
}
