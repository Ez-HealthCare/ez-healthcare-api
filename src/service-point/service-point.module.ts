import { TypeOrmModule } from '@nestjs/typeorm';
import { ServicePoint } from './entities/service-point.entity';
import { NurseDeskShift } from './entities/nurse-desk-shift.entity';
import { Module } from '@nestjs/common';
import { ServicePointController, NurseDeskController } from './service-point.controller';
import { ServicePointService } from './service-point.service';
@Module({
  imports: [TypeOrmModule.forFeature([ServicePoint, NurseDeskShift])],
  controllers: [ServicePointController, NurseDeskController],
  providers: [ServicePointService],
})
export class ServicePointModule {}
