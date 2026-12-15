import { IsUUID, IsString, Matches, MaxLength, IsBoolean, IsInt, Min } from 'class-validator';
import { Transform } from 'class-transformer';
export class DiagnosticFields {
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/\S/)
  @MaxLength(255)
  name: string;
  @IsUUID() departmentId: string;
}
export class NewDiagnosticDto extends DiagnosticFields {
  @Matches(/^LAB_[A-Z0-9][A-Z0-9_]{0,59}$/, {
    message: 'Mã dịch vụ phải bắt đầu bằng LAB_ và dùng chữ in hoa, số hoặc dấu gạch dưới.',
  })
  code: string;
}
export class EditDiagnosticDto extends DiagnosticFields {
  @IsBoolean() isActive: boolean;
  @IsInt() @Min(1) revision: number;
}
