import { IsDateString, IsIn, Matches } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsUUID, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { Role } from '../../user/enums/role.enum';

export class CreateStaffUserDto {
  @ApiPropertyOptional({ description: 'Chuyên khoa của bác sĩ hoặc phòng khám' })
  @IsUUID()
  @ValidateIf((_, value) => value !== undefined)
  specialtyId?: string;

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

  @ApiPropertyOptional({ description: 'Date of birth (YYYY-MM-DD)', example: '1990-05-15' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày sinh phải có định dạng YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Ngày sinh không hợp lệ.' })
  dateOfBirth?: string;
}
