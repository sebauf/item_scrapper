import { tariffHourSlot } from './tariff-hour';

describe('tariffHourSlot', () => {
  it.each([
    // Lundi 7 décembre 2026, 00:30 à Paris (UTC+1) = dimanche 23:30 UTC.
    ['2026-12-06T23:30:00.000Z', 0],
    ['2026-12-07T13:59:59.000Z', 14],
    // Dimanche 13 décembre 2026, 23 h à Paris : dernière case.
    ['2026-12-13T22:15:00.000Z', 167],
    // Heure d'été (UTC+2) : mercredi 1er juillet 2026, 8 h à Paris.
    ['2026-07-01T06:00:00.000Z', 2 * 24 + 8],
  ])('%s → case %i, en heure de Paris', (iso, slot) => {
    expect(tariffHourSlot(new Date(iso))).toBe(slot);
  });

  it('suit le changement d’heure du 29 mars 2026 (2 h → 3 h à Paris)', () => {
    expect(tariffHourSlot(new Date('2026-03-29T00:59:00.000Z'))).toBe(6 * 24 + 1);
    expect(tariffHourSlot(new Date('2026-03-29T01:00:00.000Z'))).toBe(6 * 24 + 3);
  });
});
