import type { Audit } from './schema'

export function newId(): string {
  return crypto.randomUUID()
}

export function nowISO(): string {
  return new Date().toISOString()
}

type WithoutAudit<T> = Omit<T, keyof Audit> & Partial<Audit>

/** Fills audit fields: keeps `createdAt/By` of existing records, always refreshes `updatedAt/By`. */
export function stamp<T extends Audit>(record: WithoutAudit<T>, actorId: string, now = nowISO()): T {
  return {
    ...record,
    createdAt: record.createdAt ?? now,
    createdBy: record.createdBy ?? actorId,
    updatedAt: now,
    updatedBy: actorId,
  } as T
}

export function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((x) => x.id === item.id)
  if (idx === -1) return [...list, item]
  const copy = [...list]
  copy[idx] = item
  return copy
}

export function removeById<T extends { id: string }>(list: T[], id: string): T[] {
  return list.filter((x) => x.id !== id)
}
