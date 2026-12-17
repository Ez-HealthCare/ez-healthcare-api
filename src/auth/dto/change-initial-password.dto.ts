import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MinLength } from 'class-validator';

export class ChangeInitialPasswordDto {
  @ApiProperty({
    description: 'New permanent password (min 8 chars, upper + lower + digit)',
    example: 'NewSecure@2026',
    minLength: 8,
  })
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu mới.' })
  @IsString()
  @MinLength(8, { message: 'Mật khẩu mới phải có ít nhất 8 ký tự.' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message: 'Mật khẩu mới phải có ít nhất 8 ký tự, gồm chữ hoa, chữ thường và chữ số.',
  })
  newPassword: string;
}
