import { getBusinessTime } from './business-time';

describe('business time', () => {
  it('keeps tickets active for the full local business day', () => {
    expect(getBusinessTime(new Date('2026-10-18T00:00:00Z')).isIssuanceOpen).toBe(true);
    expect(getBusinessTime(new Date('2026-10-18T05:00:00Z')).isIssuanceOpen).toBe(true);
    expect(getBusinessTime(new Date('2026-10-18T16:59:00Z')).isIssuanceOpen).toBe(true);
  });

  it('uses exact Ho Chi Minh boundaries and changes business date at local midnight', () => {
    expect(getBusinessTime(new Date('2026-10-18T04:30:00Z')).isIssuanceOpen).toBe(true);
    expect(getBusinessTime(new Date('2026-10-18T06:00:00Z')).isIssuanceOpen).toBe(true);
    expect(getBusinessTime(new Date('2026-10-18T09:30:00Z')).isIssuanceOpen).toBe(true);
    expect(getBusinessTime(new Date('2026-10-18T16:59:00Z')).businessDate).toBe('2026-10-18');
    expect(getBusinessTime(new Date('2026-10-18T17:00:00Z')).businessDate).toBe('2026-10-19');
  });
});

describe('staff shifts are independent from ticket issuance', () => {
  it.each([
    ['06:59', null],
    ['07:00', 'MORNING'],
    ['11:29', 'MORNING'],
    ['11:30', null],
    ['12:59', null],
    ['13:00', 'AFTERNOON'],
    ['14:00', 'AFTERNOON'],
    ['16:59', 'AFTERNOON'],
    ['17:00', null],
    ['20:00', null],
  ])('%s Vietnam uses the correct staff shift with all-day issuance', (time, expected) => {
    const result = getBusinessTime(new Date(`2026-12-03T${time}:00+07:00`));
    expect(result.isIssuanceOpen).toBe(true);
    expect(result.shiftType).toBe(expected);
  });

  it('does not change the afternoon shift when ticket issuance closes earlier', () => {
    const result = getBusinessTime(new Date('2026-12-03T14:00:00+07:00'), [
      { start: '08:00', end: '10:00' },
    ]);
    expect(result.isIssuanceOpen).toBe(false);
    expect(result.shiftType).toBe('AFTERNOON');
  });
});
