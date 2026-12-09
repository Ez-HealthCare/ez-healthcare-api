import { IsDateString, Matches, ValidateIf } from 'class-validator';
export class ReceptionShiftQueryDto {
  @ValidateIf((_object, value) => value !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  shiftDate?: string;
}
