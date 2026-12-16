import { ExecutionContext, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ALLOW_PENDING_ACTIVATION_KEY } from '../decorators/allow-pending-activation.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(@Optional() private readonly reflector?: Reflector) {
    super();
  }

  handleRequest<TUser = any>(
    err: any,
    user: TUser,
    info: any,
    context: ExecutionContext,
    status?: any,
  ): TUser {
    const resolved = super.handleRequest(err, user, info, context, status);
    if (resolved && (resolved as { mustChangePassword?: boolean }).mustChangePassword === true) {
      const allowed = this.reflector?.getAllAndOverride<boolean>(ALLOW_PENDING_ACTIVATION_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (!allowed) {
        throw new ForbiddenException({
          statusCode: 403,
          error: 'Forbidden',
          code: 'PASSWORD_CHANGE_REQUIRED',
          message: 'Tài khoản cần đổi mật khẩu lần đầu để kích hoạt trước khi sử dụng.',
        });
      }
    }
    return resolved;
  }
}
