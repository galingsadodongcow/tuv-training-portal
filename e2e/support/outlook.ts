import { burn } from '@kenjiuno/msgreader/lib/Burner.js'
import { TypeEnum } from '@kenjiuno/msgreader/lib/Reader.js'

// All customer details are made up. This repository is public.
export function outlookFile(subject: string, lines: string[]) {
  const text = (name: string, value: string) => {
    const bytes = new Uint8Array(Buffer.from(value, 'utf16le'))
    return { name, type: TypeEnum.DOCUMENT, binaryProvider: () => bytes, length: bytes.length }
  }
  const file = burn([
    { name: 'Root Entry', type: TypeEnum.ROOT, length: 0, children: [1, 2] },
    text('__substg1.0_0037001F', subject),
    text('__substg1.0_1000001F', lines.join('\r\n')),
  ])
  return { name: 'email.msg', mimeType: 'application/vnd.ms-outlook', buffer: Buffer.from(file) }
}
