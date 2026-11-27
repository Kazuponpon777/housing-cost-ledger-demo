const $ = selector => document.querySelector(selector);
const demo = document.documentElement.dataset.appMode === 'demo' ? await import('./demo-api.js') : null;
const main = $('#main');
const dialog = $('#dialog');
const money = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 4 });
const yen = value => value == null ? '—' : money.format(value) + '円';
const man = value => value == null ? '—' : money.format(value / 10000);
const percent = value => value == null ? '—' : value.toFixed(1) + '%';
const signed = value => value > 0 ? '+' + man(value) : man(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]);
const time = value => value ? new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value)) : '—';
const labels = { projects: '案件一覧', costs: '原価・配賦', report: '採算比較' };
const unitLabel = project => project.type === 'land' ? '区画' : '棟';
const statuses = { '引渡し済み': 'teal', '契約済み': 'blue', '未契約': 'neutral' };
const badge = (label, tone = 'neutral') => `<span class="badge ${tone}">${esc(label)}</span>`;
const statusMark = status => badge(status, statuses[status]);
const periodText = id => id ? `${id}年` : '未設定';
let index;
let view;
let page = 'report';
let projectId = 'aoba';
let group = 'all';
let loadVersion = 0;
let toastTimer;

async function api(path, data) {
  if (demo) return demo.request(path, data);
  const options = data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {};
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function csvLink(path, label) {
  return `<a class="btn" href="${demo ? '#' : path}" ${demo ? `data-demo-download="${path}"` : 'download'}>↓ ${label}</a>`;
}

async function load() {
  const version = ++loadVersion;
  const [nextPage, nextProject, source] = (location.hash.slice(1) || 'report/aoba').split('/');
  page = Object.hasOwn(labels, nextPage) ? nextPage : 'report';
  if (nextProject && nextProject !== projectId) group = 'all';
  projectId = nextProject || projectId;
  main.setAttribute('aria-busy', 'true');
  main.inert = true;
  try {
    const nextIndex = await api('/api/projects');
    if (version !== loadVersion) return;
    index = nextIndex;
    if (!index.projects.some(project => project.id === projectId)) projectId = index.projects[0].id;
    const nextView = page === 'projects' ? null : await api(`/api/projects/${projectId}`);
    if (version !== loadVersion) return;
    main.inert = false;
    view = nextView;
    render();
    if (page === 'projects' && nextProject) document.getElementById('project-' + projectId)?.scrollIntoView({ block: 'start' });
    if (source && page === 'costs') {
      const [id, revision] = source.split('@');
      const cost = view.costs.find(item => item.id === id);
      if (cost) showCost(cost, revision && Number(revision));
    }
  } catch (error) {
    if (version === loadVersion) main.innerHTML = `<p class="error" role="alert">${esc(error.message)}</p>`;
  } finally {
    if (version === loadVersion) {
      main.setAttribute('aria-busy', 'false');
      main.inert = false;
    }
  }
}

function render() {
  $('#breadcrumb').textContent = view ? `${labels[page]}　/　${view.project.name}` : labels[page];
  $('#project-context').hidden = page === 'projects';
  $('#project-select').innerHTML = index.projects.map(project => `<option value="${project.id}" ${project.id === projectId ? 'selected' : ''}>${esc(project.name)}</option>`).join('');
  $('#nav-costs').href = '#costs/' + projectId;
  $('#nav-report').href = '#report/' + projectId;
  document.querySelectorAll('nav a').forEach(link => {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  main.innerHTML = { projects: renderProjects, costs: renderCosts, report: renderReport }[page]();
}

function heading(title, subtitle, actions = '') {
  return `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${actions && `<div class="actions">${actions}</div>`}</div>`;
}

function renderProjects() {
  const projects = index.projects.map(project => {
    const label = unitLabel(project);
    const counts = Object.keys(statuses).map(status => [status, project.lots.filter(lot => lot.status === status).length]);
    const lots = project.lots.map(lot => `<tr id="unit-${project.id}-${lot.id}" tabindex="-1"><th scope="row">${esc(lot.name)}</th><td>${money.format(lot.areaHundredths / 100)} ㎡</td>
      <td class="num">${man(lot.plannedRevenue)}</td><td class="num">${man(lot.contract?.revenue)}</td><td class="num">${man(lot.budget)}</td>
      <td>${statusMark(lot.status)}</td><td>${lot.contract?.date ?? '—'}</td><td>${lot.handover?.date ?? '—'}</td>
      <td>${lot.posting?.date ?? '—'}</td><td>${lot.period ? badge(lot.period.closedAt ? '締め済み' : '未締め', lot.period.closedAt ? 'neutral' : 'blue') : '—'}</td>
      <td><button class="link-button" data-event="${project.id}/${lot.id}">記録</button></td></tr>`).join('');
    return `<section class="panel project-card" id="project-${project.id}">
      <div class="section-head"><div><p class="small muted">${esc(project.code)}　${index.catalog.projectTypes[project.type]}</p><h2>${esc(project.name)}</h2>
      ${lots ? `<div class="badges">${counts.map(([name, count]) => badge(`${name} ${count}`, statuses[name])).join('')}</div>` : ''}</div>
      <div class="actions"><button class="btn" data-new-unit="${project.id}">＋ ${label}を登録</button>
      ${lots ? `<a class="btn" href="#costs/${project.id}">原価・配賦</a><a class="btn primary" href="#report/${project.id}">採算比較</a>` : ''}</div></div>
      ${lots ? `<div class="table-wrap"><table class="compact"><caption class="sr-only">${esc(project.name)}の${label}台帳</caption>
        <thead><tr><th>棟・区画</th><th>面積</th><th class="num">予定売価</th><th class="num">契約売価</th><th class="num">当初予算</th><th>進捗</th>
        <th>契約日</th><th>引渡し日</th><th>売上計上日</th><th>締め</th><th><span class="sr-only">操作</span></th></tr></thead><tbody>${lots}</tbody></table></div>
      <p class="table-note">売価・予算は税抜万円。締めは売上計上日の管理年度を表示。</p>` :
      `<p class="table-note">最初の${label}を登録すると、原価・配賦と採算比較を開けます。</p>`}</section>`;
  }).join('');
  const periods = index.periods.map(period => `<div class="period"><strong>${periodText(period.id)}</strong>
    ${badge(period.closedAt ? '締め済み' : '未締め', period.closedAt ? 'neutral' : 'blue')}
    ${period.closedAt ? `<span class="muted">${esc(period.actor)} · ${time(period.closedAt)}</span>` : `<button class="link-button" data-close-period="${period.id}">この年度を締める</button>`}</div>`).join('');
  return heading('案件一覧', '架空の案件・棟・区画を登録し、契約・引渡し・売上計上を記録します。',
    '<button class="btn primary" data-new-project>＋ 案件を登録</button>') +
    projects + `<section class="panel"><div class="section-head"><div><h2>管理年度の締め</h2><p>全案件共通の管理用設定です。初版は暦年で区切ります。</p></div></div><div class="period-list">${periods}</div></section>`;
}

function missingUnits() {
  return heading(labels[page], `${view.project.name} の${unitLabel(view.project)}が未登録です。`,
    `<a class="btn primary" href="#projects/${projectId}">案件一覧で${unitLabel(view.project)}を登録</a>`);
}

function renderCosts() {
  if (!view.project.lots.length) return missingUnits();
  const custom = view.project.type === 'custom';
  const draftCount = view.report.decisionCount;
  const rows = view.costs.map(cost => {
    const data = cost.approved?.data ?? cost.draft;
    const totals = cost.approved?.rows.reduce((total, row) => total + row.amount, 0);
    const draftTargets = custom ? [data.unitId ?? view.project.lots[0].id].filter(Boolean) :
      [...data.direct, ...data.targets].map(row => row.lotId);
    const targets = [...new Set(cost.approved?.rows.map(row => row.lotId) ?? draftTargets)];
    return `<tr><th scope="row"><button class="link-button cost-name" data-cost="${cost.id}">${esc(data.title || '工事名未入力')}</button><small>${esc(cost.id)}</small></th>
      <td>${esc(index.catalog.categories[data.category])}</td><td>${esc(data.date)}</td>
      <td>${!custom && targets.length === view.project.lots.length ? '全対象' : targets.map(id => esc(view.project.lots.find(lot => lot.id === id)?.name ?? id)).join('、') || '未設定'}</td>
      <td class="num">${man(totals)}</td><td>${cost.approved ? badge('承認済み', 'teal') : ''} ${cost.draft ? badge(cost.approved ? '改訂が要確認' : '要確認', 'amber') : ''}</td>
    </tr>`;
  }).join('');
  return heading('原価・配賦', `${view.project.name} の工事、証憑、受益区画、承認を費用IDで管理します。`,
    '<button class="btn" data-reconcile-invoices>請求CSVを照合</button><button class="btn primary" data-new-cost>＋ 費用を登録</button>') +
    `<section class="panel"><div class="section-head"><div><h2>費用台帳</h2><p>最新採算と確認用CSVには、各費用の最終承認版を使用します。</p></div>
    ${draftCount ? badge(`要確認 ${draftCount}件`, 'amber') : ''}</div>
    <div class="table-wrap"><table><caption class="sr-only">費用台帳</caption><thead><tr><th>工事・費用ID</th><th>配賦区分</th><th>費用日</th><th>対象</th><th class="num">承認額（万円）</th><th>状態</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6">登録された費用はありません。</td></tr>'}</tbody></table></div></section>`;
}

function kpi(title, number, unit, detail, tone) {
  return `<article class="kpi ${tone}"><h2>${title}</h2><div class="kpi-value">${number}<span>${unit}</span></div><p>${detail}</p></article>`;
}

function metricCells(values) {
  if (!values) return '<td class="num empty">—</td>'.repeat(7);
  return `<td class="num">${man(values.revenue)}</td><td class="num">${man(values.baseCost + values.extraCost)}</td>
    <td class="num strong">${man(values.gross)}</td><td class="num">${percent(values.grossRate)}</td>
    <td class="num">${man(values.repair)}</td><td class="num net">${man(values.net)}</td><td class="num net">${percent(values.netRate)}</td>`;
}

function renderDemoGuide() {
  return `<section class="panel demo-guide" aria-labelledby="demo-guide-title">
    <h2 id="demo-guide-title">青葉台の架空データで試す</h2>
    <div class="demo-guide-grid">
      <article>
        <h3>採算比較</h3>
        <p>「承認済み工事の共通分を使う」で「共用排水の追加工事」を選び、6〜10号地にチェックします。「2案を比較」で宅地造成全体・引渡し済み・残り区画の採算を見比べられます。</p>
        <button class="btn" data-allocation-trial>比較の設定を開く</button>
      </article>
      <article>
        <h3>CSV照合</h3>
        <p>「青葉台の架空CSV」をダウンロードして読み込みます。請求書番号の列に「請求伝票No」、税抜請求額の列に「税抜金額」を選び、「照合する」を押します。</p>
        <button class="btn" data-reconcile-invoices>照合画面を開く</button>
      </article>
    </div>
  </section>`;
}

function renderReport() {
  const { project, report } = view;
  if (!project.lots.length) return missingUnits();
  const all = report.groups[0];
  const recorded = (report.groups.find(item => item.id === 'delivered') ?? all).recorded;
  const selected = report.groups.find(item => item.id === group) ?? all;
  const csv = csvLink(`/api/projects/${projectId}/review.csv`, '確認用CSV');
  const trial = project.type === 'land' ? `<button class="btn primary" data-allocation-trial>配賦を試算</button>
    <button class="btn" data-open-trial-history>保存した試算</button>` : '';
  const metrics = [
    ['当初計画', selected.planned, '全対象の予定売価と当初予算'],
    ['販売・引渡し時点', selected.recorded, `${selected.recorded.count} / ${selected.count}${project.type === 'land' ? '区画' : '棟'}の固定記録`],
    ['最新の着地見込み', selected.latest, '承認済みの変更契約・費用を反映'],
  ].map(([title, metric, hint], index) => `<tr class="${index === 2 ? 'latest-row' : ''}"><th scope="row">${title}<small>${hint}</small></th>${metricCells(metric.values)}</tr>`).join('');
  const units = report.lots.filter(lot => selected.id === 'all' || (lot.status === '引渡し済み') === (selected.id === 'delivered'));
  const details = units.map(lot => {
    const recordLot = project.lots.find(item => item.id === lot.id);
    const record = recordLot.handover ?? recordLot.contract;
    const prior = record?.sources?.map(source => `<a class="small" href="#costs/${projectId}/${source.id}@${source.version}">${esc(source.id)} v${source.version}</a>`).join(' ');
    const links = lot.related.map(id => `<a class="source-link" href="#costs/${projectId}/${id}">${esc(view.costs.find(item => item.id === id).approved.data.title)}</a>`).join('');
    return `<tr><th scope="row">${esc(lot.name)}</th><td>${statusMark(lot.status)}</td>
      <td class="num">${man(lot.planned.gross)}</td><td class="num">${man(lot.recorded?.gross)}${record ? `<small>${lot.recordedType}・${record.date}</small>` : ''}${prior || ''}</td>
      <td class="num">${man(lot.latest.gross)}</td><td class="num">${man(lot.latest.repair)}</td>
      <td class="num net">${man(lot.latest.net)}</td><td class="sources">${links || '—'}</td></tr>`;
  }).join('');
  const snapshotTitle = project.type === 'land' ? '引渡し時点の確定記録' : '契約・引渡し時点の記録';
  const countLabel = project.type === 'land' ? '区画' : '棟';
  return heading('採算比較', `${project.name} の当初計画、固定記録、最新の着地見込みを比較します。`, trial + csv) +
    (demo && project.id === 'aoba' ? renderDemoGuide() : '') +
    `<section class="kpis" aria-label="採算の概要">
      ${kpi('当初計画の粗利', man(all.planned.values.gross), '万円', `全${all.count}${countLabel} · 粗利率 ${percent(all.planned.values.grossRate)}`, 'gray')}
      ${kpi(snapshotTitle, man(recorded.values?.gross), '万円', `記録済み ${recorded.count}${countLabel} · 粗利率 ${percent(recorded.values?.grossRate)}`, 'blue')}
      ${kpi('最新の管理採算', man(all.latest.values.net), '万円', `補修・保証反映後 · 採算率 ${percent(all.latest.values.netRate)}`, 'mint')}
    </section>
    <section class="panel"><div class="section-head"><div><h2>採算の内訳</h2><p>税抜・万円　管理用の試算 <span class="mobile-note">· 表は横にスクロール</span></p></div>
    ${report.groups.length > 1 ? `<div class="tabs" aria-label="比較する範囲">${report.groups.map(item => `<button data-group="${item.id}" aria-pressed="${item.id === selected.id}">${esc(item.name)}</button>`).join('')}</div>` : ''}</div>
    <div class="table-wrap"><table><caption class="sr-only">${esc(selected.name)}の採算比較</caption>
    <thead><tr><th>比較時点</th><th class="num">売価</th><th class="num">原価</th><th class="num">粗利</th><th class="num">粗利率</th>
    <th class="num">補修・保証</th><th class="num">補修後の採算</th><th class="num">採算率</th></tr></thead><tbody>${metrics}</tbody></table></div>
    ${project.type === 'custom' ? `<p class="table-note">最新見込みに含む変更契約売上 <strong>${man(report.changeRevenue)}万円</strong> ／ 追加原価 <strong>${man(all.latest.values.extraCost)}万円</strong></p>` : ''}
    ${report.decisionCount ? `<p class="table-note"><a href="#costs/${projectId}">要確認 ${report.decisionCount}件</a>は承認前の金額を除外しています。</p>` : ''}</section>
    ${report.comparison ? renderScenario(report.comparison, report.groups) : ''}
    <section class="panel"><div class="section-head"><div><h2>${project.type === 'land' ? '区画別' : '棟別'}の採算と原価根拠</h2><p>${esc(selected.name)} · 税抜万円</p></div></div><div class="table-wrap"><table class="compact">
    <caption class="sr-only">区画・棟ごとの採算と工事への参照</caption><thead><tr><th>対象</th><th>進捗</th><th class="num">当初粗利</th><th class="num">固定記録の粗利</th>
    <th class="num">最新粗利</th><th class="num">補修・保証</th><th class="num">補修後の採算</th><th>内訳・根拠</th></tr></thead>
    <tbody>${details || '<tr><td colspan="8">該当する棟・区画はありません。</td></tr>'}</tbody></table></div></section>`;
}

function renderScenario(scenario, groups) {
  const rows = scenario.groups.map(old => {
    const current = groups.find(item => item.id === old.id);
    return `<tr><th scope="row">${esc(current.name)}</th><td class="num net">${man(current.latest.values?.net)}</td><td class="num">${man(old.values?.net)}</td>
    <td class="num">${current.latest.values && old.values ? signed(current.latest.values.net - old.values.net) : '—'}</td></tr>`;
  }).join('');
  const lots = scenario.lots.filter(lot => lot.accepted || lot.old).map(lot => `<tr><th scope="row">${esc(lot.name)}</th><td>${esc(lot.status)}</td>
    <td>${lot.period ? periodText(lot.period) : '未計上'}${lot.closed ? '（締め済み）' : ''}</td><td class="num">${man(lot.accepted)}</td><td class="num">${man(lot.old)}</td>
    <td class="num">${signed(lot.delta)}</td></tr>`).join('');
  return `<section class="panel scenario"><div class="section-head"><div><h2>共用排水の配賦を比較</h2>
    <p>この工事の配賦先だけを変えた場合の補修反映後の採算 · 税抜万円</p></div>
    <a class="btn" href="#costs/${projectId}/${scenario.costId}">工事・根拠を見る</a></div>
    <div class="table-wrap"><table><caption class="sr-only">採用候補と従来ルール想定の比較</caption><thead><tr><th>集計範囲</th>
      <th class="num"><span class="th-main">採用候補</span><small>${esc(scenario.label)}</small></th><th class="num"><span class="th-main">従来ルール想定（未採用）</span><small>${esc(scenario.oldLabel)}</small></th>
      <th class="num">差額（候補 − 従来）</th></tr></thead><tbody>${rows}</tbody></table></div>
    <details class="confirm-sheet"><summary>配賦ルールの変更確認表</summary><div class="confirm-body">
      <dl class="facts"><div><dt>変更理由</dt><dd>${esc(scenario.reason)}</dd></div>
      <div><dt>管理試算の適用開始期</dt><dd>${periodText(scenario.managementPeriod)} · ${esc(scenario.effectiveFrom)}</dd></div></dl>
      <div class="table-wrap"><table class="compact"><caption class="sr-only">区画・年度別の配賦差額</caption>
      <thead><tr><th>影響する区画</th><th>現在の進捗</th><th>売上計上の管理年</th><th class="num">候補の配賦額</th><th class="num">従来の配賦額</th><th class="num">配賦差額</th></tr></thead><tbody>${lots}</tbody></table></div>
      <p class="table-note">売上計上年は既存の記録。会計上の適用開始期と処理方法は経理・税理士の確認事項です。</p></div></details></section>`;
}

function trialResults(trial) {
  const { landTotalLabel } = index.catalog;
  const difference = ({ allPlan, benefitPlan }) => allPlan && benefitPlan ? signed(benefitPlan.net - allPlan.net) : '—';
  const groupRows = trial.groups.map(row => `<tr><th scope="row">${esc(row.id === 'all' ? landTotalLabel : row.name)}<small>${row.count}区画</small></th>
    <td class="num net">${man(row.allPlan?.net)}<small>${percent(row.allPlan?.netRate)}</small></td>
    <td class="num net">${man(row.benefitPlan?.net)}<small>${percent(row.benefitPlan?.netRate)}</small></td>
    <td class="num">${difference(row)}</td></tr>`).join('');
  const unitRows = trial.lots.map(row => `<tr><th scope="row">${esc(row.name)}<small>${money.format(row.areaHundredths / 100)}㎡</small></th>
    <td>${statusMark(row.status)}${row.beneficiary ? ' ' + badge('受益', 'blue') : ''}</td>
    <td class="num">${man(row.allAllocation)}</td><td class="num">${man(row.benefitAllocation)}</td>
    <td class="num net">${man(row.allPlan.net)}</td><td class="num net">${man(row.benefitPlan.net)}</td>
    <td class="num">${difference(row)}</td></tr>`).join('');
  const source = trial.source ? `${trial.source.title}（承認版 v${trial.source.version}）の共通分` : '手入力の追加費用';
  return `<h3>試算結果</h3>
    <p class="small muted">${esc(source)} ${man(trial.amount)}万円を面積で配賦 · 判定日 ${esc(trial.date)} · 税抜万円</p>
    <div class="table-wrap"><table class="compact"><caption class="sr-only">${esc(landTotalLabel)}・引渡し状況別の試算結果</caption>
      <thead><tr><th>集計範囲</th><th class="num">A 全区画の採算</th><th class="num">B 受益${trial.beneficiaryCount}区画の採算</th>
      <th class="num">採算差（B − A）</th></tr></thead><tbody>${groupRows}</tbody></table></div>
    <p class="small muted">採算は補修・保証反映後。集計区分は判定日時点の引渡し状況です。</p>
    <h3>区画別の配賦額と採算</h3>
    <div class="table-wrap"><table class="compact"><caption class="sr-only">区画別の配賦・採算試算結果</caption><thead><tr>
      <th>区画</th><th>判定日時点の進捗</th><th class="num">A 配賦額</th><th class="num">B 配賦額</th>
      <th class="num">A 採算</th><th class="num">B 採算</th><th class="num">採算差（B − A）</th>
    </tr></thead><tbody>${unitRows}</tbody></table></div>`;
}

function setupTrialSave(results, project, trial, parameters, draft) {
  results.insertAdjacentHTML('beforeend', `<form class="trial-save">
    <h3>結果を保存</h3>
    <div class="fields">
      ${field('試算名', 'name', draft.name, { placeholder: '例 舗装費の配賦比較', required: true, maxLength: 80 })}
      ${trial.source ? '' : field('対象費用名', 'costName', draft.costName, { placeholder: '例 共用通路の舗装費', required: true, maxLength: 80 })}
    </div>
    ${textarea('受益区画を選んだ理由', 'reason', draft.reason, { required: true, maxLength: 1000 })}
    ${formError()}<div class="form-actions"><button class="btn primary" type="submit">この試算を保存</button></div>
  </form>`);
  const form = results.querySelector('.trial-save');
  const id = crypto.randomUUID();
  form.addEventListener('input', event => { draft[event.target.name] = event.target.value; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    submit(form, `/api/projects/${project.id}/allocation-trials`, { ...fields, id, previewKey: trial.previewKey, parameters }, saved => {
      if (page === 'report' && projectId === project.id) showSavedTrial(project, saved);
    });
  });
}

function showSavedTrial(project, saved) {
  const source = saved.snapshot.source;
  const csv = `/api/projects/${project.id}/allocation-trials/${saved.id}/review.csv`;
  openDialog(saved.name, `${project.name} · 保存日時 ${time(saved.savedAt)}`, `
    <div class="actions">${csvLink(csv, '試算の確認用CSV')}</div>
    <dl class="facts saved-trial-facts">
      <div><dt>対象費用</dt><dd>${esc(saved.costName)}${source ? `<br><span class="small muted">${esc(source.costId)} · 承認版 v${source.version}</span>` : ''}</dd></div>
      <div><dt>受益区画を選んだ理由</dt><dd class="trial-reason">${esc(saved.reason)}</dd></div>
    </dl>
    ${trialResults(saved.snapshot)}
    <div class="form-actions"><button class="btn" data-back-trial-history>保存した試算に戻る</button>
    <button class="btn" data-dismiss>閉じる</button></div>`, true);
  dialog.scrollTop = 0;
  dialog.querySelector('[data-back-trial-history]').addEventListener('click', () => showTrialHistory(project));
}

async function showTrialHistory(project) {
  const path = `/api/projects/${project.id}/allocation-trials`;
  openDialog('保存した試算', project.name, '<div data-history-list><p class="muted">読み込み中…</p></div>', true);
  dialog.scrollTop = 0;
  const container = dialog.querySelector('[data-history-list]');
  try {
    const items = await api(path);
    if (!dialog.open || !container.isConnected) return;
    if (!items.length) {
      container.innerHTML = '<p class="muted">保存した試算はありません。</p>';
      return;
    }
    const rows = items.map(trial => `<tr><th scope="row"><button class="link-button cost-name" data-saved-trial="${trial.id}">${esc(trial.name)}</button></th>
      <td>${esc(trial.costName)}</td><td class="num">${man(trial.amount)}</td>
      <td>${esc(trial.date)}</td><td>${time(trial.savedAt)}</td></tr>`).join('');
    container.innerHTML = `<div class="table-wrap"><table class="compact trial-list"><caption class="sr-only">案件の保存済み試算</caption>
      <thead><tr><th>試算名</th><th>対象費用</th><th class="num">税抜万円</th><th>判定日</th><th>保存日時</th></tr></thead>
      <tbody>${rows}</tbody></table></div><p class="error" role="alert" hidden></p>`;
    container.addEventListener('click', async event => {
      const button = event.target.closest('[data-saved-trial]');
      if (!button) return;
      const error = container.querySelector('[role=alert]');
      const buttons = [...container.querySelectorAll('button')];
      error.hidden = true;
      buttons.forEach(item => { item.disabled = true; });
      try {
        const saved = await api(`${path}/${button.dataset.savedTrial}`);
        if (dialog.open && container.isConnected) showSavedTrial(project, saved);
      } catch (failure) {
        error.textContent = failure.message;
        error.hidden = false;
      } finally {
        buttons.forEach(item => { item.disabled = false; });
      }
    });
  } catch (failure) {
    container.innerHTML = `<p class="error" role="alert">${esc(failure.message)}</p>`;
  }
}

function showAllocationTrial() {
  const { project, costs } = view;
  const reusable = costs.map(cost => {
    const rows = cost.approved?.rows.filter(row => row.kind === 'extraCost' && row.basis !== 'direct');
    if (!rows?.length) return null;
    return {
      id: cost.id, title: cost.approved.data.title, date: cost.approved.data.date,
      amount: rows.reduce((sum, row) => sum + row.amount, 0),
    };
  }).filter(Boolean);
  const figures = { type: 'number', min: 1, max: 1_000_000_000_000, required: true };
  const lotChoices = project.lots.map(lot => `
    <label class="trial-choice"><input type="checkbox" name="beneficiary" value="${lot.id}">
      <span>${esc(lot.name)} <small>${money.format(lot.areaHundredths / 100)}㎡</small></span><small data-delivered hidden>引渡し済み</small></label>`).join('');
  openDialog('配賦を試算', project.name, `
    <form id="trial-form">
      ${reusable.length ? select('費用の指定', 'source', { manual: '試算用の追加費用を手入力', approved: '承認済み工事の共通分を使う' }, 'manual') : ''}
      <fieldset data-manual><legend>手入力の追加費用</legend><div class="fields">
        ${field('追加費用（税抜円）', 'amount', '', figures)}
        ${field('受益区画の判定日', 'date', today(), { type: 'date', required: true })}
      </div></fieldset>
      ${reusable.length ? `<div data-approved hidden>
        ${select('承認済み工事', 'costId', Object.fromEntries(reusable.map(cost => [cost.id, cost.title + ' · ' + cost.id])), reusable[0].id)}
        <p class="small muted" data-cost-info></p></div>` : ''}
      <p class="small muted">両案とも面積で配賦します。手入力の費用は最新見込みに加算し、承認済み工事を使う場合はその共通分だけを試算内で差し替えます。</p>
      <fieldset class="trial-lots"><legend>B案で受益する区画</legend>
        <p class="small muted">判定日に引渡し前の区画から選んでください。A案には全区画が含まれます。</p>
        <div class="trial-choices">${lotChoices}</div>
        <p class="small muted" data-no-beneficiaries hidden>判定日時点で引渡し前の区画がありません。</p>
      </fieldset>
      ${formError()}<div class="form-actions"><button class="btn" type="button" data-dismiss>閉じる</button>
        <button class="btn primary" type="submit">2案を比較</button></div>
    </form><section class="trial-results" data-trial-results tabindex="-1" hidden></section>`, true);

  const form = $('#trial-form');
  const error = form.querySelector('[data-form-error]');
  const results = dialog.querySelector('[data-trial-results]');
  const run = form.querySelector('[type=submit]');
  const manualFields = form.querySelector('[data-manual]');
  const approvedFields = form.querySelector('[data-approved]');
  const choices = [...form.querySelectorAll('[name=beneficiary]')];
  const source = () => form.elements.source?.value ?? 'manual';
  const costChoice = () => reusable.find(cost => cost.id === form.elements.costId?.value);
  const saveDraft = { name: '', costName: '', reason: '' };
  let running = false;
  const configure = () => {
    const approved = source() === 'approved';
    const cost = costChoice();
    const date = approved ? cost?.date : form.elements.date.value;
    manualFields.hidden = manualFields.disabled = approved;
    if (approvedFields) {
      approvedFields.hidden = !approved;
      approvedFields.querySelector('[data-cost-info]').textContent = cost ? `共通分 ${yen(cost.amount)} · 判定日 ${cost.date}（費用日）` : '';
    }
    choices.forEach((choice, index) => {
      const handover = project.lots[index].handover?.date;
      const delivered = Boolean(date && handover && handover <= date);
      choice.disabled = delivered;
      if (delivered) choice.checked = false;
      choice.closest('label').querySelector('[data-delivered]').hidden = !delivered;
    });
    const hasRemaining = choices.some(choice => !choice.disabled);
    form.querySelector('[data-no-beneficiaries]').hidden = hasRemaining;
    run.disabled = running || !hasRemaining;
  };
  configure();
  form.addEventListener('input', () => {
    configure();
    results.hidden = error.hidden = true;
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = new FormData(form);
    running = true;
    configure();
    results.hidden = error.hidden = true;
    const snapshot = JSON.stringify([...fields]);
    try {
      const parameters = {
        source: source(), amount: Number(fields.get('amount')), date: fields.get('date'),
        costId: fields.get('costId'), beneficiaryIds: fields.getAll('beneficiary'),
      };
      const trial = await api(`/api/projects/${project.id}/allocation-preview`, parameters);
      if (!dialog.open || !form.isConnected || snapshot !== JSON.stringify([...new FormData(form)])) return;
      results.innerHTML = trialResults(trial);
      setupTrialSave(results, project, trial, parameters, saveDraft);
      results.hidden = false;
      results.focus();
    } catch (failure) {
      if (dialog.open && form.isConnected && snapshot === JSON.stringify([...new FormData(form)])) {
        error.textContent = failure.message;
        error.hidden = false;
        error.scrollIntoView({ block: 'nearest' });
      }
    } finally {
      running = false;
      configure();
    }
  });
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3500);
}

function openDialog(title, summary, content, wide = false) {
  dialog.classList.toggle('wide', wide);
  dialog.innerHTML = `<div class="dialog-head"><div><h2 id="dialog-title">${esc(title)}</h2><p>${esc(summary)}</p></div>
    <button class="icon-btn" data-dismiss aria-label="閉じる">×</button></div><div class="dialog-body">${content}</div>`;
  if (!dialog.open) dialog.showModal();
}

function options(values, active, prompt = '選択してください') {
  return `<option value="">${esc(prompt)}</option>` + Object.entries(values).map(([key, value]) =>
    `<option value="${esc(key)}" ${active === key ? 'selected' : ''}>${esc(value)}</option>`).join('');
}

function field(label, name, value = '', { type = 'text', placeholder = '', required = false, min = 0, max, step = 1, maxLength } = {}) {
  const number = type === 'number' ? ` min="${min}" step="${step}"${max === undefined ? '' : ` max="${max}"`}` : '';
  const length = maxLength === undefined ? '' : ` maxlength="${maxLength}"`;
  return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"${number}${length}${required ? ' required' : ''}></label>`;
}

function textarea(label, name, value = '', { required = false, maxLength } = {}) {
  const length = maxLength === undefined ? '' : ` maxlength="${maxLength}"`;
  return `<label class="field"><span>${label}</span><textarea name="${name}" rows="2"${length}${required ? ' required' : ''}>${esc(value)}</textarea></label>`;
}

function select(label, name, choices, active, prompt) {
  return `<label class="field"><span>${label}</span><select name="${name}">${options(choices, active, prompt)}</select></label>`;
}

function formError() {
  return '<p class="error" role="alert" data-form-error hidden></p>';
}

function showProjectRegistration() {
  openDialog('案件を登録', '架空の案件名を入力してください。', `
    <form id="project-form">
      ${field('案件名', 'name', '', { placeholder: '例 ひばり台分譲地', required: true, maxLength: 80 })}
      ${select('案件種別', 'type', index.catalog.projectTypes, 'land')}
      ${formError()}
      <div class="form-actions"><button type="button" class="btn" data-dismiss>取り消す</button>
      <button class="btn primary" type="submit">案件を登録</button></div>
    </form>`);
  const form = $('#project-form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(form, '/api/projects', Object.fromEntries(new FormData(form)), project => {
      const card = document.getElementById('project-' + project.id);
      card?.scrollIntoView({ block: 'start' });
      card?.querySelector('[data-new-unit]')?.focus({ preventScroll: true });
    });
  });
}

function showUnitRegistration(project) {
  const label = unitLabel(project);
  const moneyInput = { type: 'number', max: 1_000_000_000_000, required: true };
  openDialog(`${label}を登録`, project.name, `
    <form id="unit-form"><div class="fields">
      ${field(`${label}名`, 'name', '', { placeholder: label === '区画' ? '例 1号地' : '例 A棟', required: true, maxLength: 80 })}
      ${field('面積（㎡）', 'area', '', { type: 'number', min: 0.01, max: 1_000_000, step: 0.01, required: true })}
      ${field('予定売価（税抜円）', 'plannedRevenue', '', moneyInput)}
      ${field('当初予算（税抜円）', 'budget', '', moneyInput)}
      </div>${formError()}
      <div class="form-actions"><button type="button" class="btn" data-dismiss>取り消す</button>
      <button class="btn primary" type="submit">${label}を登録</button></div>
    </form>`);
  const form = $('#unit-form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = form.elements;
    submit(form, '/api/units', {
      projectId: project.id, name: fields.name.value, areaHundredths: Math.round(fields.area.valueAsNumber * 100),
      plannedRevenue: fields.plannedRevenue.valueAsNumber, budget: fields.budget.valueAsNumber,
    }, lot => document.getElementById(`unit-${project.id}-${lot.id}`)?.focus());
  });
}

function today() {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
  const open = index.periods.filter(period => !period.closedAt);
  return open.some(period => date.startsWith(period.id)) ? date : open.length ? open[0].id + '-01-01' : '';
}

function showCost(cost, revision) {
  const historical = revision ? cost.history.find(entry => entry.version === revision) : null;
  const approved = historical?.action === 'approve' ? historical : cost.approved;
  const data = historical?.data ?? approved?.data ?? cost.draft;
  const allocation = historical ? historical.rows : approved?.rows;
  const { categories, origins, stages, bases } = index.catalog;
  const invoices = data.invoices ?? (data.documents.invoice ? [data.documents.invoice] : []);
  const documents = [['quote', data.documents.quote], ['order', data.documents.order], ...invoices.map(doc => ['invoice', doc])];
  const docs = documents.filter(([, doc]) => doc).map(([stage, doc]) => {
    return `<tr><th scope="row">${stages[stage]}</th>
      <td>${esc(doc.reference || '未入力')}</td><td>${esc(doc.date || '—')}</td><td class="num">${yen(doc.amount)}</td></tr>`;
  }).join('');
  const rows = allocation?.map(row => {
    const lot = view.project.lots.find(item => item.id === row.lotId);
    const ratio = row.basis === 'area' ? `${money.format(row.numerator / 100)} / ${money.format(row.denominator / 100)} ㎡` :
      `${money.format(row.numerator)} / ${money.format(row.denominator)}${row.basis === 'price' ? ' 円' : ''}`;
    return `<tr><th scope="row">${esc(lot.name)}</th><td>${bases[row.basis]}</td><td class="num">${ratio}</td>
      <td class="num">${yen(row.kind === 'extraCost' ? row.amount : 0)}</td><td class="num">${yen(row.kind === 'repair' ? row.amount : 0)}</td>
      ${view.project.type === 'custom' ? `<td class="num">${yen(row.revenue)}</td>` : ''}</tr>`;
  }).join('');
  const fact = (title, value) => `<div><dt>${esc(title)}</dt><dd>${esc(value || '未入力')}</dd></div>`;
  const history = cost.history.slice().reverse().map(entry => `<li>
    <button class="link-button" data-history="${entry.version}">v${entry.version} ${entry.action === 'approve' ? '承認' : '要確認で保存'}</button>
    <span>${time(entry.at)} · ${esc(entry.actor || '記録者未入力')}</span><p>${esc(entry.note)}</p></li>`).join('');
  const approvedTotal = allocation?.reduce((sum, row) => sum + row.amount, 0);
  const affectedDates = cost.history.flatMap(entry => [entry.data.date,
    ...Object.values(entry.data.documents).map(doc => doc.date), ...(entry.data.invoices ?? []).map(doc => doc.date)]);
  const locked = view.periods.some(period => period.closedAt && affectedDates.some(date => date.startsWith(period.id)));
  const issues = cost.issues.map(issue => `<li>${esc(issue)}</li>`).join('');
  const custom = view.project.type === 'custom';
  const customLotId = data.unitId ?? allocation?.[0]?.lotId ?? view.project.lots[0]?.id;
  const customLotName = view.project.lots.find(lot => lot.id === customLotId)?.name;
  const amounts = historical ? historical.amounts : approved?.amounts ?? cost.draftAmounts;
  openDialog(data.title || '工事名未入力', `${cost.id} · ${historical ? '履歴 v' + revision : approved ? '承認版 v' + approved.version : '要確認'}`,
    `${!historical && cost.draft ? `<div class="callout amber"><strong>${approved ? '改訂版が要確認' : '要確認'}</strong>
      ${issues ? `<ul>${issues}</ul>` : '<p>承認者による確認を待っています。</p>'}</div>` : ''}
    <dl class="facts">${fact('配賦区分', categories[data.category])}${fact('発生経緯', origins[data.origin])}
      ${fact('費用日', data.date)}${fact('判断者', data.judge)}${fact('工事目的', data.purpose)}${fact('配賦理由', data.reason)}
      ${fact('図面・関連証憑', data.evidence)}${fact('承認', allocation?.length ? `${approved.actor} · ${time(approved.at)}` : '承認待ち')}
      ${custom ? fact('対象棟', customLotName) + fact('施主との変更契約', data.changeReference || (data.changeRevenue === 0 ? '請求なし' : '')) : ''}</dl>
    <h3>見積・発注・請求</h3><div class="table-wrap"><table class="compact"><thead><tr><th>段階</th><th>参照番号</th><th>日付</th><th class="num">金額（税抜）</th></tr></thead>
      <tbody>${docs || '<tr><td colspan="4">証憑未入力</td></tr>'}</tbody></table></div>
    ${amounts ? `<dl class="facts" aria-label="発注・請求の集計">
      ${fact('発注額', yen(amounts.ordered))}${fact('請求済み', yen(amounts.billed))}
      ${fact('発注残', yen(amounts.outstanding))}${fact('着地見込み（工事総額）', yen(amounts.forecast))}</dl>` : ''}
    ${amounts?.legacyPartial ? '<p class="small muted">この旧版は当時の承認額を表示しています。分割請求として改訂すると発注残を計算します。</p>' : ''}
    ${data.origin === 'original' ? `<p class="table-note">当初予算の内訳 ${yen(data.includedBudget)} を工事の着地見込みから控除します。</p>` : ''}
    ${rows ? `<h3>配賦明細 <span class="small muted">合計 ${yen(approvedTotal)}</span></h3><div class="table-wrap"><table class="compact">
      <thead><tr><th>対象</th><th>基準</th><th class="num">分子 / 分母</th><th class="num">追加原価</th><th class="num">補修・保証</th>${custom ? '<th class="num">変更契約売上</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    <details class="history"><summary>承認・変更履歴（${cost.history.length}件）</summary><ol>${history}</ol></details>
    <div class="form-actions">${locked ? '<span class="muted">締め済みの記録を含む費用IDです。</span>' : ''}
      ${historical ? '<button class="btn" data-latest>現在の費用を表示</button>' : ''}
      ${!historical && !locked ? '<button class="btn primary" data-edit-cost>' + (cost.draft ? '編集・承認する' : '改訂する') + '</button>' : ''}
      <button class="btn" data-dismiss>閉じる</button></div>`, true);
  dialog.querySelectorAll('[data-history]').forEach(button => button.addEventListener('click', () => showCost(cost, Number(button.dataset.history))));
  dialog.querySelector('[data-latest]')?.addEventListener('click', () => showCost(cost));
  dialog.querySelector('[data-edit-cost]')?.addEventListener('click', () => editCost(cost));
}

function invoiceInputs(doc, index) {
  return `<div class="invoice-entry" data-invoice="${index}">
    <div class="fields three">${field('請求書番号', `invoice-${index}-ref`, doc?.reference)}
      ${field('日付', `invoice-${index}-date`, doc?.date, { type: 'date' })}
      ${field('金額（税抜円）', `invoice-${index}-amount`, doc?.amount, { type: 'number' })}</div>
    <button class="link-button" type="button" data-remove-invoice aria-label="請求明細${index + 1}を取り除く">明細を外す</button>
  </div>`;
}

function editCost(cost) {
  const data = cost?.draft ?? cost?.approved?.data ?? { documents: {}, direct: [], targets: [] };
  const { categories, origins, stages, bases } = index.catalog;
  const custom = view.project.type === 'custom';
  const units = view.project.lots;
  const currentUnit = data.unitId ?? (cost || units.length === 1 ? units[0].id : '');
  const lotInputs = view.project.lots.map(lot => {
    const direct = data.direct.find(row => row.lotId === lot.id);
    const target = data.targets.find(row => row.lotId === lot.id);
    return `<tr><th scope="row">${esc(lot.name)}</th><td>${money.format(lot.areaHundredths / 100)}</td>
      <td><input aria-label="${esc(lot.name)}の直接額" name="direct-${lot.id}" type="number" min="0" step="1" value="${esc(direct?.amount)}"></td>
      <td data-shared><input aria-label="${esc(lot.name)}を共通分の対象にする" name="target-${lot.id}" type="checkbox" ${target ? 'checked' : ''}></td>
      <td data-ratio><input aria-label="${esc(lot.name)}の比率点" name="weight-${lot.id}" type="number" min="1" step="1" value="${esc(target?.weight)}"></td></tr>`;
  }).join('');
  const invoices = data.invoices ?? (data.documents.invoice ? [data.documents.invoice] : []);
  const initialInvoices = invoices.length ? invoices : [null];
  const documentInputs = ['quote', 'order'].map(key => {
    const doc = data.documents[key];
    return `<fieldset><legend>${stages[key]}</legend><div class="fields three">
      ${field('参照番号', key + '-ref', doc?.reference, { placeholder: '例 O-W01' })}
      ${field('日付', key + '-date', doc?.date, { type: 'date' })}
      ${field('金額（税抜円）', key + '-amount', doc?.amount, { type: 'number' })}</div></fieldset>`;
  }).join('');
  openDialog(cost ? '費用の編集・承認' : '費用を登録', cost?.id ?? view.project.name,
    `<form id="cost-form" novalidate><div class="fields">
      ${field('工事名', 'title', data.title)}${field('費用日', 'date', data.date ?? today(), { type: 'date' })}
      ${custom ? select('対象棟', 'unitId', Object.fromEntries(units.map(lot => [lot.id, lot.name])), currentUnit) :
        select('配賦区分', 'category', Object.fromEntries(Object.entries(categories).filter(([key]) => key !== 'change')), data.category ?? 'pending')}
      ${select('工事の発生経緯', 'origin', origins, data.origin ?? 'new')}
      <div data-included>${field('当初予算の内訳（税抜円）', 'includedBudget', data.includedBudget, { type: 'number' })}</div>
      ${field('判断者', 'judge', data.judge)}
      ${custom ? field('変更契約売上（税抜円。請求なしは0）', 'changeRevenue', data.changeRevenue, { type: 'number' }) + field('施主変更契約の参照', 'changeReference', data.changeReference) : ''}
      </div>
      ${textarea('工事目的', 'purpose', data.purpose)}${textarea('配賦理由', 'reason', data.reason)}${field('図面・関連証憑の参照', 'evidence', data.evidence)}
      <h3>見積・発注・請求</h3><p class="muted small">分割請求は同じ費用IDに1枚ずつ追加します。発注済みの場合、着地見込みは請求済み額と発注残の合計です。</p>
      ${documentInputs}
      <fieldset><legend>請求</legend><div data-invoice-list>${initialInvoices.map(invoiceInputs).join('')}</div>
        <button class="btn" type="button" data-add-invoice>＋ 請求明細を追加</button></fieldset>
      ${custom ? '' : `<section data-allocation><h3>配賦対象</h3><p class="small muted">直接額を先に控除します。残った共通分の対象にチェックを入れてください。減額時の直接額は絶対額を入力します。</p>
      <div data-shared>${select('共通分の配賦基準', 'basis', { area: bases.area, price: bases.price, ratio: bases.ratio }, data.basis)}</div>
      <div class="table-wrap"><table class="compact allocation"><thead><tr><th>区画</th><th>面積（㎡）</th><th>直接額（円）</th><th data-shared>共通分の対象</th><th data-ratio>比率点</th></tr></thead>
      <tbody>${lotInputs}</tbody></table></div></section>`}
      <h3>承認・変更の記録</h3><div class="fields">${field('記録者 / 承認者', 'actor')}${field('変更・承認理由', 'note', '', { placeholder: cost ? '変更・承認時は入力必須' : '例 受益範囲を確認' })}</div>
      ${formError()}<div class="form-actions"><button type="button" class="btn" data-dismiss>取り消す</button>
      <button class="btn" type="submit" name="action" value="draft">要確認で保存</button>
      <button class="btn primary" type="submit" name="action" value="approve">承認して記録</button></div></form>`, true);
  const form = $('#cost-form');
  const invoiceList = form.querySelector('[data-invoice-list]');
  let nextInvoice = initialInvoices.length;
  form.querySelector('[data-add-invoice]').addEventListener('click', () => {
    invoiceList.insertAdjacentHTML('beforeend', invoiceInputs(null, nextInvoice++));
    invoiceList.lastElementChild.querySelector('input').focus();
  });
  invoiceList.addEventListener('click', event => {
    const button = event.target.closest('[data-remove-invoice]');
    if (button) button.closest('[data-invoice]').remove();
  });
  const configure = () => {
    const category = form.elements.category?.value;
    const shared = category === 'benefit' || category === 'common';
    form.querySelector('[data-included]').hidden = form.elements.origin.value !== 'original';
    form.querySelectorAll('[data-shared]').forEach(item => { item.hidden = !shared; });
    form.querySelectorAll('[data-ratio]').forEach(item => { item.hidden = !shared || form.elements.basis.value !== 'ratio'; });
  };
  configure();
  form.addEventListener('change', configure);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = new FormData(form);
    const value = name => fields.get(name);
    const number = name => value(name)?.trim() ? Number(value(name)) : null;
    const documents = {};
    const readDocument = prefix => ({ reference: value(prefix + '-ref'), date: value(prefix + '-date'), amount: number(prefix + '-amount') });
    const entered = doc => doc.reference || doc.date || doc.amount !== null;
    for (const stage of ['quote', 'order']) {
      const doc = readDocument(stage);
      if (entered(doc)) documents[stage] = doc;
    }
    const invoices = [...invoiceList.querySelectorAll('[data-invoice]')].map(row => readDocument('invoice-' + row.dataset.invoice)).filter(entered);
    const shared = ['benefit', 'common', 'pending'].includes(value('category'));
    const direct = custom ? [] : view.project.lots.filter(lot => number('direct-' + lot.id) !== null).map(lot => ({
      lotId: lot.id, amount: number('direct-' + lot.id),
    }));
    const targets = shared ? view.project.lots.filter(lot => value('target-' + lot.id)).map(lot => ({
      lotId: lot.id, weight: number('weight-' + lot.id),
    })) : [];
    submit(form, '/api/costs', {
      id: cost?.id, version: cost?.version, projectId, action: event.submitter?.value ?? 'draft',
      actor: value('actor'), note: value('note'),
      data: { documents, invoices, direct, targets, title: value('title'), date: value('date'), category: value('category'), unitId: value('unitId'),
        origin: value('origin'), judge: value('judge'), purpose: value('purpose'), evidence: value('evidence'), reason: value('reason'),
        basis: value('basis'), includedBudget: number('includedBudget'), changeRevenue: number('changeRevenue'), changeReference: value('changeReference') },
    });
  });
}

function showInvoiceReconciliation() {
  const project = view.project;
  const path = `/api/projects/${project.id}/invoice-reconciliation`;
  openDialog('請求CSVを照合', project.name, `
    <form id="reconciliation-form">
      <label class="field"><span>既存の原価台帳CSV</span><input name="ledger" type="file" accept=".csv,text/csv" required></label>
      <p class="small muted">UTF-8のCSVを選びます。この案件の請求書を番号ごとに1行にまとめてください。
        <a href="./sample-ledger.csv" download>青葉台の架空CSV</a></p>
      <p class="small muted" data-csv-status role="status"></p>
      <div class="fields" data-csv-mapping hidden>
        <label class="field"><span>請求書番号の列</span><select name="reference" required></select><small data-reference-example></small></label>
        <label class="field"><span>税抜請求額の列</span><select name="amount" required></select><small data-amount-example></small></label>
      </div>
      ${formError()}<div class="form-actions"><button type="button" class="btn" data-dismiss>閉じる</button>
        <button type="submit" class="btn primary" disabled>照合する</button></div>
    </form><section data-invoice-results hidden></section>`, true);
  const form = $('#reconciliation-form');
  const error = form.querySelector('[data-form-error]');
  const results = dialog.querySelector('[data-invoice-results]');
  const button = form.querySelector('[type=submit]');
  const selectReference = form.elements.reference;
  const selectAmount = form.elements.amount;
  const mapping = form.querySelector('[data-csv-mapping]');
  const status = form.querySelector('[data-csv-status]');
  let loaded = null;
  let revision = 0;
  let matching = false;
  let csvUrl = null;
  const clear = () => {
    if (csvUrl) URL.revokeObjectURL(csvUrl);
    csvUrl = null;
    results.hidden = error.hidden = true;
  };
  dialog.addEventListener('close', clear, { once: true });
  const updateSelection = () => {
    const reference = selectReference.value;
    const amount = selectAmount.value;
    const duplicate = reference !== '' && reference === amount;
    const example = value => {
      const samples = value === '' ? [] : loaded?.columns[Number(value)]?.samples ?? [];
      return samples.length ? '例 ' + samples.join(' ／ ') : '';
    };
    form.querySelector('[data-reference-example]').textContent = example(reference);
    form.querySelector('[data-amount-example]').textContent = example(amount);
    if (loaded) status.textContent = duplicate ? '請求書番号と税抜請求額には別々の列を選んでください。' : `${loaded.rowCount}件の明細を読み込みました。`;
    button.disabled = !loaded || matching || reference === '' || amount === '' || duplicate;
  };
  const isCurrent = current => dialog.open && form.isConnected && current === revision;
  const showError = failure => {
    error.textContent = failure.message;
    error.hidden = false;
  };
  mapping.addEventListener('change', () => {
    revision += 1;
    clear();
    updateSelection();
  });
  form.elements.ledger.addEventListener('change', async () => {
    const current = ++revision;
    clear();
    loaded = null;
    mapping.hidden = button.disabled = true;
    const file = form.elements.ledger.files[0];
    status.textContent = file ? 'CSVの列を読み込み中…' : '';
    if (!file) return;
    try {
      const csv = await file.text();
      const info = await api(path + '/columns', { csv });
      if (!isCurrent(current)) return;
      loaded = { ...info, csv };
      const choices = Object.fromEntries(info.columns.map(column => [column.index, `${column.index + 1}列目｜${column.name || '見出しなし'}`]));
      selectReference.innerHTML = options(choices, String(info.suggested.reference), '列を選択');
      selectAmount.innerHTML = options(choices, String(info.suggested.amount), '列を選択');
      mapping.hidden = false;
      updateSelection();
    } catch (failure) {
      if (!isCurrent(current)) return;
      status.textContent = '';
      showError(failure);
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!loaded || button.disabled) return;
    clear();
    const current = revision;
    matching = button.disabled = true;
    try {
      const columns = { reference: Number(selectReference.value), amount: Number(selectAmount.value) };
      const result = await api(path, { csv: loaded.csv, columns });
      if (!isCurrent(current)) return;
      csvUrl = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
      const rows = result.rows.map(row => `<tr><th scope="row">${esc(row.reference)}<small>${esc(row.title)}</small></th><td>${esc(row.result)}</td>
        <td class="num">${yen(row.ledgerAmount)}</td><td class="num">${yen(row.externalAmount)}</td><td class="num">${yen(row.difference)}</td></tr>`).join('');
      results.innerHTML = `<h3>照合結果</h3><div class="badges">${Object.entries(result.counts).map(([name, count]) => badge(`${name} ${count}件`, name === '一致' ? 'teal' : 'neutral')).join('')}</div>
        <div class="table-wrap"><table class="compact"><caption class="sr-only">請求書ごとの照合結果</caption>
        <thead><tr><th>請求書番号</th><th>結果</th><th class="num">当台帳</th><th class="num">既存CSV</th><th class="num">差額（既存 − 当台帳）</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5">照合する請求書がありません。</td></tr>'}</tbody></table></div>
        <div class="form-actions"><a class="btn" href="${csvUrl}" download="housing-cost-invoice-reconciliation-${project.id}.csv">↓ 照合結果CSV</a></div>`;
      results.hidden = false;
    } catch (failure) {
      if (isCurrent(current)) showError(failure);
    } finally {
      matching = false;
      updateSelection();
    }
  });
}

function showEvents(project, lot) {
  const events = { contract: '契約', handover: '引渡し', posting: '売上計上' };
  const choices = Object.fromEntries(Object.entries(events).filter(([event]) => !lot[event] && (event === 'contract' || lot.contract)));
  const history = Object.entries(events).map(([key, name]) => {
    const record = lot[key];
    return `<div><dt>${name}</dt><dd>${record ? `${record.date} · ${esc(record.actor)}${record.snapshot ? ' · 固定粗利 ' + yen(record.snapshot.gross) : ''}` : '未記録'}</dd></div>`;
  }).join('');
  openDialog(lot.name + 'の取引記録', project.name, `<dl class="facts">${history}</dl>
    ${lot.period?.closedAt ? '<p class="callout">この区画の売上計上は締め済みです。</p>' : Object.keys(choices).length ? `
    <form id="event-form"><div class="fields">${select('記録の種類', 'event', choices, Object.keys(choices)[0])}
    ${field('日付', 'date', today(), { type: 'date', required: true })}
    <div data-revenue>${field('契約売価（税抜円）', 'revenue', lot.plannedRevenue, { type: 'number' })}</div>
    ${field('記録者', 'actor', '', { required: true })}</div>
    <p class="small muted">契約・引渡しの保存時に、その時点の採算を固定します。</p>
    ${formError()}<div class="form-actions"><button type="button" class="btn" data-dismiss>取り消す</button><button class="btn primary" type="submit">記録を保存</button></div></form>` : ''}
    `);
  const form = $('#event-form');
  if (!form) return;
  const configure = () => { form.querySelector('[data-revenue]').hidden = form.elements.event.value !== 'contract'; };
  configure();
  form.addEventListener('change', configure);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = new FormData(form);
    submit(form, '/api/unit-events', {
      projectId: project.id, lotId: lot.id, version: lot.version, event: fields.get('event'),
      date: fields.get('date'), actor: fields.get('actor'), revenue: fields.get('revenue') ? Number(fields.get('revenue')) : null,
    });
  });
}

function showClosePeriod(periodId) {
  openDialog(`${periodText(periodId)}の管理年度を締める`, '全案件共通の締め', `
    <p class="callout amber">締めた年度の記録は変更できなくなります。この操作は元に戻せません。</p>
    <form id="close-form">${field('締めの記録者', 'actor', '', { required: true })}
    ${formError()}<div class="form-actions"><button type="button" class="btn" data-dismiss>取り消す</button><button class="btn primary" type="submit">この年度を締める</button></div></form>`);
  const form = $('#close-form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(form, '/api/periods/close', { periodId, actor: new FormData(form).get('actor') });
  });
}

async function submit(form, path, payload, afterSave) {
  const errorNode = form.querySelector('[data-form-error]');
  const buttons = [...form.querySelectorAll('button')];
  errorNode.hidden = true;
  buttons.forEach(button => { button.disabled = true; });
  try {
    const result = await api(path, payload);
    dialog.close();
    toast('保存しました');
    if (page === 'costs' && location.hash.split('/').length > 2) {
      history.replaceState(null, '', '#costs/' + projectId);
    }
    await load();
    afterSave?.(result);
  } catch (error) {
    errorNode.hidden = false;
    errorNode.textContent = error.message;
    errorNode.scrollIntoView({ block: 'nearest' });
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

$('#project-select').addEventListener('change', event => { location.hash = `${page}/${event.target.value}`; });
if (demo) document.addEventListener('click', event => {
  const link = event.target.closest('[data-demo-download]');
  if (!link) return;
  event.preventDefault();
  try {
    demo.download(link.dataset.demoDownload);
  } catch (error) {
    toast(error.message);
  }
});
dialog.addEventListener('click', event => {
  if (event.target.closest('[data-dismiss]')) dialog.close();
});
main.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (Object.hasOwn(button.dataset, 'allocationTrial')) showAllocationTrial();
  if (Object.hasOwn(button.dataset, 'openTrialHistory')) showTrialHistory(view.project);
  if (Object.hasOwn(button.dataset, 'newProject')) showProjectRegistration();
  if (button.dataset.newUnit) showUnitRegistration(index.projects.find(project => project.id === button.dataset.newUnit));
  if (button.dataset.group) {
    group = button.dataset.group;
    render();
    main.querySelector(`[data-group="${group}"]`).focus();
  }
  if (Object.hasOwn(button.dataset, 'newCost')) editCost();
  if (Object.hasOwn(button.dataset, 'reconcileInvoices')) showInvoiceReconciliation();
  if (button.dataset.cost) showCost(view.costs.find(cost => cost.id === button.dataset.cost));
  if (button.dataset.event) {
    const [id, lotId] = button.dataset.event.split('/');
    const project = index.projects.find(item => item.id === id);
    showEvents(project, project.lots.find(lot => lot.id === lotId));
  }
  if (button.dataset.closePeriod) showClosePeriod(button.dataset.closePeriod);
});
window.addEventListener('hashchange', () => {
  if (dialog.open) dialog.close();
  window.scrollTo(0, 0);
  load();
});
load();
