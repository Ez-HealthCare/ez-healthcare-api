import { randomInt } from 'node:crypto';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { Role } from '../user/enums/role.enum';
import { BrevoMailService } from '../auth/brevo-mail.service';
import { ApiConfigService } from '../config/api-config.service';
import { OTP_DEFAULT_FROM, OTP_DELIVERY_TIMEOUT_MS } from '../common/constants/auth.constants';

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SPECIAL = '@#$%&*!';
const ALL_CHARS = UPPER + LOWER + DIGITS + SPECIAL;

const ROLE_LABELS: Record<string, string> = {
  [Role.DOCTOR]: 'Bác sĩ',
  [Role.NURSE]: 'Điều dưỡng',
  [Role.RECEPTIONIST]: 'Lễ tân',
  [Role.LAB_TECHNICIAN]: 'Kỹ thuật viên xét nghiệm',
  [Role.ADMIN]: 'Quản trị viên',
};

const GENDER_LABELS: Record<string, string> = {
  MALE: 'Nam',
  FEMALE: 'Nữ',
};

/** Generates a cryptographically secure 12-character temporary password. */
export function generateTemporaryPassword(length = 12): string {
  const chars = [
    UPPER[randomInt(UPPER.length)],
    LOWER[randomInt(LOWER.length)],
    DIGITS[randomInt(DIGITS.length)],
    SPECIAL[randomInt(SPECIAL.length)],
  ];
  while (chars.length < length) {
    chars.push(ALL_CHARS[randomInt(ALL_CHARS.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface StaffActivationMailPayload {
  email: string;
  name: string;
  role: Role;
  temporaryPassword: string;
  phone?: string | null;
  nationalId?: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
}

export function buildStaffActivationEmailHtml(
  payload: StaffActivationMailPayload,
  loginUrl: string,
): string {
  const rows: Array<[string, string]> = [
    ['Họ và tên', payload.name],
    ['Email đăng nhập', payload.email],
    ['Vai trò', ROLE_LABELS[payload.role] || payload.role],
    ['Số điện thoại', payload.phone || 'Chưa cập nhật'],
    ['CCCD/CMND', payload.nationalId || 'Chưa cập nhật'],
    [
      'Giới tính',
      payload.gender ? GENDER_LABELS[payload.gender] || payload.gender : 'Chưa cập nhật',
    ],
    ['Ngày sinh', payload.dateOfBirth || 'Chưa cập nhật'],
  ];

  const rowsHtml = rows
    .map(
      ([label, val]) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;width:40%;"><strong>${escapeHtml(label)}</strong></td><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;">${escapeHtml(val)}</td></tr>`,
    )
    .join('');

  return `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;color:#0f172a;">
      <h2 style="color:#08758a;margin:0 0 12px;">Chào mừng đến với Ez-HealthCare</h2>
      <p style="line-height:1.6;margin:0 0 16px;">Tài khoản nhân viên y tế của bạn vừa được quản trị viên khởi tạo với thông tin cá nhân dưới đây:</p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:14px;">
        <tbody>${rowsHtml}</tbody>
      </table>
      <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:16px;margin-bottom:20px;">
        <div style="font-size:13px;color:#0369a1;margin-bottom:6px;"><strong>Mật khẩu tạm thời (dùng cho lần đăng nhập đầu tiên)</strong></div>
        <div style="font-family:Consolas,monospace;font-size:20px;font-weight:700;letter-spacing:1px;color:#0f172a;">${escapeHtml(payload.temporaryPassword)}</div>
      </div>
      <p style="line-height:1.6;margin:0 0 16px;">
        <strong>Yêu cầu kích hoạt:</strong> Vui lòng đăng nhập bằng email và mật khẩu tạm thời ở trên. Hệ thống sẽ yêu cầu bạn <strong>đổi mật khẩu mới</strong> để chính thức kích hoạt tài khoản trước khi sử dụng và nhận lịch trực.
      </p>
      <p style="margin:0 0 20px;">
        <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:#08758a;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;">Đăng nhập để kích hoạt tài khoản</a>
      </p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />
      <p style="font-size:12px;color:#64748b;margin:0;">Đây là email tự động từ hệ thống Ez-HealthCare. Vui lòng không chia sẻ mật khẩu tạm thời này cho người khác.</p>
    </div>
  `;
}

export async function sendStaffActivationMail(
  payload: StaffActivationMailPayload,
  brevoMail: BrevoMailService,
  config: ApiConfigService,
  logger: Logger,
): Promise<{ sent: boolean; debugTemporaryPassword?: string }> {
  const subject = 'Ez-HealthCare - Thông tin tài khoản & Yêu cầu đổi mật khẩu kích hoạt';
  const loginBase = (config.corsOrigins?.[0] || 'http://localhost:3001').replace(/\/$/, '');
  const loginUrl = `${loginBase}/login`;
  const htmlContent = buildStaffActivationEmailHtml(payload, loginUrl);

  // 1. Brevo REST API (production / configured)
  if (config.brevo.apiKey && config.brevo.senderEmail) {
    try {
      await brevoMail.sendMail({ to: payload.email, subject, htmlContent });
      return { sent: true };
    } catch (error) {
      if (config.otpDebug) {
        logger.warn(
          `[OTP_DEBUG] Gửi email kích hoạt qua Brevo thất bại cho ${payload.email}, trả về fallback debug.`,
        );
        return { sent: false, debugTemporaryPassword: payload.temporaryPassword };
      }
      throw error;
    }
  }

  // 2. HTTP delivery fallback (Mailpit local)
  const delivery = config.otpDelivery;
  if (delivery.url) {
    try {
      const response = await fetch(delivery.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          From: { Email: delivery.from || OTP_DEFAULT_FROM, Name: 'Ez-HealthCare' },
          To: [{ Email: payload.email }],
          Subject: subject,
          HTML: htmlContent,
          Text: `Ez-HealthCare - Tai khoan cua ban da duoc tao. Email: ${payload.email} | Mat khau tam: ${payload.temporaryPassword}. Vui long dang nhap tai ${loginUrl} va doi mat khau de kich hoat.`,
        }),
        signal: AbortSignal.timeout(OTP_DELIVERY_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { sent: true };
    } catch {
      if (config.otpDebug) {
        logger.warn(
          `[OTP_DEBUG] Gửi email kích hoạt qua Mailpit thất bại cho ${payload.email}, trả về fallback debug.`,
        );
        return { sent: false, debugTemporaryPassword: payload.temporaryPassword };
      }
      throw new ServiceUnavailableException(
        'Không thể gửi email kích hoạt tài khoản. Vui lòng thử lại sau.',
      );
    }
  }

  // 3. No mail provider configured
  if (config.otpDebug) {
    logger.warn(
      `[OTP_DEBUG] Chưa cấu hình dịch vụ email, trả về mật khẩu tạm debug cho ${payload.email}.`,
    );
    return { sent: false, debugTemporaryPassword: payload.temporaryPassword };
  }

  throw new ServiceUnavailableException(
    'Chưa cấu hình dịch vụ gửi email kích hoạt tài khoản (BREVO_API_KEY).',
  );
}
