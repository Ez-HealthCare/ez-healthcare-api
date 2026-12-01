import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AppService, type HealthCheckResult } from './app.service';

@ApiTags('System')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  @ApiOperation({ summary: 'Check API and PostgreSQL database health' })
  @ApiResponse({ status: 200, description: 'API and PostgreSQL database are healthy' })
  @ApiResponse({ status: 503, description: 'Database connection unavailable' })
  getHealth(): Promise<HealthCheckResult> {
    return this.appService.checkHealth();
  }
}
