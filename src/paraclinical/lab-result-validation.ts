import { BadRequestException } from '@nestjs/common';
import type { SubmitResultDto } from './dto/submit-result.dto';

/** Validate API input as well as the form; historical results remain readable. */
export function normalizeLabResult(input: SubmitResultDto) {
  const text = (value: unknown, max: number, label: string) => {
    if (value == null) return undefined;
    if (typeof value !== 'string' || value.length > max)
      throw new BadRequestException(`${label} không hợp lệ.`);
    return value.trim() || undefined;
  };
  const findings = text(input.findings, 10000, 'Nhận xét');
  const values = input.quantitativeValues ?? {};
  if (typeof values !== 'object' || Array.isArray(values) || values === null)
    throw new BadRequestException('Bảng chỉ số không hợp lệ.');
  const entries = Object.entries(values);
  if (entries.length > 100) throw new BadRequestException('Tối đa 100 chỉ số mỗi kết quả.');
  const names = new Set<string>();
  const measurements = entries.map(([key, raw]) => {
    const name = text(key, 100, 'Tên chỉ số');
    const canonical = name?.normalize('NFKC').toLocaleLowerCase('vi-VN');
    if (
      !name ||
      !canonical ||
      names.has(canonical) ||
      ['__proto__', 'constructor', 'prototype'].includes(canonical)
    )
      throw new BadRequestException('Tên chỉ số rỗng, không hợp lệ hoặc bị trùng.');
    names.add(canonical);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new BadRequestException(`Chỉ số ${name} phải có giá trị.`);
    const value =
      typeof raw.value === 'number' && Number.isFinite(raw.value)
        ? String(raw.value)
        : text(raw.value, 500, 'Giá trị chỉ số');
    if (!value) throw new BadRequestException(`Nhập giá trị cho ${name}.`);
    return [
      name,
      {
        value,
        unit: text(raw.unit, 64, 'Đơn vị'),
        referenceRange: text(raw.referenceRange, 255, 'Khoảng tham chiếu'),
      },
    ] as const;
  });
  if (!findings && !measurements.length)
    throw new BadRequestException('Nhập ít nhất một chỉ số hoặc nhận xét kết quả.');
  if (input.isPanicValue != null && typeof input.isPanicValue !== 'boolean')
    throw new BadRequestException('Cờ nguy cấp không hợp lệ.');
  const isPanicValue = input.isPanicValue === true;
  const panicAlertDetails = isPanicValue
    ? text(input.panicAlertDetails, 2000, 'Chi tiết cảnh báo')
    : undefined;
  if (isPanicValue && !panicAlertDetails)
    throw new BadRequestException('Nhập chi tiết cảnh báo nguy cấp.');
  if (
    input.dicomImageUrls != null &&
    (!Array.isArray(input.dicomImageUrls) || input.dicomImageUrls.length > 20)
  )
    throw new BadRequestException('Tối đa 20 liên kết tham chiếu.');
  const dicomImageUrls = (input.dicomImageUrls ?? []).map((value) => {
    const url = text(value, 2048, 'Liên kết');
    try {
      if (!url || !['http:', 'https:'].includes(new URL(url).protocol)) throw new Error();
      return url;
    } catch {
      throw new BadRequestException('Liên kết phải dùng HTTP hoặc HTTPS.');
    }
  });
  return {
    findings,
    quantitativeValues: Object.fromEntries(measurements),
    isPanicValue,
    panicAlertDetails,
    dicomImageUrls,
  };
}

/** Stable comparison lets a lost-response retry replay the same committed result. */
export function sameLabResult(a: SubmitResultDto, b: SubmitResultDto) {
  const stable = (value: unknown): string => {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object')
      return (
        '{' +
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => JSON.stringify(k) + ':' + stable(v))
          .join(',') +
        '}'
      );
    return JSON.stringify(value);
  };
  return stable(normalizeLabResult(a)) === stable(normalizeLabResult(b));
}
