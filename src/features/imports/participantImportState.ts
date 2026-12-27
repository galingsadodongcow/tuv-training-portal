// Plain module: a 'use server' file may export async functions only. A value exported there is undefined in the browser.
import type { ParticipantImportRow } from './participantCsv'

export interface ParticipantImportState {
  status: 'idle' | 'preview' | 'success' | 'error'
  message: string
  rows: ParticipantImportRow[]
  fileErrors: string[]
}

export const initialParticipantImportState: ParticipantImportState = { status: 'idle', message: '', rows: [], fileErrors: [] }
