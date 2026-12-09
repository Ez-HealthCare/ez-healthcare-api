import { ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsInt,
  Min,
  MaxLength,
} from 'class-validator';
import { RecordVitalsDto } from './record-vitals.dto';

export class RecordIntakeDto extends RecordVitalsDto {
  @IsOptional()
  @IsBoolean()
  freeTextSymptomsVerified?: boolean;

  @ApiProperty({ description: 'Primary complaint recorded by reception staff' })
  @IsNotEmpty()
  @IsString()
  chiefComplaint: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  declarationRevision?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  symptomCodes?: string[];

  @IsOptional()
  @IsBoolean()
  noCurrentSymptoms?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  patientNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  symptomOnset?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  symptomSeverity?: string;

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  allergies?: string[];

  @ApiPropertyOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isPregnant?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPriority?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priorityReason?: string;
}
