import { fingerprint } from './fingerprint.js';

export class LedgerError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

export const categories = {
  direct: '特定区画に直接', benefit: '残りの受益区画に配賦',
  common: '引渡し済みを含む共通費', repair: '引渡し後の補修・保証',
  pending: '判断保留', change: '注文住宅の追加・変更',
};
export const bases = { area: '面積', price: '分譲価額', ratio: '根拠付き比率', direct: '直接帰属' };
export const origins = { original: '当初計画に含まれる工事の見積変更', new: '後から発生した追加工事', repair: '引渡し後の補修・保証' };
export const stages = { quote: '見積', order: '発注', invoice: '請求' };
export const projectTypes = { land: '分譲地', custom: '注文住宅' };
export const landTotalLabel = '宅地造成全体';
const own = (object, key) => Object.hasOwn(object, key);
const clean = value => typeof value === 'string' ? value.trim().slice(0, 1000) : '';
const yen = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000_000;
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const periodFor = (state, date) => state.periods.find(period => date && date.slice(0, 4) === period.id);
export const handedOn = (lot, date) => Boolean(lot.handover && lot.handover.date <= date);
export const progress = lot => lot.handover ? '引渡し済み' : lot.contract ? '契約済み' : '未契約';
const moneyFields = ['revenue', 'baseCost', 'extraCost', 'repair'];
const japanDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });
const roundCompare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function projectIn(state, id) {
  const project = state.projects.find(item => item.id === id);
  if (!project) throw new LedgerError('案件が見つかりません。', 404);
  return project;
}

function registrationName(value, label) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || /[\r\n\t]/.test(name)) {
    throw new LedgerError(`${label}を80文字以内で入力してください。`);
  }
  return name;
}

const nameKey = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

export function registerProject(state, input) {
  if (typeof input.type !== 'string' || !own(projectTypes, input.type)) {
    throw new LedgerError('案件種別を選んでください。');
  }
  const name = registrationName(input.name, '架空の案件名');
  if (state.projects.some(project => nameKey(project.name) === nameKey(name))) {
    throw new LedgerError('同じ名前の案件が登録済みです。', 409);
  }
  const prefix = input.type === 'land' ? 'LD' : 'CH';
  const lastCode = state.projects.filter(project => project.type === input.type)
    .reduce((max, project) => Math.max(max, Number(project.code.slice(3))), 0);
  const code = `${prefix}-${String(lastCode + 1).padStart(3, '0')}`;
  const project = { id: `p-${globalThis.crypto.randomUUID()}`, code, type: input.type, name, lots: [] };
  state.projects.push(project);
  return project;
}

export function createLot(id, name, areaHundredths, plannedRevenue, budget) {
  return { id, name, areaHundredths, plannedRevenue, budget, version: 0, contract: null, handover: null, posting: null };
}

export function registerLot(state, input) {
  const project = projectIn(state, input.projectId);
  const label = project.type === 'land' ? '区画' : '棟';
  const name = registrationName(input.name, `${label}名`);
  const { areaHundredths, plannedRevenue, budget } = input;
  if (!Number.isInteger(areaHundredths) || areaHundredths < 1 || areaHundredths > 100_000_000) {
    throw new LedgerError('面積は0.01〜1,000,000㎡の範囲で小数第2位まで入力してください。');
  }
  if (!yen(plannedRevenue) || !yen(budget)) {
    throw new LedgerError('予定売価と当初予算を税抜の整数円で入力してください。');
  }
  if (project.lots.some(lot => nameKey(lot.name) === nameKey(name))) {
    throw new LedgerError(`同じ名前の${label}がこの案件に登録済みです。`, 409);
  }
  const lot = createLot(String(project.lots.length + 1).padStart(2, '0'), name, areaHundredths, plannedRevenue, budget);
  project.lots.push(lot);
  return lot;
}

function requireOpen(state, date) {
  if (!validDate(date) || !periodFor(state, date)) throw new LedgerError('設定済みの年度内で日付を入力してください。');
  if (periodFor(state, date).closedAt) throw new LedgerError('締め済みの年度です。記録は変更できません。', 409);
}

function checkVersion(current, version) {
  if (current !== version) throw new LedgerError('他の操作で更新されました。画面を開き直してください。', 409);
}

const invoiceDocuments = data => data.invoices ?? (data.documents.invoice ? [data.documents.invoice] : []);
const costDocuments = data => [data.documents.quote, data.documents.order, ...invoiceDocuments(data)].filter(Boolean);
const invoiceKey = reference => reference.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

function costAmounts(data) {
  if (!data) return null;
  const documents = costDocuments(data);
  if (!documents.length || documents.some(doc => !yen(doc.amount))) return null;
  const { order, quote } = data.documents;
  const invoices = invoiceDocuments(data);
  const billed = invoices.reduce((sum, doc) => sum + doc.amount, 0);
  const ordered = order?.amount ?? null;
  // 旧版の承認額は改訂するまで、その版の配賦・採算と一致させる。
  const legacyPartial = !data.invoices && invoices.length > 0 && ordered !== null && ordered > billed;
  const outstanding = ordered === null || legacyPartial ? null : Math.max(0, ordered - billed);
  const forecast = legacyPartial ? billed : ordered !== null ? Math.max(ordered, billed) : invoices.length ? billed : quote.amount;
  return { ordered, billed, outstanding, forecast, legacyPartial };
}

function normalizeDraft(project, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LedgerError('費用を入力してください。');
  const cat = clean(input.category);
  const category = project.type === 'custom' ? 'change' : own(categories, cat) && cat !== 'change' ? cat : 'pending';
  const normalizeDocument = doc => ({ reference: clean(doc?.reference), date: clean(doc?.date), amount: doc?.amount ?? null });
  const documents = {};
  for (const stage of ['quote', 'order']) {
    const doc = input.documents?.[stage];
    if (doc) documents[stage] = normalizeDocument(doc);
  }
  const invoices = input.invoices ?? (input.documents?.invoice ? [input.documents.invoice] : []);
  if (!Array.isArray(invoices) || (input.invoices != null && input.documents?.invoice)) {
    throw new LedgerError('請求明細をまとめて指定してください。');
  }
  if (!Array.isArray(input.direct) || !Array.isArray(input.targets) ||
      input.direct.length > project.lots.length || input.targets.length > project.lots.length) {
    throw new LedgerError('対象の棟・区画を選択してください。');
  }
  const unitId = clean(input.unitId);
  return {
    title: clean(input.title), purpose: clean(input.purpose), category,
    origin: clean(input.origin), date: clean(input.date), evidence: clean(input.evidence),
    reason: clean(input.reason), judge: clean(input.judge), documents, invoices: invoices.map(normalizeDocument),
    includedBudget: input.includedBudget ?? null,
    changeRevenue: input.changeRevenue ?? null, changeReference: clean(input.changeReference),
    direct: input.direct.map(row => ({ lotId: clean(row?.lotId), amount: row?.amount ?? null })),
    targets: input.targets.map(row => ({ lotId: clean(row?.lotId), weight: row?.weight ?? null })),
    basis: clean(input.basis), unitId: project.type === 'custom' ? unitId || (project.lots.length === 1 ? project.lots[0].id : '') : '',
  };
}

export function splitAmount(amount, weights) {
  if (!Number.isSafeInteger(amount) || weights.length === 0 ||
      weights.some(row => !Number.isSafeInteger(row.weight) || row.weight <= 0) ||
      new Set(weights.map(row => row.lotId)).size !== weights.length) {
    throw new LedgerError('配賦額と各区画の比率を確認してください。');
  }
  const total = weights.reduce((sum, row) => sum + row.weight, 0);
  if (!Number.isSafeInteger(total)) throw new LedgerError('配賦比率が上限を超えています。');
  const magnitude = Math.abs(amount);
  const divisor = BigInt(total);
  const shares = weights.map(row => {
    const product = BigInt(magnitude) * BigInt(row.weight);
    return { ...row, amount: Number(product / divisor), remainder: product % divisor };
  });
  let left = magnitude - shares.reduce((sum, row) => sum + row.amount, 0);
  shares.sort((a, b) => roundCompare(b.remainder, a.remainder) || roundCompare(a.lotId, b.lotId));
  for (const share of shares) {
    if (left-- <= 0) break;
    share.amount += 1;
  }
  return shares.sort((a, b) => roundCompare(a.lotId, b.lotId)).map(row => ({
    lotId: row.lotId, amount: amount < 0 && row.amount ? -row.amount : row.amount,
    numerator: row.weight, denominator: total,
  }));
}

function weightFor(lot, basis, weight) {
  if (basis === 'area') return lot.areaHundredths;
  if (basis === 'price') return lot.contract?.revenue ?? lot.plannedRevenue;
  return weight;
}

export function evaluateCost(project, cost) {
  const issues = [];
  const issue = (condition, message) => { if (condition) issues.push(message); };
  const documents = costDocuments(cost);
  const lotFor = id => project.lots.find(lot => lot.id === id);
  issue(!cost.title || !cost.purpose || !cost.evidence || !cost.reason || !cost.judge,
    '工事名、目的、証憑、配賦理由、判断者を入力してください。');
  issue(!validDate(cost.date), '費用日を入力してください。');
  issue(cost.category === 'pending', '費用の区分を決めてください。');
  issue(!own(origins, cost.origin), '工事の発生経緯を選んでください。');
  issue((cost.category === 'repair') !== (cost.origin === 'repair') && project.type === 'land',
    '補修・保証の区分と工事の発生経緯を一致させてください。');
  issue(!documents.length || documents.some(value => !value.reference || !validDate(value.date) || !yen(value.amount)),
    '見積・発注・請求のうち、入力した各証憑に参照番号・日付・金額を入力してください。');
  issue(cost.origin === 'original' && !yen(cost.includedBudget), '当初予算に含めた金額を入力してください。');
  issue(project.type === 'custom' && (!yen(cost.changeRevenue) || (cost.changeRevenue > 0 && !cost.changeReference)),
    '変更契約売上を入力し、請求する場合は施主との変更契約の参照を入力してください。');
  if (issues.length) return { issues, rows: [] };

  const amounts = costAmounts(cost);
  issue(!yen(amounts.billed), '請求済み合計が上限を超えています。');
  issue(Boolean(cost.invoices) && amounts.ordered !== null && amounts.billed > amounts.ordered,
    '請求済み合計が発注額を超えています。変更発注額または請求明細を確認してください。');
  if (issues.length) return { issues, rows: [] };

  const net = amounts.forecast - (cost.origin === 'original' ? cost.includedBudget : 0);
  const magnitude = Math.abs(net);
  const rows = [];
  const directRow = (lotId, amount, revenue = 0) => ({
    lotId, amount, revenue, numerator: 1, denominator: 1, basis: 'direct',
    kind: cost.origin === 'repair' ? 'repair' : 'extraCost',
  });
  if (project.type === 'custom') {
    const lot = cost.unitId === undefined ? project.lots[0] : lotFor(cost.unitId);
    if (!lot) return { issues: ['追加・変更工事の対象棟を選んでください。'], rows: [] };
    issue(cost.origin === 'repair' && !handedOn(lot, cost.date), '補修・保証は引渡し後の費用日にしてください。');
    return { issues, rows: issues.length ? [] : [directRow(lot.id, net, cost.changeRevenue)] };
  }

  const directTotal = cost.direct.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  issue(new Set(cost.direct.map(row => row.lotId)).size !== cost.direct.length ||
    cost.direct.some(row => !lotFor(row.lotId) || !yen(row.amount)), '直接分の対象と金額を確認してください。');
  issue(directTotal > magnitude, '直接分が追加原価の絶対額を超えています。');
  const remainder = magnitude - directTotal;
  const shared = cost.category === 'benefit' || cost.category === 'common';

  if (shared) {
    issue(!['area', 'price', 'ratio'].includes(cost.basis), '共通分の配賦基準を選んでください。');
    issue(!cost.targets.length || new Set(cost.targets.map(row => row.lotId)).size !== cost.targets.length ||
      cost.targets.some(row => !lotFor(row.lotId)), '共通分が受益する区画を選んでください。');
    if (cost.category === 'benefit') {
      issue([...cost.direct, ...cost.targets].some(row => {
        const lot = lotFor(row.lotId);
        return lot && handedOn(lot, cost.date);
      }), '残り区画向けの費用には、費用日時点で引渡し済みの区画を含められません。');
    } else {
      const delivered = project.lots.filter(lot => handedOn(lot, cost.date));
      issue(delivered.length > 0 && !cost.targets.some(row => delivered.some(lot => lot.id === row.lotId)),
        '引渡し済みを含む共通費では、受益する引渡し済み区画を選んでください。');
    }
  } else {
    issue(cost.targets.length !== 0 || cost.direct.length !== 1 || directTotal !== magnitude,
      '直接帰属する1区画を選び、追加原価の全額を入力してください。');
    const lot = lotFor(cost.direct[0]?.lotId);
    issue(cost.category === 'repair' && lot && !handedOn(lot, cost.date), '補修・保証は引渡し済みの対象区画に登録してください。');
  }

  if (issues.length) return { issues, rows: [] };
  for (const entry of cost.direct) rows.push(directRow(entry.lotId, net < 0 && entry.amount ? -entry.amount : entry.amount));
  if (shared && (remainder > 0 || !rows.length)) {
    const weights = cost.targets.map(row => ({ lotId: row.lotId, weight: weightFor(lotFor(row.lotId), cost.basis, row.weight) }));
    if (weights.some(row => !Number.isSafeInteger(row.weight) || row.weight <= 0)) {
      return { issues: ['共通分の区画ごとの比率・分譲価額は正の整数にしてください。'], rows: [] };
    }
    if (!Number.isSafeInteger(weights.reduce((sum, row) => sum + row.weight, 0))) {
      return { issues: ['共通分の配賦比率の合計が上限を超えています。'], rows: [] };
    }
    const amount = net < 0 && remainder ? -remainder : remainder;
    rows.push(...splitAmount(amount, weights).map(row => ({ ...row, basis: cost.basis, kind: 'extraCost', revenue: 0 })));
  }
  return { issues, rows };
}

function checkInvoiceNumbers(state, id, data) {
  const keys = data.invoices.filter(doc => doc.reference).map(doc => invoiceKey(doc.reference));
  const unique = new Set(keys);
  if (unique.size < keys.length) throw new LedgerError('同じ費用の請求明細に重複した請求書番号があります。', 409);
  const duplicate = state.costs.some(cost => cost.id !== id && cost.history.some(entry =>
    invoiceDocuments(entry.data).some(doc => doc.reference && unique.has(invoiceKey(doc.reference)))));
  if (duplicate) throw new LedgerError('この請求書番号は別の費用IDに登録済みです。元の費用IDを開いてください。', 409);
}

export function saveCost(state, input, now = new Date().toISOString()) {
  const project = projectIn(state, input.projectId);
  if (!project.lots.length) throw new LedgerError('先に対象の棟・区画を登録してください。');
  const previous = input.id ? state.costs.find(cost => cost.id === input.id && cost.projectId === project.id) : null;
  if (input.id && !previous) throw new LedgerError('費用が見つかりません。', 404);
  if (previous) {
    checkVersion(previous.version, input.version);
    if (previous.history.some(entry => entry.data && [entry.data.date,
      ...costDocuments(entry.data).map(doc => doc.date)].some(date => periodFor(state, date)?.closedAt))) {
      throw new LedgerError('締め済みの費用・証憑を含むため変更できません。', 409);
    }
  }

  const data = normalizeDraft(project, input.data);
  requireOpen(state, data.date);
  for (const doc of costDocuments(data)) {
    if (doc.date) requireOpen(state, doc.date);
  }
  checkInvoiceNumbers(state, previous?.id, data);
  if (!['draft', 'approve'].includes(input.action)) throw new LedgerError('保存方法を選択してください。');
  const actor = clean(input.actor) || (input.action === 'draft' ? data.judge : '');
  const note = clean(input.note);
  if (previous && !note) throw new LedgerError('変更・承認の理由を入力してください。');
  if (!actor) throw new LedgerError(input.action === 'approve' ? '承認者を入力してください。' : '記録者を入力してください。');
  const evaluation = evaluateCost(project, data);
  if (input.action === 'approve') {
    if (evaluation.issues.length) throw new LedgerError(evaluation.issues.join(' '));
  }
  const cost = previous ?? { id: `F-${globalThis.crypto.randomUUID().toUpperCase()}`, projectId: project.id, version: 0, history: [], approved: null };
  cost.version += 1;
  cost.history.push({ action: input.action, at: now, actor, note, version: cost.version, data,
    rows: input.action === 'approve' ? evaluation.rows : [] });
  cost.draft = input.action === 'draft' ? data : null;
  if (input.action === 'approve') cost.approved = { data, rows: evaluation.rows, at: now, actor, version: cost.version };
  if (!previous) state.costs.push(cost);
  return cost;
}

function extraFor(costs, lotId, asOf) {
  const sum = { revenue: 0, extraCost: 0, repair: 0, sources: [] };
  for (const cost of costs) {
    const approved = asOf ? cost.history.findLast(entry => entry.action === 'approve' &&
      entry.data.date <= asOf && japanDate.format(new Date(entry.at)) <= asOf) : cost.approved;
    if (!approved) continue;
    const rows = approved.rows.filter(row => row.lotId === lotId);
    if (rows.length) sum.sources.push({ id: cost.id, version: approved.version });
    for (const row of rows) {
      sum.revenue += row.revenue;
      sum[row.kind] += row.amount;
    }
  }
  return sum;
}

export function metrics(values) {
  const gross = values.revenue - values.baseCost - values.extraCost;
  const net = gross - values.repair;
  const rate = amount => values.revenue ? amount / values.revenue * 100 : null;
  return { ...values, gross, net, grossRate: rate(gross), netRate: rate(net) };
}

export function updateLot(state, input, now = new Date().toISOString()) {
  const project = projectIn(state, input.projectId);
  const lot = project.lots.find(item => item.id === input.lotId);
  if (!lot) throw new LedgerError('棟・区画が見つかりません。', 404);
  checkVersion(lot.version, input.version);
  const actor = clean(input.actor);
  const date = clean(input.date);
  if (!actor) throw new LedgerError('記録者を入力してください。');
  requireOpen(state, date);
  if (periodFor(state, lot.posting?.date)?.closedAt) throw new LedgerError('締め済みの区画記録です。', 409);
  if (!['contract', 'handover', 'posting'].includes(input.event)) throw new LedgerError('記録の種類を選択してください。');
  if (lot[input.event]) throw new LedgerError('保存済みの記録は更新できません。', 409);
  if (input.event !== 'contract' && (!lot.contract || date < lot.contract.date)) {
    throw new LedgerError('契約記録を登録し、契約日以降の日付を入力してください。');
  }
  if (input.event === 'contract' && !yen(input.revenue)) throw new LedgerError('契約売価を円で入力してください。');

  if (input.event === 'posting') {
    lot.posting = { date, actor, recordedAt: now };
  } else {
    const sale = input.event === 'contract' ? input.revenue : lot.contract.revenue;
    const extra = extraFor(state.costs.filter(cost => cost.projectId === project.id), lot.id, date);
    lot[input.event] = { date, actor, recordedAt: now, revenue: sale, sources: extra.sources, snapshot: metrics({
      revenue: sale + extra.revenue, baseCost: lot.budget, extraCost: extra.extraCost, repair: extra.repair,
    }) };
  }
  lot.version += 1;
  return lot;
}

export function closePeriod(state, input, now = new Date().toISOString()) {
  const period = state.periods.find(item => item.id === input.periodId);
  if (!period) throw new LedgerError('年度が見つかりません。', 404);
  if (period.closedAt) throw new LedgerError('すでに締め済みです。', 409);
  const actor = clean(input.actor);
  if (!actor) throw new LedgerError('締めの記録者を入力してください。');
  period.closedAt = now;
  period.actor = actor;
  return period;
}

function summarize(lots, key) {
  const recorded = lots.map(lot => lot[key]).filter(Boolean);
  if (!recorded.length) return { count: 0, values: null };
  const values = Object.fromEntries(moneyFields.map(field => [field, recorded.reduce((sum, row) => sum + row[field], 0)]));
  return { count: recorded.length, values: metrics(values) };
}

const sharedRows = revision => revision?.rows.filter(row => row.kind === 'extraCost' && row.basis !== 'direct') ?? [];

function comparison(state, project, costs, latest) {
  const rule = project.comparison;
  const cost = costs.find(item => item.id === rule?.costId);
  const approved = cost?.approved;
  const shared = sharedRows(approved);
  if (!shared.length) return null;
  // 従来ルールは初回承認時の対象範囲で比較する。後から追加した区画は含めない。
  const original = cost.history.find(entry => entry.action === 'approve');
  const originalTargets = new Set(original.rows.filter(row => row.basis !== 'direct').map(row => row.lotId));
  const remaining = project.lots.filter(lot => originalTargets.has(lot.id) && !handedOn(lot, rule.effectiveFrom));
  if (!remaining.length) return null;
  const amount = shared.reduce((sum, row) => sum + row.amount, 0);
  const alternative = splitAmount(amount, remaining.map(lot => ({ lotId: lot.id, weight: lot.areaHundredths })));
  const lots = latest.map(({ id, name, status, latest: candidate }) => {
    const lot = project.lots.find(item => item.id === id);
    const accepted = shared.find(row => row.lotId === id)?.amount ?? 0;
    const old = alternative.find(row => row.lotId === id)?.amount ?? 0;
    const delta = accepted - old;
    return {
      id, name, status, accepted, old, delta,
      period: periodFor(state, lot.posting?.date)?.id ?? null,
      closed: Boolean(periodFor(state, lot.posting?.date)?.closedAt),
      latest: metrics({ ...candidate, extraCost: candidate.extraCost - delta }),
    };
  });
  const basis = shared[0].basis;
  return {
    ...rule, reason: approved.data.reason, label: `${shared.length === project.lots.length ? '全' : '対象'}${shared.length}区画・${bases[basis]}`,
    oldLabel: `残り${remaining.length}区画の面積で配賦する想定`, managementPeriod: periodFor(state, rule.effectiveFrom)?.id ?? null, lots,
    groups: groupLots(lots).map(({ id, name, items }) => ({ id, name, ...summarize(items, 'latest') })),
  };
}

function groupLots(lots) {
  return [
    { id: 'all', name: '案件全体', items: lots },
    { id: 'delivered', name: '引渡し済み', items: lots.filter(lot => lot.status === '引渡し済み') },
    { id: 'remaining', name: '残り区画', items: lots.filter(lot => lot.status !== '引渡し済み') },
  ];
}

export function reportFor(state, projectId) {
  const project = projectIn(state, projectId);
  const costs = state.costs.filter(cost => cost.projectId === project.id);
  const lots = project.lots.map(lot => {
    const extra = extraFor(costs, lot.id);
    const related = costs.filter(cost => cost.approved?.rows.some(row => row.lotId === lot.id)).map(cost => cost.id);
    return {
      id: lot.id, name: lot.name, status: progress(lot), changeRevenue: extra.revenue,
      planned: metrics({ revenue: lot.plannedRevenue, baseCost: lot.budget, extraCost: 0, repair: 0 }),
      recorded: lot.handover?.snapshot ?? lot.contract?.snapshot ?? null,
      recordedType: lot.handover ? '引渡し' : lot.contract ? '契約' : null,
      latest: metrics({
        revenue: (lot.contract?.revenue ?? lot.plannedRevenue) + extra.revenue,
        baseCost: lot.budget, extraCost: extra.extraCost, repair: extra.repair,
      }),
      related,
    };
  });
  return {
    projectId, lots, changeRevenue: lots.reduce((sum, lot) => sum + lot.changeRevenue, 0), decisionCount: costs.filter(cost => cost.draft).length,
    groups: groupLots(lots).filter(group => project.type === 'land' || group.id === 'all').map(({ id, name, items }) => ({
      id, name: id === 'all' && project.type === 'land' ? landTotalLabel : name, count: items.length,
      planned: summarize(items, 'planned'), recorded: summarize(items, 'recorded'), latest: summarize(items, 'latest'),
    })),
    comparison: comparison(state, project, costs, lots),
  };
}

export function previewAllocation(state, projectId, input) {
  const project = projectIn(state, projectId);
  if (project.type !== 'land' || !project.lots.length) {
    throw new LedgerError('区画が登録済みの分譲地を選んでください。');
  }
  if (!['manual', 'approved'].includes(input.source)) throw new LedgerError('試算する費用を指定してください。');

  let approval = null;
  if (input.source === 'approved') {
    approval = state.costs.find(cost => cost.projectId === projectId && cost.id === input.costId)?.approved;
    if (!sharedRows(approval).length) throw new LedgerError('配賦を比較できる承認済みの共通分を選択してください。');
  } else if (!yen(input.amount) || input.amount === 0) {
    throw new LedgerError('試算する追加費用を税抜の正の整数円で入力してください。');
  }
  const date = approval?.data.date ?? clean(input.date);
  if (!validDate(date)) throw new LedgerError('受益区画の判定日を入力してください。');

  const selected = input.beneficiaryIds;
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length) {
    throw new LedgerError('残りの受益区画を1つ以上選んでください。');
  }
  const beneficiaryIds = new Set(selected);
  const beneficiaries = project.lots.filter(lot => beneficiaryIds.has(lot.id));
  if (beneficiaries.length !== beneficiaryIds.size || beneficiaries.some(lot => handedOn(lot, date))) {
    throw new LedgerError('この分譲地で判定日時点に引渡し前の受益区画を選んでください。');
  }

  const original = new Map(sharedRows(approval).map(row => [row.lotId, row.amount]));
  const amount = approval ? [...original.values()].reduce((sum, part) => sum + part, 0) : input.amount;
  const allocate = lots => new Map(splitAmount(amount, lots.map(lot => ({
    lotId: lot.id, weight: lot.areaHundredths,
  }))).map(row => [row.lotId, row.amount]));
  const allLots = allocate(project.lots);
  const benefiting = allocate(beneficiaries);
  const currentByLot = new Map(reportFor(state, projectId).lots.map(lot => [lot.id, lot]));
  const lots = project.lots.map(lot => {
    const current = currentByLot.get(lot.id).latest;
    const base = current.extraCost - (original.get(lot.id) ?? 0);
    const allAllocation = allLots.get(lot.id);
    const benefitAllocation = benefiting.get(lot.id) ?? 0;
    return {
      id: lot.id, name: lot.name, areaHundredths: lot.areaHundredths, beneficiary: beneficiaryIds.has(lot.id),
      status: handedOn(lot, date) ? '引渡し済み' : lot.contract?.date <= date ? '契約済み' : '未契約',
      allAllocation, benefitAllocation,
      allPlan: metrics({ ...current, extraCost: base + allAllocation }),
      benefitPlan: metrics({ ...current, extraCost: base + benefitAllocation }),
    };
  });
  const result = {
    projectId, date, amount, basis: 'area', beneficiaryCount: beneficiaries.length,
    source: approval ? { costId: input.costId, title: approval.data.title, version: approval.version } : null,
    lots, groups: groupLots(lots).map(({ id, name, items }) => ({
      id, name: id === 'all' ? landTotalLabel : name, count: items.length,
      allPlan: summarize(items, 'allPlan').values, benefitPlan: summarize(items, 'benefitPlan').values,
    })),
  };
  return { ...result, previewKey: fingerprint(JSON.stringify(result)) };
}

export function allocationTrialsFor(state, projectId) {
  projectIn(state, projectId);
  return (state.allocationTrials ?? []).filter(trial => trial.projectId === projectId).reverse()
    .map(({ id, name, costName, savedAt, snapshot }) => ({
      id, name, costName, savedAt, amount: snapshot.amount, date: snapshot.date,
    }));
}

export function allocationTrialFor(state, projectId, id) {
  projectIn(state, projectId);
  const trial = state.allocationTrials?.find(item => item.projectId === projectId && item.id === id);
  if (!trial) throw new LedgerError('保存した試算が見つかりません。', 404);
  return trial;
}

export function saveAllocationTrial(state, projectId, input, now = new Date().toISOString()) {
  projectIn(state, projectId);
  const { id, previewKey, parameters } = input;
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      typeof previewKey !== 'string' || !/^[0-9a-f]{64}$/.test(previewKey) ||
      !parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
    throw new LedgerError('2案を比較してから保存してください。');
  }
  const name = registrationName(input.name, '試算名');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 1000) throw new LedgerError('受益区画を選んだ理由を1,000文字以内で入力してください。');
  const manualName = parameters.source === 'manual' ? registrationName(input.costName, '対象費用名') : null;
  const existing = state.allocationTrials?.find(item => item.projectId === projectId && item.id === id);
  if (existing) {
    if (existing.snapshot.previewKey === previewKey && existing.name === name && existing.reason === reason &&
        (existing.snapshot.source ? manualName === null : manualName === existing.costName)) return existing;
    throw new LedgerError('この保存操作は完了しています。別の試算として保存する場合は、もう一度2案を比較してください。', 409);
  }

  const staleMessage = '試算の前提が更新されました。もう一度「2案を比較」してから保存してください。';
  let snapshot;
  try {
    snapshot = previewAllocation(state, projectId, parameters);
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error;
    throw new LedgerError(staleMessage, 409);
  }
  if (snapshot.previewKey !== previewKey) throw new LedgerError(staleMessage, 409);
  const trial = { id, projectId, name, reason, costName: snapshot.source?.title ?? manualName, savedAt: now, snapshot };
  (state.allocationTrials ??= []).push(trial);
  return trial;
}

export function viewFor(state, projectId) {
  const project = projectIn(state, projectId);
  return {
    project, report: reportFor(state, projectId), periods: state.periods,
    costs: state.costs.filter(cost => cost.projectId === projectId).map(cost => ({
      ...cost, issues: cost.draft ? evaluateCost(project, cost.draft).issues : [],
      approved: cost.approved && { ...cost.approved, amounts: costAmounts(cost.approved.data) },
      draftAmounts: costAmounts(cost.draft),
      history: cost.history.map(entry => ({ ...entry, amounts: costAmounts(entry.data) })),
    })),
  };
}

function forecastDocument(data, amounts) {
  const { order, quote } = data.documents;
  const invoices = invoiceDocuments(data);
  if (invoices.length && (amounts.legacyPartial || !order || amounts.outstanding === 0)) {
    return { stage: 'invoice', reference: invoices.map(doc => doc.reference).join('、'), date: invoices.map(doc => doc.date).sort().at(-1) };
  }
  return order ? { ...order, stage: 'order' } : { ...quote, stage: 'quote' };
}

function csvCell(value) {
  if (typeof value === 'number') return String(value);
  let cell = String(value ?? '');
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}

function encodeCsv(headers, rows) {
  return '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function parseLedgerCsv(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new LedgerError('照合するCSVを選んでください。');
  const contents = csv.replace(/^\uFEFF/, '');
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/gy;
  const rows = [];
  let row = [];
  let delimiter;
  do {
    const match = cell.exec(contents);
    if (!match) throw new LedgerError('CSVの引用符や区切り文字を確認してください。');
    const [, quoted, unquoted, next] = match;
    row.push((quoted === undefined ? unquoted : quoted.replaceAll('""', '"')).trim());
    delimiter = next;
    if (delimiter !== ',') {
      if (row.some(Boolean)) rows.push(row);
      row = [];
    }
  } while (cell.lastIndex < contents.length || delimiter === ',');

  const headers = rows.shift() ?? [];
  if (headers.length < 2) throw new LedgerError('CSVの1行目に2列以上の見出しを用意してください。');
  if (rows.some(fields => fields.length !== headers.length)) {
    throw new LedgerError('CSVの明細と見出しの列数が一致しません。');
  }
  return { headers, rows };
}

const defaultColumn = (headers, label) => {
  const index = headers.indexOf(label);
  return index >= 0 && index === headers.lastIndexOf(label) ? index : -1;
};

export function invoiceCsvColumns(state, projectId, csv) {
  projectIn(state, projectId);
  const { headers, rows } = parseLedgerCsv(csv);
  return {
    columns: headers.map((name, index) => ({
      index, name, samples: rows.slice(0, 3).map(fields => fields[index].slice(0, 60)).filter(Boolean),
    })),
    suggested: {
      reference: defaultColumn(headers, '請求書番号'),
      amount: defaultColumn(headers, '請求額_税抜円'),
    },
    rowCount: rows.length,
  };
}

function readLedgerCsv(csv, mapping) {
  const { headers, rows } = parseLedgerCsv(csv);
  const referenceColumn = mapping === undefined ? defaultColumn(headers, '請求書番号') : mapping?.reference;
  const amountColumn = mapping === undefined ? defaultColumn(headers, '請求額_税抜円') : mapping?.amount;
  if (![referenceColumn, amountColumn].every(index => Number.isInteger(index) && index >= 0 && index < headers.length)) {
    throw new LedgerError('CSVの列名を確認し、請求書番号と税抜請求額に使う列を選んでください。');
  }
  if (referenceColumn === amountColumn) throw new LedgerError('請求書番号と税抜請求額には別々の列を選んでください。');
  const invoices = new Map();
  for (const fields of rows) {
    const reference = fields[referenceColumn];
    const text = fields[amountColumn]?.normalize('NFKC') ?? '';
    const amount = Number(text.replaceAll(',', ''));
    if (!reference || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) || !yen(amount)) {
      throw new LedgerError('選んだ列に請求書番号と税抜の整数円が入っているか確認してください。');
    }
    const key = invoiceKey(reference);
    if (invoices.has(key)) throw new LedgerError('CSVに同じ請求書番号が複数あります。番号ごとに1行にまとめてください。');
    invoices.set(key, { reference, amount });
  }
  return invoices;
}

export function reconcileInvoices(state, projectId, csv, mapping) {
  const project = projectIn(state, projectId);
  const external = readLedgerCsv(csv, mapping);
  const registered = new Map();
  for (const cost of state.costs) {
    if (cost.projectId !== projectId || !cost.approved) continue;
    const data = cost.approved.data;
    const amounts = costAmounts(data);
    for (const invoice of invoiceDocuments(data)) {
      registered.set(invoiceKey(invoice.reference), {
        invoice, costId: cost.id, title: data.title, orderReference: data.documents.order?.reference ?? '', amounts,
      });
    }
  }

  const counts = { '一致': 0, '金額差': 0, '既存CSVのみ': 0, '承認済み請求のみ': 0 };
  const emitted = new Set();
  const rows = [...new Set([...registered.keys(), ...external.keys()])].map(key => {
    const record = registered.get(key);
    const other = external.get(key);
    const ledgerAmount = record?.invoice.amount ?? null;
    const externalAmount = other?.amount ?? null;
    const difference = ledgerAmount === null || externalAmount === null ? null : externalAmount - ledgerAmount;
    const result = !record ? '既存CSVのみ' : !other ? '承認済み請求のみ' : difference ? '金額差' : '一致';
    counts[result] += 1;
    const amounts = record && !emitted.has(record.costId) ? record.amounts : null;
    if (record) emitted.add(record.costId);
    return {
      reference: record?.invoice.reference ?? other.reference, costId: record?.costId, title: record?.title,
      orderReference: record?.orderReference, date: record?.invoice.date,
      ledgerAmount, externalAmount, difference, result, amounts,
    };
  });
  const headers = ['案件', '照合結果', '請求書番号', '費用ID', '工事名', '発注番号', '請求日',
    '当台帳請求額_税抜円', '既存CSV請求額_税抜円', '差額（既存−当台帳）_税抜円',
    '発注額_税抜円', '請求済み累計_税抜円', '発注残_税抜円', '着地見込み_税抜円'];
  return {
    rows, counts, csv: encodeCsv(headers, rows.map(row => [
      project.name, row.result, row.reference, row.costId, row.title, row.orderReference, row.date,
      row.ledgerAmount, row.externalAmount, row.difference,
      row.amounts?.ordered, row.amounts?.billed, row.amounts?.outstanding, row.amounts?.forecast,
    ])),
  };
}

export function exportAllocationTrialCsv(state, projectId, id) {
  const { name, costName, reason, savedAt, snapshot } = allocationTrialFor(state, projectId, id);
  const { name: projectName } = projectIn(state, projectId);
  const totals = snapshot.groups.find(group => group.id === 'all');
  const sum = key => snapshot.lots.reduce((total, lot) => total + lot[key], 0);
  const figures = (allAllocation, benefitAllocation, allNet, benefitNet) => [
    allAllocation, benefitAllocation, benefitAllocation - allAllocation, allNet, benefitNet, benefitNet - allNet,
  ];
  const headers = ['案件', '試算ID', '試算名', '対象費用', '対象費用の種別', '対象費用ID', '対象費用の承認版',
    '受益区画を選んだ理由', '受益区画の判定日', '配賦基準', '保存日時（UTC）', '行種別', '対象', '判定日時点の進捗', 'B案の受益対象',
    `対象費用総額_税抜円（${landTotalLabel}行のみ）`, 'A案（全区画）_配賦額_税抜円', 'B案（受益区画）_配賦額_税抜円',
    '配賦差額（B−A）_税抜円', 'A案（全区画）_補修後採算_税抜円', 'B案（受益区画）_補修後採算_税抜円',
    '採算差額（B−A）_税抜円'];
  const source = snapshot.source;
  const metadata = [projectName, id, name, costName, source ? '承認済み工事の共通分' : '手入力の追加費用', source?.costId,
    source?.version, reason, snapshot.date, bases[snapshot.basis], savedAt];
  return encodeCsv(headers, [
    [...metadata, landTotalLabel, landTotalLabel, '', '', snapshot.amount,
      ...figures(sum('allAllocation'), sum('benefitAllocation'), totals.allPlan.net, totals.benefitPlan.net)],
    ...snapshot.lots.map(lot => [
      ...metadata, '区画', lot.name, lot.status, lot.beneficiary ? '対象' : '対象外', '',
      ...figures(lot.allAllocation, lot.benefitAllocation, lot.allPlan.net, lot.benefitPlan.net),
    ]),
  ]);
}

export function exportCsv(state, projectId) {
  const { project, costs } = viewFor(state, projectId);
  const headers = ['案件', '費用ID', '承認版', '工事名', '対象', '費用区分', '発生経緯', '費用日',
    '管理対象年度', '証憑段階', '証憑番号', '証憑日', '採用証憑総額_税抜円（費用IDの先頭行のみ）', '当初予算内の内訳_税抜円（費用IDの先頭行のみ）',
    '配賦基準', '分子', '分母', '比率の単位', '追加原価_税抜円', '補修保証_税抜円', '変更契約売上_税抜円',
    '変更契約参照', '工事目的', '配賦理由', '関連証憑', '判断者', '承認者', '承認日時'];
  const rows = costs.flatMap(cost => {
    if (!cost.approved) return [];
    const { data, rows, actor, at, version, amounts } = cost.approved;
    const doc = forecastDocument(data, amounts);
    const measure = { area: '0.01㎡', price: '円', ratio: '比率点', direct: '直接帰属' };
    return rows.map((row, index) => [
      project.name, cost.id, version, data.title, project.lots.find(lot => lot.id === row.lotId).name,
      categories[data.category], origins[data.origin], data.date, periodFor(state, data.date)?.id,
      stages[doc.stage], doc.reference, doc.date, index === 0 ? amounts.forecast : '',
      index === 0 && data.origin === 'original' ? data.includedBudget : '',
      bases[row.basis], row.numerator, row.denominator, measure[row.basis], row.kind === 'extraCost' ? row.amount : 0,
      row.kind === 'repair' ? row.amount : 0, row.revenue, data.changeReference, data.purpose, data.reason,
      data.evidence, data.judge, actor, at,
    ]);
  });
  return encodeCsv(headers, rows);
}
