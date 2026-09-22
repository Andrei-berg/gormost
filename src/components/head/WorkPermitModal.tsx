'use client'
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { WorkPlanWithItems, AuthSession, UserWithAssignment, ResolvedWorkPermitType, WorkerName } from '@/types'
import { fetchUsersWithAssignments, markWorkPlanPermit, fetchServiceWorkPermitTypes } from '@/lib/api-client'
import { isWorkerOnDuty } from '@/lib/shifts'
import { rankAtLeast, isPermitIssuerPosition, WORK_ASSIGNMENT_ROLE_LABELS } from '@/lib/permitRoles'
import { otInstructionShortLabel, parseInstructionNums } from '@/lib/otInstructions'
import { useConfirm } from '@/components/ConfirmDialog'
import WorkerPicker from '@/components/journal/WorkerPicker'

// ─── Russian month names ───────────────────────────────────────────────────
const RU_MONTHS = [
  'января','февраля','марта','апреля','мая','июня',
  'июля','августа','сентября','октября','ноября','декабря',
]

function fmtDate(dateStr: string): { day: string; month: string; year: string } {
  const d = new Date(dateStr + 'T00:00:00')
  return {
    day:   String(d.getDate()).padStart(2, '0'),
    month: RU_MONTHS[d.getMonth()],
    year:  String(d.getFullYear()),
  }
}

function addDay(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  d.setDate(d.getDate() + 1)
  return d.toISOString().split('T')[0]
}

const SERVICE_NAMES: Record<string, string> = {
  'SRV-ENG':  'Гл. Энергетик',
  'SRV-STR':  'СЭИС',
  'SRV-FIRE': 'Пожарная',
  'SRV-VENT': 'ЭВС',
  'SRV-CCTV': 'ВН и СС',
}

// ─── Work type templates ───────────────────────────────────────────────────

interface WorkTypeConfig {
  label: string
  factors: string
  instructionNums: string
  /** road works → include маячки in measure 2, ГИБДД in measure 4 */
  isRoadWork: boolean
  /** work-specific PPE instruction — becomes measure 2 in "during work" table */
  duringMeasure2: string
}

const EMPTY_WORK_TYPE: WorkTypeConfig = {
  label: 'Произвольный',
  factors: '',
  instructionNums: '',
  isRoadWork: false,
  duringMeasure2: 'Соблюдать технологию выполнения работ.',
}


// ─── Measure builders ──────────────────────────────────────────────────────

interface Measure { num: number; text: string; deadline: string }

function buildMeasuresBefore(instructionNums: string, isRoadWork: boolean): Measure[] {
  return [
    {
      num: 1, deadline: '',
      text: isRoadWork
        ? 'Проверить и подготовить технику, оборудование и средства ограждения. Получить и проверить средства индивидуальной защиты и ТГС-3.'
        : 'Проверить и подготовить технику, оборудование и средства ограждения. Получить и проверить средства индивидуальной защиты.',
    },
    {
      num: 2, deadline: '',
      text: isRoadWork
        ? 'Проверить наличие и работу проблесковых маячков на машинах, состояние и работу импульсных дорожных знаков, наличие воды и медицинской аптечки.'
        : 'Проверить наличие воды и медицинской аптечки.',
    },
    {
      num: 3, deadline: '',
      text: `Провести целевой инструктаж по инструкциям №\u00a0${instructionNums} и требованиям «Временного порядка…» с указанием особенностей места и времени работы. Довести сигналы оповещения о возникновении опасности и определить порядок действий по ним.`,
    },
    {
      num: 4, deadline: '',
      text: isRoadWork
        ? 'Получить разрешение (оповестить) отдела ГИБДД (ЦОДД) на выполнение работ. Доложить диспетчеру ГБУ «Гормост» о выходе на выполнение работ.'
        : 'Доложить диспетчеру ГБУ «Гормост» о выходе на выполнение работ.',
    },
    { num: 5, deadline: 'По прибытии на место работ', text: 'Установить ограждение зоны производства работ согласно типовой схеме.' },
    { num: 6, deadline: 'По прибытии на место работ', text: 'Указать маршруты безопасного передвижения в зоне производства работ.' },
  ]
}

function buildMeasuresDuring(duringMeasure2: string): Measure[] {
  return [
    { num: 1, deadline: 'Постоянно, в ходе работы', text: 'Контролировать обстановку на проезжей части вблизи зоны производства работ. Немедленно подать сигнал при возникновении опасности.' },
    { num: 2, deadline: 'Постоянно, в ходе работы', text: duringMeasure2 },
    { num: 3, deadline: 'Постоянно, в ходе работы', text: 'Работать с включёнными проблесковыми маячками на машинах и импульсными дорожными знаками.' },
    { num: 4, deadline: 'Постоянно, в ходе работы', text: 'Не выходить за пределы рабочей зоны; в зоне производства работ перемещаться только с разрешения руководителя работ.' },
    { num: 5, deadline: 'Постоянно, в ходе работы', text: 'Работать в сигнальном жилете и каске, противогазы (самоспасатели) держать в машине в рабочей зоне.' },
    { num: 6, deadline: 'Постоянно, в ходе работы', text: 'Каждые полчаса контролировать состояние газовоздушной среды газосигнализатором ТГС-3.' },
  ]
}

// ─── HTML generator ────────────────────────────────────────────────────────

interface PermitFields {
  permitNumber:        string
  issueDate:           string      // YYYY-MM-DD
  validUntil:          string      // YYYY-MM-DD
  supervisor:          string
  supervisorPosition:  string
  executor:            string
  executorPosition:    string
  workItems:           Array<{ location: string; description: string; timeStart?: string; timeEnd?: string }>
  startTime:           string
  startDate:           string
  endTime:             string
  endDate:             string
  issuedBy:            string
  issuedByPosition:    string
  workers:             Array<{ name: string; position: string }>
  vehicles:            string[]
  vehicleNotes:        string
  // work-type specific
  factors:             string
  instructionNums:     string
  isRoadWork:          boolean
  duringMeasure2:      string
  customWorkLabel:     string
}

function generateHTML(f: PermitFields): string {
  const td = (content: string, extra = '') =>
    `<td style="padding:4px 6px;border:1px solid #000;${extra}">${content}</td>`
  const th = (content: string, extra = '') =>
    `<td style="padding:4px 6px;border:1px solid #000;font-weight:bold;text-align:center;background:#f0f0f0;${extra}">${content}</td>`

  const issueD = fmtDate(f.issueDate)
  const validD = fmtDate(f.validUntil)
  const startD = fmtDate(f.startDate)
  const endD   = fmtDate(f.endDate)

  const measuresBefore = buildMeasuresBefore(f.instructionNums, f.isRoadWork)
  const measuresDuring = buildMeasuresDuring(f.duringMeasure2)

  const supervisorShort = f.supervisor
    ? f.supervisor.split(' ').map((p, i) => i === 0 ? p : p[0] + '.').join(' ')
    : '______'
  const bothShort = supervisorShort

  const measureBeforeRows = measuresBefore.map(m => `
    <tr>
      ${td(String(m.num), 'text-align:center;width:30px')}
      ${td(m.text)}
      ${td(m.deadline, 'width:140px')}
      ${td(supervisorShort, 'width:100px;text-align:center')}
    </tr>`).join('')

  const measureDuringRows = measuresDuring.map(m => `
    <tr>
      ${td(String(m.num), 'text-align:center;width:30px')}
      ${td(m.text)}
      ${td(m.deadline, 'width:140px')}
      ${td(bothShort, 'width:120px')}
    </tr>`).join('')

  // Workers table — 8 rows minimum
  const workerRows = Array.from({ length: Math.max(8, f.workers.length + 2) }, (_, i) => {
    const w = f.workers[i]
    return `<tr style="height:22px">
      ${td(String(i + 1), 'text-align:center;width:30px')}
      ${td(w?.name ?? '', 'min-width:160px')}
      ${td(w?.position ?? '', 'min-width:140px')}
      ${td(w ? supervisorShort : '', 'width:100px;text-align:center')}
      ${td('', 'width:120px')}
    </tr>`
  }).join('')

  // Vehicle table — 5 rows minimum, vehicle notes in last
  const vehicleRows = Array.from({ length: Math.max(5, f.vehicles.length + 2) }, (_, i) => {
    const v = f.vehicles[i] ?? (i === f.vehicles.length && f.vehicleNotes ? f.vehicleNotes : '')
    return `<tr style="height:22px">
      ${td(String(i + 1), 'text-align:center;width:30px')}
      ${td(v, 'min-width:140px')}
      ${td('', 'width:100px')}
      ${td('', 'min-width:140px')}
    </tr>`
  }).join('')

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Наряд-допуск</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Times New Roman', serif; font-size: 11pt; color: #000; background: #fff; }
  @page { size: A4 portrait; margin: 15mm 15mm 20mm 20mm; }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    /* repeat table header on every page */
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    /* never split a row across pages */
    tr { break-inside: avoid; page-break-inside: avoid; }
    /* keep section heading with the table that follows */
    .section-title { break-after: avoid; page-break-after: avoid; }
    /* signature block stays together */
    .sig-block { break-inside: avoid; page-break-inside: avoid; }
    /* small no-break helper */
    .no-break { break-inside: avoid; page-break-inside: avoid; }
  }
  table { border-collapse: collapse; width: 100%; margin-bottom: 8px; }
  /* keep rows together in screen preview too */
  tr { break-inside: avoid; page-break-inside: avoid; }
  thead { display: table-header-group; }
  h2 { font-size: 14pt; text-align: center; font-weight: bold; margin: 10px 0 4px; }
  p { margin-bottom: 5px; }
  .section-title { font-weight: bold; margin: 8px 0 4px; }
  .underline { border-bottom: 1px solid #000; display: inline-block; min-width: 40px; }
  .sig-block { margin-top: 12px; }
  .app-label { text-align: right; font-size: 10pt; margin-bottom: 4px; }
  .footer-note { text-align: right; font-size: 9pt; color: #555; margin-top: 16px; }
</style>
</head>
<body>
  <div class="app-label">Приложение 1</div>

  <h2>НАРЯД – ДОПУСК &nbsp;№&nbsp;<span class="underline">&nbsp;${f.permitNumber || '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;'}&nbsp;</span>&nbsp;&nbsp; Экз. №&nbsp;<span class="underline">&nbsp;1&nbsp;</span></h2>
  <p style="text-align:center;margin-bottom:10px">на производство работ повышенной опасности</p>

  <p>
    Выдан &laquo;<span class="underline">&nbsp;${issueD.day}&nbsp;</span>&raquo;&nbsp;${issueD.month}&nbsp;${issueD.year}&nbsp;г.
    &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
    Действителен до &laquo;<span class="underline">&nbsp;${validD.day}&nbsp;</span>&raquo;&nbsp;${validD.month}&nbsp;${validD.year}&nbsp;г.
  </p>

  <p class="section-title" style="margin-top:8px">1.&nbsp;Руководитель работ / Ответственный исполнитель работ</p>
  <p>
    <b>Руководитель работ:</b>&nbsp;${f.supervisor || '___________________________'},&nbsp;${f.supervisorPosition || '________________________'}
    <br><span style="font-size:9pt;color:#555;padding-left:140px">(Ф.И.О, должность)</span>
  </p>

  <p>
    <b>Ответственный исполнитель работ:</b>&nbsp;${f.executor || '___________________________'},&nbsp;${f.executorPosition || '________________________'}
    <br><span style="font-size:9pt;color:#555;padding-left:200px">(Ф.И.О, должность)</span>
  </p>

  ${f.workItems.length > 0 || f.customWorkLabel ? `
  <p class="section-title" style="margin-top:8px">2.&nbsp;На выполнение работ:</p>
  <p>
    ${f.workItems.map(i => `${i.location || ''} — ${i.description || ''}${i.timeStart ? ` (${i.timeStart}${i.timeEnd ? `–${i.timeEnd}` : ''})` : ''}`).join('; ')}
    ${f.customWorkLabel ? `${f.workItems.length > 0 ? '; ' : ''}${f.customWorkLabel}` : ''}
  </p>` : ''}

  <p style="margin-top:8px">
    <b>3.&nbsp;Опасные производственные факторы</b>, которые действуют или могут возникнуть независимо от выполняемой работы в местах её производства:
    &nbsp;${f.factors}
  </p>

  <p class="section-title" style="margin-top:8px">
    4.&nbsp;До начала производства работ необходимо выполнить следующие мероприятия:
  </p>
  <p>
    Начало работ в&nbsp;<b><span class="underline">&nbsp;${f.startTime || '__'}&nbsp;</span></b>&nbsp;
    &laquo;<span class="underline">&nbsp;${startD.day}&nbsp;</span>&raquo;&nbsp;${startD.month}&nbsp;${startD.year}&nbsp;г.
  </p>

  <table>
    <thead><tr>
      ${th('№<br>п/п', 'width:30px')}
      ${th('Наименование мероприятия')}
      ${th('Срок выполнения', 'width:140px')}
      ${th('Ответственный руководитель<br>(фамилия, инициалы)', 'width:120px')}
    </tr></thead>
    <tbody>${measureBeforeRows}</tbody>
  </table>

  <p>
    Окончание работ:&nbsp;<b><span class="underline">&nbsp;${f.endTime || '__'}&nbsp;</span></b>&nbsp;
    &laquo;<span class="underline">&nbsp;${endD.day}&nbsp;</span>&raquo;&nbsp;${endD.month}&nbsp;${endD.year}&nbsp;г.
  </p>

  <p class="section-title">5.&nbsp;В процессе производства работ необходимо выполнить следующие мероприятия:</p>

  <table>
    <thead><tr>
      ${th('№<br>п/п', 'width:30px')}
      ${th('Наименование мероприятия')}
      ${th('Срок выполнения', 'width:140px')}
      ${th('Руководитель работ<br>(фамилия, инициалы)', 'width:140px')}
    </tr></thead>
    <tbody>${measureDuringRows}</tbody>
  </table>

  <p class="section-title">6.&nbsp;Состав исполнителей работ:</p>
  <table>
    <thead><tr>
      ${th('№<br>п/п', 'width:30px')}
      ${th('Фамилия, инициалы')}
      ${th('Профессия, должность')}
      ${th('С условиями работы ознакомил,<br>инструктаж провёл (роспись, ФИО)', 'width:140px')}
      ${th('С условиями работ ознакомлен,<br>инструктаж получил (подпись)', 'width:120px')}
    </tr></thead>
    <tbody>${workerRows}</tbody>
  </table>

  <p class="section-title">6.1&nbsp;Используемый транспорт, средства механизации и оборудование:</p>
  <table>
    <thead><tr>
      ${th('№<br>п/п', 'width:30px')}
      ${th('Марка машины, средств механизации, оборудования')}
      ${th('№ машины /<br>оборудования', 'width:100px')}
      ${th('Фамилия, инициалы работника,<br>за кем закреплено')}
    </tr></thead>
    <tbody>${vehicleRows}</tbody>
  </table>

  <div class="sig-block">
    <p>
      <b>7.&nbsp;Наряд-допуск выдал:</b>&nbsp;${f.issuedBy || '___________________________'},&nbsp;${f.issuedByPosition || '________________________'}
      <br><span style="font-size:9pt;color:#555;padding-left:160px">(уполномоченный приказом руководителя организации, Ф.И.О, должность, подпись)</span>
    </p>
    <div style="display:flex;gap:60px;align-items:flex-end;margin-top:6px">
      <span style="flex:1;border-bottom:1px solid #000"></span>
      <span style="white-space:nowrap;font-size:9pt;color:#666">(подпись)</span>
    </div>

    <p style="margin-top:10px">
      <b>Наряд-допуск принял:</b>&nbsp;${f.supervisorPosition || '________________________'},&nbsp;${f.supervisor || '___________________________'}
      <br><span style="font-size:9pt;color:#555;padding-left:140px">(должность, Ф.И.О, подпись)</span>
    </p>
    <div style="display:flex;gap:60px;align-items:flex-end;margin-top:6px">
      <span style="flex:1;border-bottom:1px solid #000"></span>
      <span style="white-space:nowrap;font-size:9pt;color:#666">(подпись)</span>
    </div>

    <p style="margin-top:10px"><b>8.</b>&nbsp;Письменное разрешение действующей организации (эксплуатирующей организации) на производство работ имеется <span style="font-size:9pt;color:#777">(при работе на территории другой организации)</span>.</p>
    <p>Мероприятия по безопасности производства (в том числе строительного) согласованы&nbsp;<span style="border-bottom:1px solid #000;display:inline-block;flex:1;min-width:200px">&nbsp;</span></p>
    <p style="font-size:9pt;color:#555">(должность, Ф.И.О., подпись уполномоченного представителя действующего предприятия или эксплуатирующей организации)</p>

    <p style="margin-top:8px">
      <b>9.</b>&nbsp;Рабочее место и условия труда проверил. Мероприятия по безопасности работ, указанные в наряде-допуске, выполнены.<br>
      Разрешаю приступить к выполнению работ.<br>
      Руководитель работ:&nbsp;${f.supervisor || '______________________'},&nbsp;${f.supervisorPosition || '______________________'}
    </p>
    <div style="display:flex;gap:60px;align-items:flex-end;margin-top:4px">
      <span style="white-space:nowrap;font-size:9pt;color:#666">(Ф.И.О., должность, подпись, дата)</span>
      <span style="flex:1;border-bottom:1px solid #000"></span>
    </div>

    <p style="margin-top:10px"><b>10.</b>&nbsp;Наряд-допуск продлён до&nbsp;<span style="border-bottom:1px solid #000;display:inline-block;min-width:200px">&nbsp;</span></p>
    <p style="font-size:9pt;color:#555">(дата, подпись лица, выдавшего наряд-допуск)</p>

    <p style="margin-top:8px"><b>11.</b>&nbsp;Работа выполнена в полном объёме. Материал, инструмент, приспособления убраны. Люди выведены. Наряд-допуск закрыт.</p>
    <div style="display:flex;gap:40px;margin-top:6px">
      <div style="flex:1">
        <div>Руководитель работ</div>
        <div style="border-bottom:1px solid #000;min-height:20px;margin-top:4px"></div>
        <div style="font-size:9pt;color:#555">(дата, подпись)</div>
      </div>
      <div style="flex:1">
        <div>Лицо, выдавшее наряд-допуск</div>
        <div style="border-bottom:1px solid #000;min-height:20px;margin-top:4px"></div>
        <div style="font-size:9pt;color:#555">(дата, подпись)</div>
      </div>
    </div>

    <p style="margin-top:8px">Примечания:&nbsp;<span style="border-bottom:1px solid #000;display:inline-block;min-width:300px">&nbsp;</span></p>
  </div>

  <div class="footer-note">
    К приказу ГБУ «Гормост» от «12» января 2026 г. № 2
  </div>
</body>
</html>`
}

// ─── Permit picker helpers ─────────────────────────────────────────────────
// Роль в наряде — по должностной лестнице src/lib/permitRoles.ts (текстовое
// поле position), а не по role_level (системный доступ в панели — другое
// измерение, см. CLAUDE.md).

function isUserOnDutyDate(u: UserWithAssignment, dateStr: string): boolean {
  const a = u.assignment
  if (!a || !a.schedule_code) return false
  return isWorkerOnDuty({ ...a, schedule_code: a.schedule_code }, new Date(dateStr + 'T00:00:00'))
}

// ─── Modal component ───────────────────────────────────────────────────────

interface Props {
  plan: WorkPlanWithItems
  session: AuthSession
  onClose: () => void
  onPermitPrinted?: (planId: string, permitNumber: string) => void
  // Defaults from the журнал шапка дня (Отв.→выдал, водитель смены→техника).
  permitDefaults?: { issuedBy?: string; vehicleNote?: string }
}

export default function WorkPermitModal({ plan, session, onClose, onPermitPrinted, permitDefaults }: Props) {
  const confirmDialog = useConfirm()
  // Theme toggle — default light (print document form)
  const [lightMode, setLightMode] = useState(true)

  // All active users with assignments (for on-duty filtering)
  const [allUsers, setAllUsers] = useState<UserWithAssignment[]>([])
  useEffect(() => {
    fetchUsersWithAssignments().then(setAllUsers)
  }, [])

  // Work type selection — loaded from the DB catalog per service (migration 043).
  const [workServiceId, setWorkServiceId] = useState<string>(() => plan.service_id)
  const [workTypeKey, setWorkTypeKey] = useState<string>('')
  const [customWorkLabel, setCustomWorkLabel] = useState('')
  const [typesList, setTypesList] = useState<ResolvedWorkPermitType[]>([])

  useEffect(() => {
    let alive = true
    fetchServiceWorkPermitTypes(workServiceId).then(list => {
      if (!alive) return
      setTypesList(list)
      setWorkTypeKey(list[0]?.id ?? '')
    })
    return () => { alive = false }
  }, [workServiceId])

  const typesById = new Map(typesList.map(t => [t.id, t]))
  const workTypeCfg = typesById.get(workTypeKey) ?? EMPTY_WORK_TYPE

  // п.3 факторы / инструктаж (п.4 мера 3) — по умолчанию подтягиваются из вида
  // работ; null = «следовать каталогу», строка = ручная правка на этот наряд
  // (каталожное значение при этом не трогаем — оно живёт в work_permit_types).
  const [factorsOverride,         setFactorsOverride]         = useState<string | null>(null)
  const [instructionNumsOverride, setInstructionNumsOverride] = useState<string | null>(null)
  const factors         = factorsOverride         ?? workTypeCfg.factors
  const instructionNums = instructionNumsOverride ?? workTypeCfg.instructionNums

  const nextDay = addDay(plan.plan_date)

  const [permitNumber,       setPermitNumber]       = useState('')
  const [issueDate,          setIssueDate]          = useState(plan.plan_date)
  const [validUntil,         setValidUntil]         = useState(nextDay)
  const [supervisorUserId,   setSupervisorUserId]   = useState('')
  const [supervisor,         setSupervisor]         = useState('')
  const [supervisorPosition, setSupervisorPosition] = useState(
    plan.shift_type === 'NIGHT' ? 'сменный инженер' : 'мастер участка'
  )
  const [executorUserId,     setExecutorUserId]     = useState('')
  const [executor,           setExecutor]           = useState('')
  const [executorPosition,   setExecutorPosition]   = useState('бригадир')
  const [startTime,          setStartTime]          = useState('09:00')
  const [startDate,          setStartDate]          = useState(plan.plan_date)
  const [endTime,            setEndTime]            = useState('06:30')
  const [endDate,            setEndDate]            = useState(nextDay)
  const [vehicleNotes,       setVehicleNotes]       = useState(permitDefaults?.vehicleNote ?? '')
  // Состав исполнителей (п.6) — editable, prefilled from the plan's named crew
  // (journal worker_names) and confined to the plan's own service (приказ п.18.1).
  const [crew,               setCrew]               = useState<WorkerName[]>(() =>
    [...new Set(plan.items.flatMap(i => i.workers))].map(name => ({ user_id: null, name, role: 'WORKER' as const }))
  )

  // Issuer (п.7, приказ №2 п.18.1) — журнал шапка дня (Отв.) wins; else
  // auto-fill from session, если должность текущего пользователя сама вправе
  // выдавать наряд.
  const [issuedByUserId,     setIssuedByUserId]     = useState('')
  const [issuedBy,           setIssuedBy]           = useState(
    permitDefaults?.issuedBy
      ?? (isPermitIssuerPosition(session.position) ? (session.full_name ?? '') : '')
  )
  const [issuedByPosition,   setIssuedByPosition]   = useState(
    isPermitIssuerPosition(session.position) ? (session.position ?? '') : ''
  )

  const handleIssuerSelect = (u: UserWithAssignment) => {
    setIssuedByUserId(u.user_id)
    setIssuedBy(u.full_name)
    setIssuedByPosition(u.position ?? '')
  }

  // Switching service reloads its types via the effect (which resets workTypeKey).
  const handleWorkServiceChange = (svcId: string) => setWorkServiceId(svcId)

  // Supervisor chip select
  const handleSupervisorSelect = (u: UserWithAssignment) => {
    setSupervisorUserId(u.user_id)
    setSupervisor(u.full_name)
    setSupervisorPosition(u.position ?? (plan.shift_type === 'NIGHT' ? 'сменный инженер' : 'мастер участка'))
  }

  // Executor chip select
  const handleExecutorSelect = (u: UserWithAssignment) => {
    setExecutorUserId(u.user_id)
    setExecutor(u.full_name)
    setExecutorPosition(u.position ?? 'бригадир')
  }

  // Responsible persons — STRICTLY the plan's service (приказ №2 п.18.1: наряд
  // выдаётся на работы, относящиеся к деятельности службы, и её составом).
  // On-duty first; if nobody from the service is on duty that day, fall back to
  // all of the SERVICE (never other services).
  // Руководитель работ — приказ п.18.2: производитель работ/инженер/отдел
  // техн.надзора/мастер, т.е. должностной ранг МАСТЕР и выше (ИТР перекрывает).
  const sup_ownOnDuty = allUsers.filter(u => u.service_id === plan.service_id && rankAtLeast(u.position, 'MASTER') && isUserOnDutyDate(u, plan.plan_date))
  const sup_ownAll    = allUsers.filter(u => u.service_id === plan.service_id && rankAtLeast(u.position, 'MASTER'))
  const supervisorOwn = sup_ownOnDuty.length > 0 ? sup_ownOnDuty : sup_ownAll

  // Ответственный исполнитель (бригадир) — приказ п.18.2/18.3: обычно
  // бригадир, но мастер/ИТР могут его подменить — ранг БРИГАДИР и выше.
  const brig_ownOnDuty = allUsers.filter(u => u.service_id === plan.service_id && rankAtLeast(u.position, 'BRIGADIER') && isUserOnDutyDate(u, plan.plan_date))
  const brig_ownAll    = allUsers.filter(u => u.service_id === plan.service_id && rankAtLeast(u.position, 'BRIGADIER'))
  const brigadierOwn  = brig_ownOnDuty.length > 0 ? brig_ownOnDuty : brig_ownAll

  // Выдающий наряд (приказ п.18.1) — конкретный список должностей своей
  // службы выбранного вида работ; руководство (гл.инженер/админ/руководитель)
  // вправе выдавать наряд для любой службы.
  const issuerCandidates = allUsers.filter(u =>
    isPermitIssuerPosition(u.position) &&
    (u.service_id === workServiceId || ['CHIEF_ENGINEER', 'ADMIN', 'BOSS'].includes(u.role_level))
  )
  const issuerOnDuty = issuerCandidates.filter(u => isUserOnDutyDate(u, plan.plan_date))
  const issuerOwn    = issuerOnDuty.length > 0 ? issuerOnDuty : issuerCandidates

  const allVehicles: string[] = plan.items.flatMap(i =>
    (i as WorkPlanWithItems['items'][number] & { vehicles?: Array<{ name: string; plate?: string }> }).vehicles?.map(v =>
      [v.name, v.plate].filter(Boolean).join(' ')
    ) ?? []
  )

  // Single source for both the live preview and the printout.
  const permitFields: PermitFields = {
    permitNumber,
    issueDate,
    validUntil,
    supervisor,
    supervisorPosition,
    executor,
    executorPosition,
    workItems: plan.items.map(i => ({
      location:    i.location,
      description: i.work_description,
      timeStart:   i.time_start ?? undefined,
      timeEnd:     i.time_end   ?? undefined,
    })),
    startTime,
    startDate,
    endTime,
    endDate,
    issuedBy,
    issuedByPosition,
    workers:      crew.map(c => ({ name: c.name, position: WORK_ASSIGNMENT_ROLE_LABELS[c.role] })),
    vehicles:     allVehicles,
    vehicleNotes,
    factors,
    instructionNums,
    isRoadWork:    workTypeCfg.isRoadWork,
    duringMeasure2: workTypeCfg.duringMeasure2,
    customWorkLabel,
  }
  // Identical string across renders when inputs are unchanged → iframe won't reload.
  const previewHtml = generateHTML(permitFields)

  const handlePrint = async () => {
    const blob = new Blob([previewHtml], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const win = window.open(url, '_blank')
    if (!win) { URL.revokeObjectURL(url); void confirmDialog('Разрешите всплывающие окна в браузере', { alert: true }); return }
    win.focus()
    setTimeout(() => { win.print(); setTimeout(() => URL.revokeObjectURL(url), 60000) }, 800)
    // Mark permit as created in DB
    await markWorkPlanPermit(plan.id, permitNumber)
    onPermitPrinted?.(plan.id, permitNumber)
  }

  // ── Dynamic styles based on light/dark mode ─────────────────────────────
  const panelBg   = lightMode ? 'bg-white text-gray-900'                         : 'bg-[rgba(15,20,40,0.97)] text-white'
  const headerBg  = lightMode ? 'border-b border-gray-200'                       : 'border-b border-white/10'
  const footerBg  = lightMode ? 'border-t border-gray-200 bg-gray-50'            : 'border-t border-white/10'
  const inp       = lightMode
    ? 'bg-gray-50 border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm text-gray-900 focus:outline-none focus:border-blue-500 w-full'
    : 'bg-white/8 border border-white/15 rounded-lg px-2.5 py-1.5 text-sm text-white focus:outline-none focus:border-blue-500/50 w-full [color-scheme:dark]'
  const lbl       = lightMode
    ? 'block text-[10px] text-gray-500 uppercase tracking-wider mb-1'
    : 'block text-[10px] text-white/40 uppercase tracking-wider mb-1'
  const sectionBg = lightMode ? 'rounded-xl p-3 border border-gray-200 bg-gray-50' : 'rounded-xl p-3 border border-white/8 bg-white/4'
  const subtitleText = lightMode ? 'text-gray-400' : 'text-white/40'

  const serviceName   = SERVICE_NAMES[plan.service_id] ?? plan.service_id
  const issueDateFmt  = fmtDate(issueDate)

  const modal = (
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Panel — large centered modal */}
      <div
        className={`relative z-10 w-full max-w-6xl rounded-2xl shadow-2xl border flex flex-col ${panelBg} ${lightMode ? 'border-gray-200' : 'border-white/15'}`}
        style={{ height: 'min(92vh, 960px)' }}
      >
        {/* Header */}
        <div className={`flex items-center justify-between px-5 py-4 ${headerBg}`}>
          <div>
            <div className={`text-sm font-bold ${lightMode ? 'text-gray-900' : 'text-white'}`}>
              🖨 Наряд-допуск на производство работ
            </div>
            <div className={`text-[11px] mt-0.5 ${subtitleText}`}>
              {serviceName} · {plan.plan_date} · {plan.shift_type === 'DAY' ? '☀️ День' : '🌙 Ночь'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* Light/Dark toggle */}
            <button
              onClick={() => setLightMode(v => !v)}
              title={lightMode ? 'Тёмный интерфейс' : 'Светлый интерфейс'}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                lightMode
                  ? 'bg-gray-900 border-gray-700 text-white hover:bg-gray-800'
                  : 'bg-white/10 border-white/15 text-white/60 hover:bg-white/15 hover:text-white'
              }`}
            >
              {lightMode ? '🌙 Тёмный' : '☀️ Светлый'}
            </button>
            <button
              onClick={onClose}
              className={`text-lg transition-colors ${lightMode ? 'text-gray-400 hover:text-gray-700' : 'text-white/40 hover:text-white'}`}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Body — two panes: конструктор (слева) + живой бланк A4 (справа) */}
        <div className="flex flex-1 min-h-0">
        <div className={`w-full lg:w-1/2 p-5 space-y-4 overflow-y-auto ${lightMode ? 'lg:border-r lg:border-gray-200' : 'lg:border-r lg:border-white/10'}`}>

          {/* Work type selector */}
          <div className={sectionBg}>
            <div className={`text-[10px] uppercase tracking-wider mb-2 ${subtitleText}`}>Вид работ — определяет факторы, инструкции, меры по безопасности</div>

            {/* Service switcher */}
            <div className="flex flex-wrap gap-1 mb-3">
              {Object.keys(SERVICE_NAMES).map(svcId => {
                const isPlanService = svcId === plan.service_id
                const isActive = svcId === workServiceId
                return (
                  <button
                    key={svcId}
                    type="button"
                    onClick={() => handleWorkServiceChange(svcId)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-all ${
                      isActive
                        ? lightMode
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-indigo-500/30 border-indigo-500/60 text-indigo-200'
                        : lightMode
                          ? 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
                          : 'bg-white/4 border-white/8 text-white/40 hover:bg-white/8 hover:text-white/60'
                    }`}
                  >
                    {SERVICE_NAMES[svcId] ?? svcId}
                    {isPlanService && <span className="ml-1 opacity-60">↩</span>}
                  </button>
                )
              })}
            </div>

            {/* Type chips for selected service */}
            {typesList.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {typesList.map(cfg => (
                  <button
                    key={cfg.id}
                    type="button"
                    onClick={() => setWorkTypeKey(cfg.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                      workTypeKey === cfg.id
                        ? lightMode
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-blue-500/30 border-blue-500/60 text-blue-200'
                        : lightMode
                          ? 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'
                          : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/10 hover:text-white/70'
                    }`}
                  >
                    {cfg.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className={`text-[11px] py-2 italic ${lightMode ? 'text-amber-600' : 'text-amber-400/80'}`}>
                Виды работ для этой службы будут добавлены. Используйте поле ниже для произвольного вида.
              </div>
            )}

            {workTypeKey && typesById.has(workTypeKey) && (
              <div className="mt-2 space-y-2">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className={lbl}>3. Опасные факторы</label>
                    {factorsOverride === null ? (
                      <span className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-indigo-50 text-indigo-600' : 'bg-indigo-500/10 text-indigo-300'}`}>
                        🔗 из вида работ «{workTypeCfg.label}»
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFactorsOverride(null)}
                        className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-amber-50 text-amber-600' : 'bg-amber-500/10 text-amber-300'}`}
                        title="Вернуть текст из вида работ"
                      >
                        ✏️ изменено вручную — сбросить
                      </button>
                    )}
                  </div>
                  <textarea
                    value={factors}
                    onChange={e => setFactorsOverride(e.target.value)}
                    rows={2}
                    className={`${inp} resize-none`}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className={lbl}>4. Инструкции целевого инструктажа</label>
                    {instructionNumsOverride === null ? (
                      <span className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-indigo-50 text-indigo-600' : 'bg-indigo-500/10 text-indigo-300'}`}>
                        🔗 из вида работ «{workTypeCfg.label}»
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setInstructionNumsOverride(null)}
                        className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-amber-50 text-amber-600' : 'bg-amber-500/10 text-amber-300'}`}
                        title="Вернуть текст из вида работ"
                      >
                        ✏️ изменено вручную — сбросить
                      </button>
                    )}
                  </div>
                  <input
                    value={instructionNums}
                    onChange={e => setInstructionNumsOverride(e.target.value)}
                    placeholder="10, 14, 15, 41, 65, 190"
                    className={inp}
                  />
                  {/* Что означает каждый номер — реестр ИОТ ГБУ «Гормост» (src/lib/otInstructions.ts) */}
                  {parseInstructionNums(instructionNums).length > 0 && (
                    <div className={`mt-1.5 text-[10px] leading-relaxed space-y-0.5 max-h-24 overflow-y-auto ${subtitleText}`}>
                      {parseInstructionNums(instructionNums).map(n => {
                        const title = otInstructionShortLabel(n)
                        return (
                          <div key={n} className={title ? '' : 'text-red-400/80'}>
                            №{n} — {title ?? 'нет в реестре ИОТ, проверьте номер'}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="mt-2">
              <label className={lbl}>Произвольный вид работ (вписать вручную)</label>
              <input
                value={customWorkLabel}
                onChange={e => setCustomWorkLabel(e.target.value)}
                placeholder="Например: аварийный ремонт перил моста..."
                className={inp}
              />
            </div>
          </div>

          {/* Row: number + dates */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={lbl}>№ наряда-допуска</label>
              <input value={permitNumber} onChange={e => setPermitNumber(e.target.value)} placeholder="Например: 42" className={inp} />
            </div>
            <div>
              <label className={lbl}>Дата выдачи</label>
              <input type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} className={inp} />
            </div>
            <div>
              <label className={lbl}>Действителен до</label>
              <input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} className={inp} />
            </div>
          </div>

          {/* Supervisor (Руководитель работ) */}
          <div className={sectionBg}>
            <div className={`text-[10px] uppercase tracking-wider mb-3 flex items-center gap-1.5 ${subtitleText}`}>
              <span>Руководитель работ</span>
              <span className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-blue-50 text-blue-600' : 'bg-blue-500/10 text-blue-400'}`}>
                {plan.shift_type === 'NIGHT' ? 'ночная смена → сменный инженер / мастер (1/3)' : 'дневной наряд → мастер / инженер службы'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>ФИО руководителя работ</label>
                <select
                  value={supervisorUserId}
                  onChange={e => {
                    const u = allUsers.find(u => u.user_id === e.target.value)
                    if (u) handleSupervisorSelect(u)
                    else { setSupervisorUserId(''); setSupervisor('') }
                  }}
                  className={inp}
                >
                  <option value="">— выбрать из списка —</option>
                  {supervisorOwn.length > 0 ? (
                    <optgroup label={sup_ownOnDuty.length > 0 ? `${serviceName} — на смене (${supervisorOwn.length})` : `${serviceName} — все (${supervisorOwn.length})`}>
                      {supervisorOwn.map(u => (
                        <option key={u.user_id} value={u.user_id}>
                          {u.full_name}{u.position ? ` (${u.position})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : (
                    <option value="" disabled>В службе «{serviceName}» нет ИТР/мастеров — впишите ФИО вручную</option>
                  )}
                </select>
              </div>
              <div>
                <label className={lbl}>Должность</label>
                <input value={supervisorPosition} onChange={e => setSupervisorPosition(e.target.value)} placeholder="мастер участка" className={inp} />
              </div>
            </div>
            <div className="mt-2">
              <label className={lbl}>ФИО вручную (если нет в списке)</label>
              <input value={supervisorUserId ? '' : supervisor} onChange={e => { setSupervisor(e.target.value); setSupervisorUserId('') }} placeholder="Иванов Александр Сергеевич" className={inp} />
            </div>
          </div>

          {/* Executor (п.1 — Ответственный исполнитель = бригадир) */}
          <div className={sectionBg}>
            <div className={`text-[10px] uppercase tracking-wider mb-3 flex items-center gap-1.5 ${subtitleText}`}>
              <span>1. Ответственный исполнитель работ</span>
              <span className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/10 text-emerald-400'}`}>
                бригадир службы
              </span>
              {workTypeCfg.isRoadWork ? (
                <span className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-red-50 text-red-600' : 'bg-red-500/10 text-red-400'}`}>
                  обязателен на проезжей части (п.18.3)
                </span>
              ) : (
                <span className={`text-[9px] px-1.5 py-0.5 rounded ${lightMode ? 'bg-gray-100 text-gray-500' : 'bg-white/8 text-white/35'}`}>
                  необязателен вне проезжей части (п.18.3)
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>ФИО бригадира</label>
                <select
                  value={executorUserId}
                  onChange={e => {
                    const u = allUsers.find(u => u.user_id === e.target.value)
                    if (u) handleExecutorSelect(u)
                    else { setExecutorUserId(''); setExecutor('') }
                  }}
                  className={inp}
                >
                  <option value="">— выбрать из списка —</option>
                  {brigadierOwn.length > 0 ? (
                    <optgroup label={brig_ownOnDuty.length > 0 ? `${serviceName} — на смене (${brigadierOwn.length})` : `${serviceName} — все (${brigadierOwn.length})`}>
                      {brigadierOwn.map(u => (
                        <option key={u.user_id} value={u.user_id}>
                          {u.full_name}{u.position ? ` (${u.position})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : (
                    <option value="" disabled>В службе «{serviceName}» нет бригадиров — впишите ФИО вручную</option>
                  )}
                </select>
              </div>
              <div>
                <label className={lbl}>Должность</label>
                <input value={executorPosition} onChange={e => setExecutorPosition(e.target.value)} placeholder="бригадир" className={inp} />
              </div>
            </div>
            <div className="mt-2">
              <label className={lbl}>ФИО вручную (если нет в списке)</label>
              <input value={executorUserId ? '' : executor} onChange={e => { setExecutor(e.target.value); setExecutorUserId('') }} placeholder="Гончаров Валерий Викторович" className={inp} />
            </div>
          </div>

          {/* Time (п.4) */}
          <div>
            <label className={`${lbl} mb-2`}>4. Время производства работ</label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>Начало работ</label>
                <div className="flex gap-2">
                  <input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className={`${inp} w-28`} />
                  <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className={inp} />
                </div>
              </div>
              <div>
                <label className={lbl}>Окончание работ</label>
                <div className="flex gap-2">
                  <input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className={`${inp} w-28`} />
                  <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className={inp} />
                </div>
              </div>
            </div>
          </div>

          {/* Work items (п.5 — из плана) */}
          {plan.items.length > 0 && (
            <div>
              <div className={`text-[10px] uppercase tracking-wider mb-2 ${subtitleText}`}>5. Наименование мероприятий (из плана работ)</div>
              <div className={`rounded-xl border divide-y ${lightMode ? 'border-gray-200 divide-gray-100' : 'border-white/8 divide-white/5'}`}>
                {plan.items.map((item, i) => (
                  <div key={item.id} className={`flex items-start gap-2 px-3 py-2 text-xs ${lightMode ? 'text-gray-700' : 'text-white/70'}`}>
                    <span className={`shrink-0 font-mono mt-px ${lightMode ? 'text-gray-400' : 'text-white/30'}`}>{i + 1}.</span>
                    <div className="flex-1 min-w-0">
                      <span className="font-medium">{item.location}</span>
                      {item.work_description && <span className={lightMode ? 'text-gray-500' : 'text-white/50'}> — {item.work_description}</span>}
                    </div>
                    {item.time_start && (
                      <span className={`shrink-0 font-mono text-[10px] ${lightMode ? 'text-blue-600' : 'text-cyan-400'}`}>
                        {item.time_start}{item.time_end ? `–${item.time_end}` : ''}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Workers (п.6 — состав исполнителей, по фамилиям из своей службы) */}
          <div>
            <div className={`text-[10px] uppercase tracking-wider mb-2 ${subtitleText}`}>
              6. Состав исполнителей — только сотрудники своей службы (инструктаж проводит руководитель работ)
            </div>
            <WorkerPicker serviceId={plan.service_id} date={plan.plan_date} value={crew} onChange={setCrew} />
          </div>

          {/* Vehicle notes (п.6.1 — editable) */}
          <div>
            <label className={lbl}>6.1 Используемый транспорт / техника (вписать вручную при необходимости)</label>
            <textarea
              value={vehicleNotes}
              onChange={e => setVehicleNotes(e.target.value)}
              rows={2}
              placeholder="КамАЗ-5511 а/м АВ123, экскаватор Hitachi..."
              className={`${inp} resize-none`}
            />
            {allVehicles.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {allVehicles.map((v, i) => (
                  <span key={i} className={`text-[11px] px-2 py-0.5 rounded-full ${
                    lightMode ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-amber-500/15 text-amber-300'
                  }`}>
                    {v}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Issuer (п.7, приказ п.18.1) — список конкретных должностей своей службы */}
          <div className={sectionBg}>
            <div className={`text-[10px] uppercase tracking-wider mb-3 ${subtitleText}`}>
              7. Наряд-допуск выдал — по перечню должностей приказа №2 п.18.1
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={lbl}>ФИО подписывающего</label>
                <select
                  value={issuedByUserId}
                  onChange={e => {
                    const u = allUsers.find(u => u.user_id === e.target.value)
                    if (u) handleIssuerSelect(u)
                    else { setIssuedByUserId(''); setIssuedBy('') }
                  }}
                  className={inp}
                >
                  <option value="">— выбрать из списка —</option>
                  {issuerOwn.length > 0 ? (
                    <optgroup label={issuerOnDuty.length > 0 ? `на смене (${issuerOwn.length})` : `все (${issuerOwn.length})`}>
                      {issuerOwn.map(u => (
                        <option key={u.user_id} value={u.user_id}>
                          {u.full_name}{u.position ? ` (${u.position})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : (
                    <option value="" disabled>Нет подходящих должностей — впишите ФИО вручную</option>
                  )}
                </select>
              </div>
              <div>
                <label className={lbl}>Должность</label>
                <input value={issuedByPosition} onChange={e => setIssuedByPosition(e.target.value)} className={inp} />
              </div>
            </div>
            <div className="mt-2">
              <label className={lbl}>ФИО вручную (если нет в списке)</label>
              <input
                value={issuedByUserId ? '' : issuedBy}
                onChange={e => { setIssuedBy(e.target.value); setIssuedByUserId('') }}
                placeholder="Фамилия И.О."
                className={inp}
              />
            </div>
          </div>

          {/* Info */}
          <div className={`rounded-xl p-3 border ${lightMode ? 'border-blue-200 bg-blue-50' : 'border-blue-500/15 bg-blue-500/5'}`}>
            <div className={`text-[10px] uppercase tracking-wider mb-1.5 ${lightMode ? 'text-blue-600' : 'text-blue-400/70'}`}>
              Мероприятия — 6 до начала + 6 в процессе
            </div>
            <div className={`text-[11px] leading-relaxed ${lightMode ? 'text-blue-700/70' : 'text-white/50'}`}>
              {workTypeCfg.isRoadWork
                ? 'До начала: проверка техники и маячков, инструктаж, уведомление ГИБДД, ограждение, маршруты.'
                : 'До начала: проверка техники, инструктаж, уведомление диспетчера, ограждение, маршруты.'}
              {' '}В процессе: контроль дороги, СИЗ ({workTypeCfg.label.toLowerCase()}), маячки, зона, жилет+каска, ТГС-3.
            </div>
          </div>
        </div>
        {/* Right pane — живой бланк A4 (тот же HTML, что и печать) */}
        <div className="hidden lg:block lg:w-1/2 bg-gray-200 p-3 overflow-hidden">
          <iframe srcDoc={previewHtml} title="Живой бланк наряда-допуска" className="w-full h-full border-0 rounded bg-white" />
        </div>
        </div>

        {/* Footer */}
        <div className={`px-5 py-4 flex items-center justify-between gap-3 ${footerBg}`}>
          <div className={`text-[11px] ${subtitleText}`}>
            Выдан: «{issueDateFmt.day}» {issueDateFmt.month} {issueDateFmt.year}
          </div>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className={`px-4 py-2 rounded-lg text-sm transition-colors ${
                lightMode ? 'bg-gray-100 hover:bg-gray-200 text-gray-600' : 'bg-white/5 hover:bg-white/10 text-white/50'
              }`}
            >
              Отмена
            </button>
            <button
              onClick={handlePrint}
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
            >
              🖨 Открыть для печати
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  if (typeof document === 'undefined') return null
  return createPortal(modal, document.body)
}
