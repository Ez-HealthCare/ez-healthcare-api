import { ServicePointModule } from './service-point/service-point.module';
import { APP_FILTER } from '@nestjs/core';
import { DepartmentUnavailableFilter } from './common/department-unavailable.filter';
import { Module } from '@nestjs/common';
import { ApiConfigModule } from './config/api-config.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { DepartmentModule } from './department/department.module';
import { TriageModule } from './triage/triage.module';
import { VisitModule } from './visit/visit.module';
import { ParaclinicalModule } from './paraclinical/paraclinical.module';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './common/audit.module';
import { NotificationModule } from './notification/notification.module';

@Module({
  imports: [
    ServicePointModule,
    ApiConfigModule,
    DatabaseModule,
    AuditModule,
    NotificationModule,
    AuthModule,
    UserModule,
    DepartmentModule,
    TriageModule,
    VisitModule,
    ParaclinicalModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [{ provide: APP_FILTER, useClass: DepartmentUnavailableFilter }, AppService],
})
export class AppModule {}
