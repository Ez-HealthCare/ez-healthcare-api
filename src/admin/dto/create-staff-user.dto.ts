import { IsIn } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Role } from '../../user/enums/role.enum';

export class CreateStaffUserDto {
  @ApiProperty({ description: 'Full name of staff member', example: 'BS. Nguyễn Văn A' })
  @IsNotEmpty()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name: string;

  @ApiProperty({
    description: 'Work or personal email address',
    example: 'doctor.nguyenvana@hospital.vn',
  })
  @IsNotEmpty()
  @IsEmail()
  email: string;

  @ApiProperty({
    description: 'Initial password (min 6 characters)',
    example: 'Doctor@123',
    minLength: 6,
  })
  @IsNotEmpty()
  @IsString()
  @MinLength(6)
  password: string;

  @ApiProperty({
    enum: Role,
    description: 'Assigned hospital role',
    example: Role.DOCTOR,
  })
  @IsNotEmpty()
  @IsEnum(Role)
  role: Role;

  @ApiPropertyOptional({ description: 'Contact phone number', example: '0912345678' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  phone?: string;

  @ApiPropertyOptional({ description: 'National Citizen ID (CCCD)', example: '079201000123' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  nationalId?: string;

  @ApiPropertyOptional({ description: 'Gender (MALE, FEMALE)', example: 'MALE' })
  @IsOptional()
  @IsString()
  @IsIn(['MALE', 'FEMALE'], { message: 'Vui lòng chọn Nam hoặc Nữ.' })
  gender?: string;
}
