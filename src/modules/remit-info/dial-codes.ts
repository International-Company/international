/**
 * Each country's international calling code, by its ISO code — the countries
 * of the remittance desk's world list, so a number can be written with its
 * country picked from the same names the office already searches by.
 *
 * Plain data, safe in the browser.
 */
export const DIAL_CODES: Record<string, string> = {
  PS: '970', IL: '972', JO: '962', EG: '20', SA: '966', AE: '971', QA: '974', KW: '965',
  BH: '973', OM: '968', YE: '967', IQ: '964', SY: '963', LB: '961', TR: '90', LY: '218',
  TN: '216', DZ: '213', MA: '212', MR: '222', SD: '249', SS: '211', SO: '252', DJ: '253',
  KM: '269', IR: '98', AF: '93', PK: '92', IN: '91', BD: '880', LK: '94', NP: '977',
  MV: '960', CN: '86', HK: '852', TW: '886', JP: '81', KR: '82', PH: '63', ID: '62',
  MY: '60', SG: '65', TH: '66', VN: '84', KH: '855', MM: '95', KZ: '7', UZ: '998',
  KG: '996', TJ: '992', TM: '993', AZ: '994', GE: '995', AM: '374', CY: '357', GR: '30',
  DE: '49', FR: '33', IT: '39', ES: '34', PT: '351', NL: '31', BE: '32', AT: '43',
  IE: '353', FI: '358', LU: '352', MT: '356', SK: '421', SI: '386', EE: '372', LV: '371',
  LT: '370', HR: '385', GB: '44', CH: '41', SE: '46', NO: '47', DK: '45', IS: '354',
  PL: '48', CZ: '420', HU: '36', RO: '40', BG: '359', RS: '381', BA: '387', AL: '355',
  MK: '389', ME: '382', XK: '383', MD: '373', UA: '380', BY: '375', RU: '7', US: '1',
  CA: '1', MX: '52', BR: '55', AR: '54', CL: '56', CO: '57', PE: '51', VE: '58',
  EC: '593', BO: '591', PY: '595', UY: '598', PA: '507', CR: '506', GT: '502', HN: '504',
  SV: '503', NI: '505', DO: '1', CU: '53', JM: '1', HT: '509', AU: '61', NZ: '64',
  ZA: '27', NG: '234', GH: '233', KE: '254', ET: '251', ER: '291', TZ: '255', UG: '256',
  RW: '250', SN: '221', ML: '223', NE: '227', TD: '235', CM: '237', CI: '225', CD: '243',
  AO: '244', MZ: '258', ZM: '260', ZW: '263', MG: '261', MU: '230',
};

/**
 * Where an international number belongs: the longest calling code it starts
 * with. A code shared by several (+1, +7) goes to the one named first in
 * `prefer`, else the first in the list.
 */
export function countryOfNumber(digits: string, prefer: string[] = ['US', 'RU']): string | null {
  let best: string | null = null;
  for (const [code, dial] of Object.entries(DIAL_CODES)) {
    if (!digits.startsWith(dial)) continue;
    const current = best ? DIAL_CODES[best]! : '';
    if (dial.length > current.length || (dial.length === current.length && prefer.includes(code) && !prefer.includes(best!))) {
      best = code;
    }
  }
  return best;
}

/** The flag of a country as its two regional letters — drawn as a flag where the device can. */
export function flagOf(code: string): string {
  return code
    .toUpperCase()
    .replace(/[A-Z]/g, (letter) => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65));
}

/**
 * The whole number, international, from a country and what was typed: the
 * leading zero of a local number left off. Typed with a + or 00 already, it is
 * kept as written.
 */
export function internationalNumber(country: string, typed: string): string {
  const digits = typed.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return `+${digits.slice(1).replace(/\D/g, '')}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  const local = digits.replace(/^0+/, '');
  return local ? `+${DIAL_CODES[country] ?? ''}${local}` : '';
}
