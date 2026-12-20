import { toPublicSettings } from './public-settings.js';

describe('toPublicSettings', () => {
  it('flattens allow-listed keys and drops everything else', () => {
    expect(
      toPublicSettings([
        { key: 'phones', value: ['9084569937', '7505698729'] },
        { key: 'whatsapp', value: '919084569937' },
        { key: 'address', value: { town: 'Seohara', full: 'Seohara, Bijnor' } },
        {
          key: 'hours',
          value: { short: 'Mon–Sat', long: 'Monday to Saturday' },
        },
        { key: 'bank', value: { account: '1234567890', ifsc: 'X' } },
        { key: 'smtpPassword', value: 'secret' },
      ]),
    ).toEqual({
      phones: '9084569937, 7505698729',
      whatsapp: '919084569937',
      'address.town': 'Seohara',
      'address.full': 'Seohara, Bijnor',
      'hours.short': 'Mon–Sat',
      'hours.long': 'Monday to Saturday',
    });
  });
});
