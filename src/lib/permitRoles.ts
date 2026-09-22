import type { WorkAssignmentRole } from '@/types'

// Единый источник правды для должностной лестницы наряда-допуска.
// Должность — это src/types.User['position'] (свободный текст, например
// «Мастер участка», «Бригадир», «Главный инженер»), а НЕ role_level (это
// системная роль доступа в панели — отдельное измерение, см. CLAUDE.md).
//
// Лестница: рабочий < бригадир < мастер < ИТР. Человек с более высоким рангом
// может исполнять роль более низкого (приказ ГБУ «Гормост» №2 от 12.01.2026,
// п.18.2 — бригадир, прошедший обучение, может замещать мастера).

export type PermitRank = 'WORKER' | 'BRIGADIER' | 'MASTER' | 'ITR'

const RANK_ORDER: PermitRank[] = ['WORKER', 'BRIGADIER', 'MASTER', 'ITR']

const ITR_KEYWORDS = [
  'итр', 'инженер', 'начальник', 'энергетик', 'механик',
  'прораб', 'производитель работ', 'специалист',
]

export function permitRank(position: string | null | undefined): PermitRank {
  const p = (position ?? '').toLowerCase()
  if (ITR_KEYWORDS.some(k => p.includes(k))) return 'ITR'
  if (p.includes('мастер')) return 'MASTER'
  if (p.includes('бригадир')) return 'BRIGADIER'
  return 'WORKER'
}

/** true, если ранг должности ≥ min (более высокий ранг покрывает более низкий). */
export function rankAtLeast(position: string | null | undefined, min: PermitRank): boolean {
  return RANK_ORDER.indexOf(permitRank(position)) >= RANK_ORDER.indexOf(min)
}

// ── Право выдавать наряд-допуск (приказ №2 от 12.01.2026, п.18.1) ──────────
// Приказ перечисляет ~20 конкретных должностей (гл. энергетик/механик
// учреждения, начальники управлений/участков/служб/отделов и их замы,
// гл./ведущий инженер, производитель работ и т.п.) — это ОТДЕЛЬНЫЙ, более
// узкий список, чем общий ранг ИТР: рядовой инженер или мастер участка
// приказом правом выдавать наряд не наделены, выдающий — только руководящая
// должность своего подразделения.

const ISSUER_KEYWORDS = [
  'энергетик', 'механик', 'начальник', 'главный инженер', 'ведущий инженер',
  'производитель работ', 'прораб',
]

export function isPermitIssuerPosition(position: string | null | undefined): boolean {
  const p = (position ?? '').toLowerCase()
  if (!p) return false
  return ISSUER_KEYWORDS.some(k => p.includes(k))
}

/** Профессия/должность для печатной формы наряда (п.6 «Состав исполнителей»). */
export const WORK_ASSIGNMENT_ROLE_LABELS: Record<WorkAssignmentRole, string> = {
  WORKER: 'рабочий',
  BRIGADIER: 'бригадир',
  MASTER: 'мастер',
  ITR: 'ИТР',
  DRIVER: 'водитель',
}
