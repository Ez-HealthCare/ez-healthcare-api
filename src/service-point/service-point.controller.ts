import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  ParseUUIDPipe,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../user/enums/role.enum';
import { ServicePointService } from './service-point.service';
import { PointInput, PointStatusInput, NurseShiftInput, AvailabilityInput } from './dto';
import { PointActor } from './triage-point-policy';
type Req = { user: PointActor };
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class ServicePointController {
  constructor(private readonly service: ServicePointService) {}
  @Get('service-points') list() {
    return this.service.list();
  }
  @Post('service-points') create(@Body() body: PointInput, @Request() req: Req) {
    return this.service.point(body, req.user);
  }
  @Put('service-points/:id') update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: PointInput,
    @Request() req: Req,
  ) {
    return this.service.point(body, req.user, id);
  }
  @Get('service-points/:id/closure-check') closureCheck(
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.closureCheck(id);
  }
  @Patch('service-points/:id/status') status(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: PointStatusInput,
    @Request() req: Req,
  ) {
    return this.service.status(id, body, req.user);
  }
  @Get('nurse-shifts') shifts() {
    return this.service.nurseShifts();
  }
  @Post('nurse-shifts') createShift(@Body() body: NurseShiftInput, @Request() req: Req) {
    return this.service.createNurseShift(body, req.user);
  }
  @Delete('nurse-shifts/:id') deleteShift(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Request() req: Req,
  ) {
    return this.service.deleteNurseShift(id, req.user);
  }
}
@Controller('visits/triage')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.NURSE)
export class NurseDeskController {
  constructor(private readonly service: ServicePointService) {}
  @Get('desk') desk(@Request() req: Req) {
    return this.service.desk(req.user);
  }
  @Post('desk/availability') availability(@Body() body: AvailabilityInput, @Request() req: Req) {
    return this.service.availability(req.user, body.acceptingCalls);
  }
}
