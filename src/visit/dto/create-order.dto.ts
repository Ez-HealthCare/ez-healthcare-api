import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateOrderDto {
  @ApiProperty({
    description: 'Diagnostic service codes or legacy laboratory room codes',
    example: ['LAB_CBC', 'LAB_ABO', 'LAB_US_ABD'],
    type: [String],
  })
  @IsNotEmpty()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  orders: string[];

  @ApiPropertyOptional({
    description: 'Working provisional diagnosis',
    example: 'Acute abdominal pain under investigation',
  })
  @IsOptional()
  @IsString()
  workingDiagnosis?: string;

  @ApiPropertyOptional({
    description: 'Flag marking suspected pregnancy (triggers radiation safety check for X-ray)',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  pregnancySuspected?: boolean;

  @ApiPropertyOptional({
    description: 'Identified symptom codes',
    example: ['SYM_ABDOMINAL_PAIN'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  symptoms?: string[];

  @ApiPropertyOptional({
    description: 'Doctor specific clinical instructions for technicians',
    example: 'Focus on gallbladder and appendix.',
  })
  @IsOptional()
  @IsString()
  doctorNotes?: string;
}
