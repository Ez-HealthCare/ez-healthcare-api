import { BadRequestException } from '@nestjs/common';
import { normalizeLabResult, sameLabResult } from './lab-result-validation';

describe('Lab result API validation', () => {
  it('accepts narrative-only results and does not manufacture measurements', () => {
    expect(normalizeLabResult({ findings: ' Đã đối chiếu nội dung ' }).findings).toBe(
      'Đã đối chiếu nội dung',
    );
  });
  it('keeps zero as a real measurement', () => {
    expect(
      normalizeLabResult({ quantitativeValues: { Marker: { value: 0 } } }).quantitativeValues.Marker
        .value,
    ).toBe('0');
  });
  it.each([
    {},
    { findings: ' ' },
    { quantitativeValues: { Marker: { value: ' ' } } },
    { quantitativeValues: { Marker: '8.5' } },
    { quantitativeValues: { WBC: { value: '1' }, ' wbc ': { value: '2' } } },
    { findings: 'OK', isPanicValue: true },
    { findings: 'OK', dicomImageUrls: ['javascript:alert(1)'] },
    { findings: 'OK', dicomImageUrls: ['not a URL'] },
  ])('rejects malformed or incomplete payload %#', (payload) => {
    expect(() => normalizeLabResult(payload)).toThrow(BadRequestException);
  });
  it('replays equivalent content independently of key order, while detecting changed results', () => {
    const first = {
      findings: 'Nhận xét',
      quantitativeValues: { B: { value: '2' }, A: { value: '1' } },
    };
    expect(
      sameLabResult(first, {
        findings: ' Nhận xét ',
        quantitativeValues: { A: { value: '1' }, B: { value: '2' } },
        dicomImageUrls: [],
      }),
    ).toBe(true);
    expect(sameLabResult(first, { ...first, findings: 'Thay đổi' })).toBe(false);
  });
});
