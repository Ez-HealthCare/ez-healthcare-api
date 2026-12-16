import { IsNotEmpty, ValidateIf } from 'class-validator';
import { IsIn } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { Role } from '../../user/enums/role.enum';

export class UpdateStaffUserDto {
  @ApiPropertyOptional({ description: 'Chuyên khoa của bác sĩ hoặc phòng khám' })
  @IsUUID()
  @ValidateIf((_, value) => value !== undefined)
  specialtyId?: string;

  @ApiPropertyOptional({ description: 'Full name of staff member', example: 'BS. Nguyễn Văn A' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ description: 'Contact phone number', example: '0912345678' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  phone?: string;

  @ApiPropertyOptional({
    enum: Role,
    description: 'Updated role',
    example: Role.DOCTOR,
  })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ enum: Role })
  @IsOptional()
  @IsEnum(Role)
  expectedRole?: Role;

  @ApiPropertyOptional({ description: 'Lý do thay đổi vai trò' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  roleChangeReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  confirmAdminGrant?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  handoverConfirmed?: boolean;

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

  @ApiPropertyOptional({ description: 'Account active status', example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
