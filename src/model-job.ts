import type { Plan } from './generation.ts'
import type { Activity } from './plan-stream.ts'

export type JobStatus = 'running' | 'replacement' | 'cancelling' | 'cancelled' | 'completed' | 'failed' | 'interrupted'
export const jobActive = (status: JobStatus) => ['running', 'replacement', 'cancelling'].includes(status)
export interface ModelJob {
  id: string
  seq: number
  status: JobStatus
  started: number
  text: string
  parent: string | null
  rev: number
  activity: Activity | null
  previewSeq: number
  preview?: { plan: Plan; originalSize?: number[] } | null
  replacement: { token: string; block: string; choices: string[] } | null
  message: string | null
}
export interface JobSnapshot {
  job: ModelJob | null
  active: string | null
  rev: number
}
