import { recommendSymptoms } from '../visit/symptom-workflow';
import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TriageRule } from './entities/triage-rule.entity';
import { RecommendTriageDto } from './dto/recommend-triage.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../user/enums/role.enum';

@ApiTags('Clinical Triage & Routing Engine')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.NURSE, Role.RECEPTIONIST)
@Controller('triage')
export class TriageController {
  constructor(
    @InjectRepository(TriageRule)
    private readonly ruleRepository: Repository<TriageRule>,
  ) {}

  @Get('rules')
  @ApiOperation({ summary: 'List all configured clinical triage rules with priority weights' })
  @ApiResponse({ status: 200, description: 'Triage rules returned successfully' })
  async getRules() {
    return this.ruleRepository.find({
      relations: { targetDepartment: true },
      order: { priorityWeight: 'DESC' },
    });
  }

  @Post('recommend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Evaluate symptoms and recommend appropriate clinical department' })
  @ApiResponse({ status: 200, description: 'Triage recommendation calculated successfully' })
  async recommend(@Body() dto: RecommendTriageDto) {
    const rules = await this.ruleRepository.find({
      relations: { targetDepartment: true },
      order: { priorityWeight: 'DESC' },
    });

    return recommendSymptoms(dto.symptoms ?? [], rules);
  }
}
