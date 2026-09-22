import { describe, it, expect } from 'vitest'
import { permitRank, rankAtLeast, isPermitIssuerPosition } from './permitRoles'

// ── permitRank — единый источник правды: рабочий < бригадир < мастер < ИТР ──
// (CLAUDE.md: должность — текст в UserWithAssignment.position, НЕ role_level)

describe('permitRank', () => {
  it('null/empty position → WORKER (рядовой по умолчанию)', () => {
    expect(permitRank(null)).toBe('WORKER')
    expect(permitRank(undefined)).toBe('WORKER')
    expect(permitRank('')).toBe('WORKER')
  })

  it('"Рабочий" → WORKER', () => {
    expect(permitRank('Рабочий')).toBe('WORKER')
    expect(permitRank('дорожный рабочий 2 разряда')).toBe('WORKER')
  })

  it('"Бригадир" → BRIGADIER', () => {
    expect(permitRank('Бригадир')).toBe('BRIGADIER')
  })

  it('"Мастер участка" → MASTER', () => {
    expect(permitRank('Мастер участка')).toBe('MASTER')
    expect(permitRank('мастер')).toBe('MASTER')
  })

  it('engineering/management titles → ITR', () => {
    expect(permitRank('Главный инженер')).toBe('ITR')
    expect(permitRank('Начальник участка')).toBe('ITR')
    expect(permitRank('Главный энергетик')).toBe('ITR')
    expect(permitRank('Главный механик')).toBe('ITR')
    expect(permitRank('Производитель работ (прораб)')).toBe('ITR')
    expect(permitRank('Специалист по охране труда')).toBe('ITR')
    expect(permitRank('ИТР')).toBe('ITR')
  })

  it('ITR keywords win over "мастер"/"бригадир" substrings when both present', () => {
    // "начальник" перевешивает "мастер" — встречается в реальных карточках вида
    // "начальник участка (мастер по совместительству)" — считаем такого ИТР.
    expect(permitRank('начальник участка, мастер')).toBe('ITR')
  })
})

describe('rankAtLeast', () => {
  it('WORKER удовлетворяет только WORKER', () => {
    expect(rankAtLeast('Рабочий', 'WORKER')).toBe(true)
    expect(rankAtLeast('Рабочий', 'BRIGADIER')).toBe(false)
  })

  it('MASTER удовлетворяет WORKER/BRIGADIER/MASTER, но не ITR', () => {
    expect(rankAtLeast('Мастер участка', 'WORKER')).toBe(true)
    expect(rankAtLeast('Мастер участка', 'BRIGADIER')).toBe(true)
    expect(rankAtLeast('Мастер участка', 'MASTER')).toBe(true)
    expect(rankAtLeast('Мастер участка', 'ITR')).toBe(false)
  })

  it('ITR удовлетворяет любому минимальному рангу (может подменить мастера/бригадира)', () => {
    expect(rankAtLeast('Главный инженер', 'WORKER')).toBe(true)
    expect(rankAtLeast('Главный инженер', 'BRIGADIER')).toBe(true)
    expect(rankAtLeast('Главный инженер', 'MASTER')).toBe(true)
    expect(rankAtLeast('Главный инженер', 'ITR')).toBe(true)
  })

  it('BRIGADIER не дотягивает до MASTER/ITR', () => {
    expect(rankAtLeast('Бригадир', 'MASTER')).toBe(false)
    expect(rankAtLeast('Бригадир', 'ITR')).toBe(false)
  })
})

// ── isPermitIssuerPosition — право выдавать наряд-допуск (приказ №2 п.18.1) ──

describe('isPermitIssuerPosition', () => {
  it('должности из п.18.1 приказа №2 — имеют право выдавать наряд', () => {
    expect(isPermitIssuerPosition('Главный энергетик')).toBe(true)
    expect(isPermitIssuerPosition('Главный механик')).toBe(true)
    expect(isPermitIssuerPosition('Начальник участка')).toBe(true)
    expect(isPermitIssuerPosition('Заместитель начальника участка')).toBe(true)
    expect(isPermitIssuerPosition('Главный инженер')).toBe(true)
    expect(isPermitIssuerPosition('Производитель работ')).toBe(true)
    expect(isPermitIssuerPosition('Старший производитель работ')).toBe(true)
    expect(isPermitIssuerPosition('Ведущий инженер')).toBe(true)
    expect(isPermitIssuerPosition('Начальник службы')).toBe(true)
  })

  it('рядовые должности не имеют права выдавать наряд', () => {
    expect(isPermitIssuerPosition('Рабочий')).toBe(false)
    expect(isPermitIssuerPosition('Бригадир')).toBe(false)
    expect(isPermitIssuerPosition(null)).toBe(false)
  })

  it('мастер участка сам по себе не входит в п.18.1 (он получатель наряда, не выдающий)', () => {
    expect(isPermitIssuerPosition('Мастер участка')).toBe(false)
  })
})
