import { Matches } from 'class-validator';
import { Transform } from 'class-transformer';
import { Max, MaxLength, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsInt, IsString, IsUUID, Min } from 'class-validator';

export class UpdateTriageRuleDto {
  @ApiPropertyOptional({ description: 'Human readable symptom name' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(255)
  @Matches(/\S/)
  symptomName?: string;

  @ApiPropertyOptional({ description: 'Target department UUID' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  targetDepartmentId?: string;

  @ApiPropertyOptional({ description: 'Flag whether this symptom requires STAT emergency' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isRedFlag?: boolean;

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
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10)
  priorityWeight?: number;
}
