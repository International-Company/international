/**
 * A document sent to a customer from the inbox. Only what an office sends, and
 * checked by its first bytes as well as its name: it goes out from the
 * company's number, and is served back to the staff.
 */

export const MAX_FILE = 10 * 1024 * 1024;

const PDF = [0x25, 0x50, 0x44, 0x46];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLD_OFFICE = [0xd0, 0xcf, 0x11, 0xe0];

const KINDS: Record<string, { mimeType: string; starts?: number[] }> = {
  pdf: { mimeType: 'application/pdf', starts: PDF },
  docx: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', starts: ZIP },
  xlsx: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', starts: ZIP },
  pptx: { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', starts: ZIP },
  doc: { mimeType: 'application/msword', starts: OLD_OFFICE },
  xls: { mimeType: 'application/vnd.ms-excel', starts: OLD_OFFICE },
  csv: { mimeType: 'text/csv' },
  txt: { mimeType: 'text/plain' },
};

/** For the screen's file chooser. */
export const FILE_TYPES = Object.keys(KINDS).map((kind) => `.${kind}`);

const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? '';
export const sendable = (name: string): boolean => extensionOf(name) in KINDS;

/** The file ready to go, or why not, as an error key. */
export function readFile(name: string, bytes: Uint8Array): { bytes: Uint8Array; mimeType: string; fileName: string } | string {
  const kind = KINDS[extensionOf(name)];
  if (!kind) return 'errors.inboxFileKind';
  if (bytes.length === 0) return 'errors.inboxFileKind';
  if (bytes.length > MAX_FILE) return 'errors.inboxFileTooBig';
  if (kind.starts ? !kind.starts.every((byte, at) => bytes[at] === byte) : bytes.includes(0)) return 'errors.inboxFileKind';
  // The name alone, with nothing in it that reads as a path or a control.
  const fileName = name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/\\:*?"<>|]+/g, ' ').trim().slice(-120);
  return { bytes, mimeType: kind.mimeType, fileName };
}
