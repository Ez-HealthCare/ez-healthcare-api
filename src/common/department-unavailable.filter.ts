import { ArgumentsHost, Catch } from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
@Catch(QueryFailedError)
export class DepartmentUnavailableFilter extends BaseExceptionFilter {
  constructor(adapterHost: HttpAdapterHost) {
    super(adapterHost.httpAdapter);
  }
  catch(exception: QueryFailedError, host: ArgumentsHost) {
    if ((exception.driverError as { constraint?: string }).constraint === 'department_available') {
      host
        .switchToHttp()
        .getResponse()
        .status(409)
        .json({
          statusCode: 409,
          message: 'Phòng đang tạm dừng hoặc đã lưu trữ; không nhận công việc mới.',
        });
      return;
    }
    super.catch(exception, host);
  }
}
