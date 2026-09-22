import { describe, it, expect } from 'vitest'
import { OT_INSTRUCTIONS, otInstructionShortLabel, parseInstructionNums } from './otInstructions'

describe('OT_INSTRUCTIONS registry', () => {
  it('covers every instruction number referenced by the SRV-STR catalog (migration 057)', () => {
    // Same 33 real наряд-допуск variants transcribed into migration 057 —
    // every number they cite must resolve, or the catalog cites a fake number.
    const usedInCatalog = [
      5, 10, 14, 15, 17, 20, 41, 47, 65, 66, 82, 190,      // str_dsh
      21,                                                    // str_agp extra
      23,                                                    // str_sand extra
      19, 49, 69, 87, 118,                                   // str_sand_water extras
      6,                                                      // str_load extra
      3, 53,                                                  // str_paint extra
      43, 55, 62, 105,                                        // wash-family extras
      30, 35, 60,                                             // repair-family extras
      42, 135, 136,                                           // insulation extras
      16, 58, 109, 146,                                       // snow/cleanup extras
      13, 133, 147,                                           // misc
      40,                                                      // icicles extra
      162, 164,                                                // teplar
    ]
    for (const n of usedInCatalog) {
      expect(OT_INSTRUCTIONS[n], `instruction №${n} should exist in the registry`).toBeTruthy()
    }
  })

  it('the three Word-autonumbering gaps (87, 88, 89) were restored', () => {
    expect(OT_INSTRUCTIONS[87]).toContain('на воде с плавсредств')
    expect(OT_INSTRUCTIONS[88]).toContain('лифтера')
    expect(OT_INSTRUCTIONS[89]).toContain('лестниц')
  })

  it('does not invent numbers the source document does not have (spot-check known gaps)', () => {
    expect(OT_INSTRUCTIONS[46]).toBeUndefined()
    expect(OT_INSTRUCTIONS[59]).toBeUndefined()
    expect(OT_INSTRUCTIONS[148]).toBeUndefined()
  })
})

describe('otInstructionShortLabel', () => {
  it('strips the repeated "Инструкция по охране труда" prefix', () => {
    expect(otInstructionShortLabel(10)).toBe('для дорожного рабочего')
    expect(otInstructionShortLabel(147)).toBe('при проведении работ на высоте')
  })

  it('falls back to the full title when it does not use the standard prefix', () => {
    // №65 is phrased "Инструкция по оказанию доврачебной помощи" — different prefix
    expect(otInstructionShortLabel(65)).toBe('Инструкция по оказанию доврачебной помощи')
  })

  it('returns null for an unknown number', () => {
    expect(otInstructionShortLabel(9999)).toBeNull()
  })
})

describe('parseInstructionNums', () => {
  it('extracts numbers regardless of separator style', () => {
    expect(parseInstructionNums('10, 14, 15')).toEqual([10, 14, 15])
    expect(parseInstructionNums('10,14. 15  190')).toEqual([10, 14, 15, 190])
  })

  it('returns an empty array for blank input', () => {
    expect(parseInstructionNums('')).toEqual([])
  })
})
