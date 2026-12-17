import { jest, describe, it, expect } from '@jest/globals';
import { ForbiddenException, BadRequestException, ConflictException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcrypt';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { ALLOW_PENDING_ACTIVATION_KEY } from './decorators/allow-pending-activation.decorator';
import {
  buildStaffActivationEmailHtml,
  generateTemporaryPassword,
} from '../admin/staff-activation-mail';
import { AuthService } from './auth.service';
import { Role } from '../user/enums/role.enum';

describe('Staff Email Activation & First-Login Password Change', () => {
  it('generates strong 12-char temporary passwords containing upper, lower, digit and symbol', () => {
    for (let i = 0; i < 20; i++) {
      const pw = generateTemporaryPassword();
      expect(pw).toHaveLength(12);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/\d/);
      expect(pw).toMatch(/[@#$%&*!]/);
    }
  });

  it('includes personal details and temporary password in activation email HTML', () => {
    const html = buildStaffActivationEmailHtml(
      {
        email: 'bs.an@ezhealthcare.com',
        name: 'BS. Nguyễn Văn An',
        role: Role.DOCTOR,
        temporaryPassword: 'Temp@987654!',
        phone: '0912345678',
        nationalId: '079201000123',
        gender: 'MALE',
        dateOfBirth: '1990-05-15',
      },
      'http://localhost:3001/login',
    );
    expect(html).toContain('BS. Nguyễn Văn An');
    expect(html).toContain('bs.an@ezhealthcare.com');
    expect(html).toContain('Bác sĩ');
    expect(html).toContain('0912345678');
    expect(html).toContain('079201000123');
    expect(html).toContain('Nam');
    expect(html).toContain('1990-05-15');
    expect(html).toContain('Temp@987654!');
  });

  it('JwtAuthGuard blocks business routes with 403 when mustChangePassword is true', () => {
    const reflector = {
      getAllAndOverride: jest.fn<any>().mockReturnValue(false),
    } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    const context = {
      getHandler: () => 'handler',
      getClass: () => 'class',
    } as any;

    expect(() =>
      guard.handleRequest(null, { id: 'u1', mustChangePassword: true }, null, context),
    ).toThrow(ForbiddenException);
  });

  it('JwtAuthGuard allows routes marked with @AllowPendingActivation when mustChangePassword is true', () => {
    const reflector = {
      getAllAndOverride: jest.fn<any>((key) => key === ALLOW_PENDING_ACTIVATION_KEY),
    } as unknown as Reflector;
    const guard = new JwtAuthGuard(reflector);
    const context = {
      getHandler: () => 'handler',
      getClass: () => 'class',
    } as any;

    const user = { id: 'u1', mustChangePassword: true };
    expect(guard.handleRequest(null, user, null, context)).toBe(user);
  });

  it('AuthService.changeInitialPassword activates account, revokes old sessions, and issues fresh session', async () => {
    const tempHash = await bcrypt.hash('Temp@123456!', 4);
    const userRecord: any = {
      id: 'u-staff-1',
      email: 'nurse.new@ezhealthcare.com',
      role: Role.NURSE,
      isActive: true,
      mustChangePassword: true,
      password: tempHash,
    };
    const usersRepo: any = {
      createQueryBuilder: jest.fn(() => ({
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn<any>().mockResolvedValue(userRecord),
      })),
      update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
    };
    const sessionsRepo: any = {
      update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
      create: jest.fn<any>((x) => x),
      save: jest.fn<any>((x) => Promise.resolve(x)),
    };
    usersRepo.manager = {
      transaction: (fn: any) => fn({ update: usersRepo.update, getRepository: () => sessionsRepo }),
    };
    const jwt: any = { sign: jest.fn<any>().mockReturnValue('fresh-jwt') };
    const audit: any = { log: jest.fn<any>().mockResolvedValue(undefined) };
    const config: any = { brevo: {} };

    const authService = new AuthService(
      usersRepo,
      {} as any,
      jwt,
      sessionsRepo,
      config,
      {} as any,
      audit,
    );

    // Same as temporary password -> 400
    await expect(
      authService.changeInitialPassword('u-staff-1', {
        newPassword: 'Temp@123456!',
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid activation -> updates password & clears mustChangePassword
    const session = await authService.changeInitialPassword('u-staff-1', {
      newPassword: 'NewSecurePassword1',
    });
    expect(session.accessToken).toBe('fresh-jwt');
    expect(usersRepo.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'u-staff-1', mustChangePassword: true }),
      expect.objectContaining({ mustChangePassword: false }),
    );
    expect(sessionsRepo.update).toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACTIVATE_STAFF_ACCOUNT' }),
      expect.anything(),
    );

    // Already activated -> 409
    await expect(
      authService.changeInitialPassword('u-staff-1', {
        newPassword: 'AnotherPassword1',
      }),
    ).rejects.toThrow(ConflictException);
  });
});
