import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  Matches,
  MaxLength,
  Max,
  ValidateIf,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class PrescriptionItemDto {
  @ApiProperty({ description: 'Name of the medication', example: 'Esomeprazole 40mg' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(255)
  medicationName: string;

  @ApiProperty({ description: 'Dosage specification', example: '40mg' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(100)
  dosage: string;

  @ApiPropertyOptional({
    description: 'Administration route (ORAL, TOPICAL, INJECTION)',
    example: 'ORAL',
    default: 'ORAL',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(50)
  route?: string;

  @ApiProperty({ description: 'Dosing frequency', example: '1 tablet once daily before breakfast' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(100)
  frequency: string;

  @ApiPropertyOptional({
    description: 'Treatment duration in calendar days',
    example: 14,
    default: 7,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  durationDays?: number;

  @ApiPropertyOptional({ description: 'Total units/tablets dispensed', example: 14, default: 1 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantity?: number;

  @ApiPropertyOptional({
    description: 'Patient specific instructions',
    example: 'Take 30 minutes before meal with full glass of water.',
  })
  @IsOptional()
  @IsString()
  instructions?: string;
}

export class ConcludeVisitDto {
  @ApiProperty({ description: 'Official ICD-10 diagnostic code', example: 'K29.7' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(20)
  icd10Code: string;

  @ApiProperty({
    description: 'Official ICD-10 diagnostic disease name',
    example: 'Gastritis, unspecified',
  })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(255)
  icd10Name: string;

  @ApiPropertyOptional({
    description: 'Doctor clinical conclusion and dietary/lifestyle notes',
    example: 'Avoid spicy foods and NSAIDs. Take medication before meals.',
  })
  @IsOptional()
  @IsString()
  doctorNotes?: string;

  @ApiPropertyOptional({
    description: 'Scheduled follow-up revisit date (YYYY-MM-DD)',
    example: '2026-10-22',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  revisitDate?: string;

  @ApiPropertyOptional({
    description: 'Array of prescribed medications',
    type: [PrescriptionItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items?: PrescriptionItemDto[];
}
