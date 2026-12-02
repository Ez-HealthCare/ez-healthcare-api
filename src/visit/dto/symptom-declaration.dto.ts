import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class SymptomDeclarationDto {
  @IsInt() @Min(0) revision: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) chiefComplaint?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  symptomCodes?: string[];
  @IsOptional() @IsBoolean() noCurrentSymptoms?: boolean;
  @IsOptional() @IsBoolean() completed?: boolean;
  @IsOptional() @IsString() @MaxLength(100) symptomOnset?: string;
  @IsOptional() @IsString() @MaxLength(100) symptomDuration?: string;
  @IsOptional() @IsString() @MaxLength(50) symptomSeverity?: string;
  @IsOptional() @IsString() @MaxLength(2000) patientNote?: string;
}
