/**
 * A photo or video sent in HD comes as two messages: the ordinary copy, then
 * the HD copy, with its own id and the same caption, tied to the first. The
 * phone shows one; read as two, «استلام 1000» under an HD photo was booked
 * twice. The HD copy is taken as the first message, under the first's id, so
 * whatever was done for that message is not done again.
 *
 * Pure: the message's content in, the first message's id out, or null.
 */

/** WhatsApp's MessageAssociation types that are one picture or video uploaded twice. */
const DUAL_UPLOAD = new Set([
  5, // HD_VIDEO_DUAL_UPLOAD
  10, // HD_IMAGE_DUAL_UPLOAD
  19, // HEVC_VIDEO_DUAL_UPLOAD
]);

interface Association {
  associationType?: number | null;
  parentMessageKey?: { id?: string | null } | null;
}

interface Content {
  messageContextInfo?: { messageAssociation?: Association | null } | null;
  associatedChildMessage?: { message?: Content | null } | null;
}

export function hdOriginalId(content: Content | null | undefined): string | null {
  const association =
    content?.associatedChildMessage?.message?.messageContextInfo?.messageAssociation ??
    content?.messageContextInfo?.messageAssociation;
  if (!association || !DUAL_UPLOAD.has(Number(association.associationType))) return null;
  return association.parentMessageKey?.id || null;
}
