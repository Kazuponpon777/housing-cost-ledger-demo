import { closePeriod, createLot, saveCost, updateLot } from './model.js';

const lotIds = Array.from({ length: 10 }, (_, index) => String(index + 1).padStart(2, '0'));
const timestamp = date => `${date}T03:00:00.000Z`;

export function createSeed() {
  const land = {
    id: 'aoba', code: 'LD-001', name: '青葉台分譲地', type: 'land', description: '造成・戸建分譲 / 10区画',
    lots: lotIds.map((id, index) => createLot(id, `${index + 1}号地`, 16000, 35_000_000, 25_000_000)),
    comparison: {
      costId: 'F-002', effectiveFrom: '2026-04-01',
      reason: '排水系統図で全10区画が同じ共用排水設備を利用すると確認したため、受益する全区画の面積で按分。',
    },
  };
  const custom = {
    id: 'sakura', code: 'CH-001', name: '桜井様邸', type: 'custom', description: '注文住宅 / 1棟',
    lots: [createLot('A', '桜井様邸', 11250, 32_000_000, 24_000_000)],
  };
  const state = {
    projects: [land, custom], costs: [],
    periods: ['2025', '2026', '2027'].map(id => ({ id, closedAt: null, actor: null })),
  };
  const record = (project, lot, event, date) => updateLot(state, {
    projectId: project.id, lotId: lot.id, version: lot.version, event, date, actor: '試作担当', revenue: lot.plannedRevenue,
  }, timestamp(date));

  for (const lot of land.lots.slice(0, 5)) {
    record(land, lot, 'contract', '2025-08-29');
    record(land, lot, 'handover', '2025-11-28');
    record(land, lot, 'posting', '2025-12-01');
  }
  record(custom, custom.lots[0], 'contract', '2026-03-13');
  closePeriod(state, { periodId: '2025', actor: '試作経理' }, timestamp('2026-01-20'));

  const targets = ids => ids.map(lotId => ({ lotId }));
  const document = (reference, date, amount) => ({ reference, date, amount });
  const estimate = (reference, date, amount) => ({ quote: document(reference, date, amount) });
  function add(id, project, data, action = 'approve') {
    const cost = saveCost(state, {
      projectId: project.id, action, actor: action === 'approve' ? '試作承認者' : '試作原価担当',
      note: action === 'approve' ? '架空の受入テストデータ' : '受益区画と証憑の調査待ち',
      data: { judge: '試作原価担当', direct: [], targets: [], origin: 'new', ...data },
    }, timestamp([data.date, ...Object.values(data.documents).map(doc => doc.date)].sort().at(-1)));
    cost.id = id;
  }
  add('F-001', land, {
    title: '残工区の擁壁', category: 'benefit', date: '2026-04-01',
    origin: 'original', includedBudget: 2_000_000,
    purpose: '6〜10号地の宅盤を確保するため、既定の擁壁工事の見積を改定する。',
    evidence: '造成平面図 A-12／見積 Q-W01／発注 O-W01',
    reason: '擁壁は6〜10号地だけが受益する。対象5区画の面積はすべて160㎡。当初予算に含まれる200万円を控除し、増額分500万円を配賦。',
    documents: { ...estimate('Q-W01', '2026-04-01', 7_000_000), order: document('O-W01', '2026-04-03', 7_000_000) },
    targets: targets(lotIds.slice(5)), basis: 'area',
  });
  add('F-002', land, {
    title: '共用排水の追加工事', category: 'common', date: '2026-04-01',
    purpose: '造成区域全体の雨水を流す共用排水設備を増強する。',
    evidence: '排水系統図 D-04／見積 Q-D02／発注 O-D02／請求 I-D02',
    reason: land.comparison.reason, basis: 'area', targets: targets(lotIds),
    documents: {
      ...estimate('Q-D02', '2026-04-01', 3_200_000),
      order: document('O-D02', '2026-04-07', 3_000_000),
      invoice: document('I-D02', '2026-05-15', 3_000_000),
    },
  });
  add('F-003', land, {
    title: '3号地の引渡し後補修', category: 'repair', origin: 'repair', date: '2026-05-22',
    purpose: '引渡し済みの3号地の玄関アプローチの沈下を補修する。',
    evidence: '補修受付 R-03／請求 I-R03',
    reason: '現地確認で3号地の専用部分と特定。引渡し後の補修として3号地に直接帰属。',
    documents: { invoice: document('I-R03', '2026-05-22', 1_000_000) },
    direct: [{ lotId: '03', amount: 1_000_000 }],
  });
  add('F-004', land, {
    title: '追加照明の調査', category: 'pending', date: '2026-06-03',
    purpose: '入口の照度を確認する。', documents: estimate('Q-L04', '2026-06-03', 400_000),
  }, 'draft');
  add('F-101', custom, {
    title: '造作収納への仕様変更', date: '2026-04-18',
    purpose: '施主の希望に合わせて既製収納を造作収納に変更する。',
    evidence: '収納詳細図 A-08／施主変更契約 C-01／発注 O-C01',
    reason: '桜井様邸専用の工事。施主との変更契約120万円、会社が支払う追加原価80万円。',
    documents: { order: document('O-C01', '2026-04-18', 800_000) },
    changeRevenue: 1_200_000, changeReference: '施主変更契約 C-01',
  });
  return state;
}
