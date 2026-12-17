import { Module } from '@nestjs/common';
import { ApiConfigModule } from '../config/api-config.module';
import { ApiConfigService } from '../config/api-config.service';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PatientProfile, StaffProfile, Specialty } from './entities/profile.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([PatientProfile, StaffProfile, Specialty]),
    TypeOrmModule.forRootAsync({
      imports: [ApiConfigModule],
      inject: [ApiConfigService],
      useFactory: (config: ApiConfigService) => ({
        ...config.database,
        autoLoadEntities: true,
      }),
    }),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
