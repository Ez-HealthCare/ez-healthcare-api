import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  IsInt,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';

export class UpdateSystemConfigDto {
  @ApiProperty({ description: 'Configuration value in text or stringified JSON format' })
  @IsNotEmpty()
  @IsString()
  @Matches(/\S/)
  configValue: string;

  @ApiPropertyOptional({ description: 'Explanation or business context for this configuration' })
  @IsOptional()
  @IsString()
  description?: string;
  @ApiPropertyOptional({
    description: 'Version read by the client; reject stale edits if supplied',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(2147483646)
  expectedVersion?: number;
}
