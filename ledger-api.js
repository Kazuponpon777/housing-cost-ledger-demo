import {
  allocationTrialFor, allocationTrialsFor, bases, categories, closePeriod, exportAllocationTrialCsv, exportCsv,
  invoiceCsvColumns, landTotalLabel, LedgerError, origins, periodFor, previewAllocation, progress, projectTypes, reconcileInvoices,
  registerLot, registerProject, reportFor, saveAllocationTrial, saveCost, stages, updateLot, viewFor,
} from './model.js';

const operations = {
  '/api/projects': registerProject, '/api/units': registerLot, '/api/costs': saveCost,
  '/api/unit-events': updateLot, '/api/periods/close': closePeriod,
};
const json = data => ({ data });
const csv = (data, filename) => ({ data, filename });

export function ledgerApi(store, method, path, input) {
  if (method === 'GET' && path === '/api/projects') {
    const state = store.read();
    return json({
      catalog: { categories, bases, origins, projectTypes, stages, landTotalLabel }, periods: state.periods,
      projects: state.projects.map(project => {
        const report = reportFor(state, project.id);
        return {
          id: project.id, code: project.code, type: project.type, name: project.name, description: project.description,
          summary: report.groups[0], decisionCount: report.decisionCount,
          lots: project.lots.map(lot => ({
            ...lot, status: progress(lot), period: periodFor(state, lot.posting?.date) ?? null,
          })),
        };
      }),
    });
  }
  const trials = /^\/api\/projects\/([a-z0-9-]+)\/allocation-trials(?:\/([a-f0-9-]+)(\/review\.csv)?)?$/.exec(path);
  if (trials && method === 'GET') {
    const [, projectId, id, reviewCsv] = trials;
    const state = store.read();
    if (reviewCsv) return csv(exportAllocationTrialCsv(state, projectId, id), `housing-cost-allocation-trial-${id}.csv`);
    return json(id ? allocationTrialFor(state, projectId, id) : allocationTrialsFor(state, projectId));
  }
  if (trials && method === 'POST' && !trials[2]) {
    return json(store.change(state => saveAllocationTrial(state, trials[1], input)));
  }
  const reconciliation = /^\/api\/projects\/([a-z0-9-]+)\/invoice-reconciliation(\/columns)?$/.exec(path);
  if (method === 'POST' && reconciliation) {
    const [, projectId, columns] = reconciliation;
    const state = store.read();
    return json(columns ? invoiceCsvColumns(state, projectId, input.csv) : reconcileInvoices(state, projectId, input.csv, input.columns));
  }
  const match = /^\/api\/projects\/([a-z0-9-]+)(?:\/(report|review\.csv|allocation-preview))?$/.exec(path);
  if (method === 'POST' && match?.[2] === 'allocation-preview') {
    return json(previewAllocation(store.read(), match[1], input));
  }
  if (method === 'GET' && match && match[2] !== 'allocation-preview') {
    const [, id, page] = match;
    const state = store.read();
    if (page === 'review.csv') return csv(exportCsv(state, id), `housing-cost-review-${id}.csv`);
    return json(page === 'report' ? reportFor(state, id) : viewFor(state, id));
  }
  if (method === 'POST' && Object.hasOwn(operations, path)) {
    return json(store.change(state => operations[path](state, input)));
  }
  throw new LedgerError('指定されたページが見つかりません。', 404);
}
