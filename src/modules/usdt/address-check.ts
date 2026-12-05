import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

/**
 * A crypto address as written, checked before coins go to it: which network
 * it belongs to, and whether it is whole — its own checksum agreeing, so a
 * letter misread from a photo or dropped in a paste is caught at the counter,
 * not after the coins are gone.
 *
 * Pure, and the same in the browser and on the server.
 */

export type AddressNetwork = 'TRON' | 'EVM' | 'BTC' | 'SOLANA' | 'TON' | 'UNKNOWN';

export interface AddressCheck {
  /** The address alone, spaces and line breaks taken out. */
  address: string;
  network: AddressNetwork;
  /** How the customer's app names it. */
  label: string;
  /** ok: whole and its checksum agrees; bad: its checksum does not — a letter is wrong; unchecked: a form this does not verify. */
  status: 'ok' | 'bad' | 'unchecked';
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value % 256n));
    value /= 256n;
  }
  for (const char of text) {
    if (char !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** TRON: base58 with a four-byte double-SHA256 checksum, its first byte 0x41. */
function tronOk(address: string): boolean {
  const bytes = base58Decode(address);
  if (!bytes || bytes.length !== 25 || bytes[0] !== 0x41) return false;
  const body = bytes.slice(0, 21);
  const check = sha256(sha256(body)).slice(0, 4);
  return check.every((byte, index) => byte === bytes[21 + index]);
}

/** ERC20 / BEP20: all one case carries no checksum; mixed case must agree with EIP-55. */
function evmStatus(address: string): 'ok' | 'bad' | 'unchecked' {
  const hex = address.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return 'unchecked';
  const hash = keccak_256(new TextEncoder().encode(hex.toLowerCase()));
  for (let i = 0; i < 40; i += 1) {
    const nibble = (hash[i >> 1]! >> (i % 2 === 0 ? 4 : 0)) & 0xf;
    const char = hex[i]!;
    if (/[a-f]/i.test(char) && (nibble >= 8 ? char !== char.toUpperCase() : char !== char.toLowerCase())) return 'bad';
  }
  return 'ok';
}

/** Spaces, line breaks and the marks a phone adds taken out of a pasted or read address. */
export function cleanAddress(text: string): string {
  return text.replace(/[\s​-‏‪-‮⁦-⁩]/g, '');
}

export function checkAddress(text: string): AddressCheck | null {
  const address = cleanAddress(text);
  if (!address) return null;
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
    return { address, network: 'TRON', label: 'TRC20 (TRON)', status: tronOk(address) ? 'ok' : 'bad' };
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(address)) {
    return { address, network: 'EVM', label: 'BEP20 / ERC20', status: evmStatus(address) };
  }
  if (/^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(address)) {
    return { address, network: 'BTC', label: 'Bitcoin', status: 'unchecked' };
  }
  if (/^(EQ|UQ)[A-Za-z0-9_-]{46}$/.test(address)) {
    return { address, network: 'TON', label: 'TON', status: 'unchecked' };
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    return { address, network: 'SOLANA', label: 'Solana', status: 'unchecked' };
  }
  return { address, network: 'UNKNOWN', label: '', status: 'unchecked' };
}

/** The address in fours, for the eye to compare with the customer's screen. */
export function addressGroups(address: string): string[] {
  // 0x and its first four together, so the groups fall as a wallet shows them.
  if (/^0x/i.test(address)) {
    const [first = '', ...rest] = address.slice(2).match(/.{1,4}/g) ?? [];
    return [`0x${first}`, ...rest];
  }
  return address.match(/.{1,4}/g) ?? [];
}
