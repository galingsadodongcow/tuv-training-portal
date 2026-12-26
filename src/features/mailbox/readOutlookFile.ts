import * as msgreader from '@kenjiuno/msgreader'

// The package is CommonJS. Bundlers disagree on where its default export lands.
type Reader = typeof msgreader.default
const interop = msgreader as unknown as { default: Reader | { default: Reader } }
const MsgReader = typeof interop.default === 'function' ? interop.default : interop.default.default

// Server Actions accept requests up to 1 MB.
export const MAX_OUTLOOK_FILE_BYTES = 900_000

export interface OutlookEmail {
  messageId: string | null
  subject: string
  senderEmail: string
  sentAt: string | null
  body: string
}

// Every Outlook .msg file is a compound file and starts with these bytes.
const COMPOUND_FILE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

export function readOutlookFile(file: ArrayBuffer): OutlookEmail {
  if (file.byteLength > MAX_OUTLOOK_FILE_BYTES) throw new Error('The Outlook file must be 900 KB or smaller.')
  const start = new Uint8Array(file, 0, Math.min(8, file.byteLength))
  if (!COMPOUND_FILE_SIGNATURE.every((byte, index) => start[index] === byte)) {
    throw new Error('Choose an Outlook message file (.msg).')
  }

  let data
  try {
    data = new MsgReader(file).getFileData()
  } catch {
    throw new Error('The Outlook file could not be read.')
  }
  if (data.error || !data.body?.trim()) throw new Error('The Outlook file has no readable message text.')

  const sent = new Date(data.clientSubmitTime ?? data.messageDeliveryTime ?? '')
  return {
    messageId: data.messageId?.trim() || null,
    subject: data.subject?.trim() ?? '',
    senderEmail: (data.senderSmtpAddress ?? data.senderEmail ?? '').trim().toLowerCase(),
    sentAt: Number.isNaN(sent.getTime()) ? null : sent.toISOString(),
    body: data.body,
  }
}
