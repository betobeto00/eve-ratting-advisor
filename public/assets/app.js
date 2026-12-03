'use strict';

const $ = (id) => document.getElementById(id);
const state = { status: null, data: null, busy: false, sessions: null, nearby: null, tickTimer: null };
let toastTimer = null;

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const fmt = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(0) + 'k';
  return Math.round(v).toString();
};
const isk = (n) => (Number.isFinite(Number(n)) ? fmt(n) + ' ISK' : '—');
const pct = (n) => (Number.isFinite(Number(n)) ? Number(n).toFixed(1) : '—');

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.display = 'none'), 8000);
}

async function api(path, opts = {}) {
  const { timeoutMs = 90_000, ...rest } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(path, { ...rest, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('El servidor no respondió a tiempo', { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function setBusy(on) {
  state.busy = on;
  for (const id of [
    'refreshBtn',
    'logoutBtn',
    'shipSel',
    'fitImportBtn',
    'fitFile',
    'nearbyHops',
    'nearbySpace',
    'nearbyFaction',
  ]) {
    const el = $(id);
    if (el) el.disabled = on;
  }
}

function renderUniverse(st) {
  const u = st?.universe;
  if (!u) {
    $('universe').textContent = '';
    return;
  }
  const parts = [];
  if (u.server_version) parts.push('EVE ' + esc(u.server_version));
  if (Number.isFinite(Number(u.players))) parts.push(fmt(u.players) + ' jugadores online');
  if (u.server_down) parts.push('servidor en mantenimiento');
  $('universe').innerHTML = parts.join(' · ');
}

function renderBanners(st) {
  const out = [];
  if (st.sessionExpired) {
    out.push(
      '<div class="banner">La sesión con EVE caducó: <a href="/auth/login">vuelve a entrar con EVE</a>.</div>',
    );
  }
  if (st.configured === false) {
    out.push(
      `<div class="banner">Falta <code>.env</code> con <code>EVE_CLIENT_ID</code> y <code>EVE_CLIENT_SECRET</code>. ${esc(st.porthint || '')}</div>`,
    );
  }
  $('banners').innerHTML = out.join('');
}

function renderDonate(st) {
  const link = $('donateLink');
  if (!link) return;
  const url = st?.donate?.url;
  if (!url || !/^https?:\/\//i.test(String(url))) {
    link.hidden = true;
    link.removeAttribute('href');
    link.textContent = '';
    return;
  }
  link.href = String(url);
  link.textContent = '🍺 ' + (st.donate.label || 'Invítame una cerveza');
  link.hidden = false;
}

async function loadStatus() {
  const st = await api('/api/status', { timeoutMs: 30_000 });
  state.status = st;
  $('who').textContent = st.loggedIn
    ? `${st.character.name} · ${st.scopes.length} scopes`
    : 'sin sesión';
  $('login').hidden = Boolean(st.loggedIn);
  $('app').hidden = !st.loggedIn;
  $('logoutBtn').hidden = !st.loggedIn;
  $('refreshBtn').hidden = !st.loggedIn;
  renderUniverse(st);
  renderBanners(st);
  renderDonate(st);
  return st;
}

const FIT_BADGE = {
  yes: ['b-low', 'puedes'],
  tight: ['b-mid', 'vas justo'],
  no: ['b-high', 'todavía no'],
};

function fitBadge(fit) {
  const [cls, label] = FIT_BADGE[fit] || ['b-mid', '?'];
  return `<span class="badge ${cls}">${label}</span>`;
}

function securityBadge(system) {
  const raw = system?.security;
  if (raw === null || raw === undefined) return '<span class="badge">seguridad ?</span>';
  const sec = Number(raw);
  if (!Number.isFinite(sec)) return '<span class="badge">seguridad ?</span>';
  const cls = sec >= 0.5 ? 'b-low' : sec >= 0.1 ? 'b-mid' : 'b-high';
  return `<span class="badge ${cls}">${sec.toFixed(2)}</span>`;
}

function render(data) {
  const system = data.system || {};
  const ship = data.ship;
  const anomalies = Array.isArray(data.anomalies) ? data.anomalies : [];
  const ships = Array.isArray(data.ships) ? data.ships : [];
  const best = anomalies[0];

  $('summary').innerHTML = `
    <div class="stat">
      <div class="k">Sistema</div>
      <div class="v">${esc(system.system || '—')} ${securityBadge(system)}</div>
      <div class="sub">${esc(system.region || 'región desconocida')}</div>
    </div>
    <div class="stat">
      <div class="k">Facción pirata</div>
      <div class="v">${esc(system.faction || 'sin identificar')}</div>
      <div class="sub">${system.space ? 'anomalías de ' + esc(system.space === 'high' ? 'highsec' : system.space === 'low' ? 'lowsec' : 'nullsec') : 'seguridad desconocida'}</div>
    </div>
    <div class="stat">
      <div class="k">Naves disponibles</div>
      <div class="v">${ships.length}</div>
      <div class="sub">${ship ? esc(ship.name) + ' seleccionada' : 'sin nave'}</div>
    </div>
    <div class="stat">
      <div class="k">Mejor ISK/h estimado</div>
      <div class="v">${best ? fmt(best.iskPerHour?.[1]) : '—'}</div>
      <div class="sub">${best ? esc(best.name) : 'sin datos'}</div>
    </div>`;

  if (!ship) {
    $('shipSel').innerHTML = '<option value="">sin nave</option>';
    $('shipMeta').innerHTML = '';
    $('best').innerHTML = '<p class="muted">No hay nave seleccionada.</p>';
    $('anomTable').innerHTML = '';
    $('note').textContent = data.note || '';
    renderCalib(data.calib, null);
    renderCompare([], null);
    renderNearby([]);
    return;
  }

  $('shipSel').innerHTML = ships
    .map(
      (s) =>
        `<option value="${esc(s.name)}"${s.name === ship.name ? ' selected' : ''}>${esc(s.name)} · ${esc(s.group)} · poder ${pct(s.power)}${s.source === 'actual' ? ' (actual)' : ''}</option>`,
    )
    .join('');

  $('shipMeta').innerHTML = `
    <span class="badge b-gold">poder ${pct(ship.power)}</span>
    <span class="badge">${esc(ship.group)}</span>
    <span class="muted small">${esc(ship.fitSource)} · ${esc(ship.fitSummary)}</span>`;

  if (!best) {
    $('best').innerHTML = '<p class="muted">No encontré anomalías compatibles con tu seguridad/facción.</p>';
  } else {
    $('best').innerHTML = `
      <div class="best">
        <div>
          <h3>${esc(best.name)} ${fitBadge(best.fit)}</h3>
          <div class="muted small">${esc(best.reason)}</div>
          <div class="muted small" style="margin-top:6px">${esc(best.notes || '')}</div>
        </div>
        <div class="big">${fmt(best.iskPerHour?.[1])} ISK/h
          <small>${fmt(best.minutes?.[0])}–${fmt(best.minutes?.[1])} min por sitio<br>${isk(best.totalIsk?.[0])}–${isk(best.totalIsk?.[1])} por sitio</small>
        </div>
      </div>`;
  }

  const rows = anomalies
    .map(
      (a) => `<tr title="${esc(a.reason)}">
        <td>
          <div class="aname">${esc(a.name)}</div>
          <div class="sub">${esc(a.faction || 'cualquier facción')} · tier ${Math.round(Number(a.tier) || 0)} · mínimo ${pct(a.minPower)}</div>
        </td>
        <td class="num">${isk(a.totalIsk?.[0])}–${isk(a.totalIsk?.[1])}</td>
        <td class="num">${fmt(a.iskPerHour?.[0])}–${fmt(a.iskPerHour?.[1])}</td>
        <td class="num">${Math.round(Number(a.minutes?.[0]) || 0)}–${Math.round(Number(a.minutes?.[1]) || 0)} min</td>
        <td>${fitBadge(a.fit)}</td>
      </tr>`,
    )
    .join('');

  $('anomTable').innerHTML = rows
    ? `<table class="htable">
        <thead><tr>
          <th>Anomalía</th><th>ISK / sitio</th><th>ISK/h</th><th>Tiempo</th><th>Encaje</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`
    : '<div class="empty">Sin anomalías para esta combinación.</div>';

  $('note').textContent = data.note || '';
  renderCalib(data.calib, best || null);
  renderCompare(Array.isArray(data.compare) ? data.compare : [], ship.name);
  document.title = `EVE Ratting · ${system.system || 'sin sistema'}`;
}

function renderCalib(journal, best) {
  const card = $('calibCard');
  card.hidden = false;
  if (!journal) {
    $('calib').innerHTML =
      '<p class="muted" style="margin:0">Sin datos del wallet journal. Añade el scope <code>esi-wallet.read_character_wallet.v1</code> y vuelve a entrar para calibrar.</p>';
    return;
  }
  const r = journal.ratting || {};
  const real = Number(r.iskPerHour);
  const estimated = Number(best?.iskPerHour?.[1]);
  const ratio = Number.isFinite(real) && Number.isFinite(estimated) && estimated > 0 ? real / estimated : null;
  const verdict = ratio === null ? 'sin dato' : ratio >= 0.9 && ratio <= 1.1 ? 'en rango' : ratio < 0.9 ? 'por debajo' : 'por encima';
  const cls = ratio === null ? 'b-mid' : ratio >= 0.9 && ratio <= 1.1 ? 'b-low' : 'b-mid';
  const top = (journal.top || [])
    .slice(0, 4)
    .map((t) => `<tr><td>${esc(t.ref)}</td><td>${isk(t.total)}</td><td>${Math.round(Number(t.count) || 0)}</td></tr>`)
    .join('');

  $('calib').innerHTML = `
    <div class="grid stats">
      <div class="stat"><div class="k">Ratting 30 días</div><div class="v">${isk(r.income)}</div><div class="sub">bounties ${isk(r.bountyIncome)} + ESS ${isk(r.essIncome)}</div></div>
      <div class="stat"><div class="k">ISK/h real aprox.</div><div class="v">${r.iskPerHour === null || r.iskPerHour === undefined ? '—' : isk(r.iskPerHour)}</div><div class="sub">${pct(r.hours)} h de ticks · ${Math.round(Number(r.entries) || 0)} entradas</div></div>
      <div class="stat"><div class="k">ISK/h recomendado</div><div class="v">${best ? isk(best.iskPerHour?.[1]) : '—'}</div><div class="sub">${best ? esc(best.name) : 'sin anomalía'}</div></div>
      <div class="stat"><div class="k">Ritmo real / estimado</div><div class="v">${ratio === null ? '—' : pct(ratio) + '×'}</div><div class="sub"><span class="badge ${cls}">${verdict}</span></div></div>
    </div>
    <p class="muted small" style="margin:10px 0 0">Calculado de las entradas de bounty/ESS del journal; cada tick de bounty cuenta como 20 minutos. No descuenta impuestos de corp ni pagos pendientes.</p>
    ${top ? `<table class="htable" style="margin-top:10px"><caption class="muted small" style="text-align:left;padding-bottom:4px">De dónde sale el ingreso</caption><thead><tr><th>Tipo</th><th>Total</th><th>Movimientos</th></tr></thead><tbody>${top}</tbody></table>` : ''}`;
}

function renderNearby(list, filters = null) {
  const systems = Array.isArray(list) ? list : [];
  const filterText = [
    filters ? `${filters.hops || 3} saltos` : '3 saltos',
    filters?.space ? (filters.space === 'high' ? 'highsec' : filters.space === 'low' ? 'lowsec' : 'nullsec') : 'todas las seguridades',
    filters?.faction ? filters.faction : 'todas las facciones',
  ].join(' · ');
  $('nearbyMeta').innerHTML = `${systems.length} sistema(s) · ${esc(filterText)} · ordenados por encaje e ISK/h`;

  if (!systems.length) {
    $('nearbyTable').innerHTML =
      '<div class="empty">No hay sistemas que cumplan esos filtros. Prueba más saltos o quita la facción/seguridad.</div>';
    return;
  }

  const rows = systems
    .slice(0, 60)
    .map((s) => {
      const best = s.best;
      return `<tr${s.jumps === 0 ? ' style="background:#151c29"' : ''}>
        <td><div class="aname">${esc(s.name)}${s.jumps === 0 ? ' <span class="badge b-gold">aquí</span>' : ''}</div><div class="sub">${esc(s.region || 'región desconocida')}</div></td>
        <td class="num">${Math.round(Number(s.jumps) || 0)}</td>
        <td>${securityBadge(s)}</td>
        <td>${esc(s.faction || '—')}</td>
        <td>${best ? `${esc(best.name)} ${fitBadge(best.fit)}` : '—'}</td>
        <td class="num">${best ? fmt(best.iskPerHour) + ' ISK/h' : '—'}</td>
      </tr>`;
    })
    .join('');
  $('nearbyTable').innerHTML = `<div class="tablewrap"><table class="htable">
    <thead><tr><th>Sistema</th><th>Saltos</th><th>Seguridad</th><th>Facción</th><th>Mejor anomalía</th><th>ISK/h</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

async function loadNearby(ship) {
  if (!ship) {
    state.nearby = null;
    renderNearby([]);
    return;
  }
  const params = new URLSearchParams({ ship, hops: $('nearbyHops').value || '3' });
  if ($('nearbySpace').value) params.set('space', $('nearbySpace').value);
  if ($('nearbyFaction').value) params.set('faction', $('nearbyFaction').value);
  try {
    const data = await api('/api/nearby?' + params.toString(), { timeoutMs: 150_000 });
    state.nearby = data;
    renderNearby(data.nearby, data.filters);
  } catch (err) {
    state.nearby = null;
    renderNearby([]);
    toast('Sistemas cercanos: ' + err.message);
  }
}

function renderCompare(list, selected) {
  const rows = (Array.isArray(list) ? list : []).map((s) => {
    const best = s.best;
    const isSelected = String(s.name).toLowerCase() === String(selected ?? '').toLowerCase();
    return `<tr class="clickrow${isSelected ? ' selected' : ''}" data-ship="${esc(s.name)}" title="Pulsa para seleccionar esta nave">
      <td><div class="aname">${esc(s.name)}${isSelected ? ' <span class="badge b-gold">seleccionada</span>' : ''}</div><div class="sub">${esc(s.group)} · ${esc(s.fitSource)}</div></td>
      <td class="num">${pct(s.power)}</td>
      <td>${best ? `${esc(best.name)} ${fitBadge(best.fit)}` : '—'}</td>
      <td class="num">${best ? fmt(best.iskPerHour?.[1]) + ' ISK/h' : '—'}</td>
      <td class="num">${best ? `${Math.round(Number(best.minutes?.[0]) || 0)}–${Math.round(Number(best.minutes?.[1]) || 0)} min` : '—'}</td>
    </tr>`;
  });

  $('compareTable').innerHTML = rows.length
    ? `<div class="tablewrap"><table class="htable">
        <thead><tr><th>Nave</th><th>Poder</th><th>Mejor anomalía</th><th>ISK/h</th><th>Tiempo</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table></div>`
    : '<div class="empty">No hay naves del hangar para comparar.</div>';

  $('compareTable').querySelectorAll('.clickrow').forEach((row) => {
    row.addEventListener('click', () => {
      if (state.busy) return;
      const name = row.dataset.ship;
      if (!name) return;
      $('shipSel').value = name;
      void loadAnomalies(name);
    });
  });
}

function fmtClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h > 0 ? h + ':' : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function shortDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function stopSessionClock() {
  if (state.tickTimer) clearInterval(state.tickTimer);
  state.tickTimer = null;
}

function startSessionClock(active) {
  stopSessionClock();
  const tick = () => {
    const elapsed = $('sessionElapsed');
    if (!elapsed) return stopSessionClock();
    const now = Date.now();
    const started = Date.parse(active.startedAt) || now;
    elapsed.textContent = fmtClock(now - started);

    const next = $('sessionNext');
    if (next) {
      const last = active.ticks.length ? Date.parse(active.ticks[active.ticks.length - 1]) : started;
      const nextAt = (Number.isFinite(last) ? last : started) + 20 * 60_000;
      const left = nextAt - now;
      next.textContent = left > 0 ? fmtClock(left) : 'toca marcar';
      next.classList.toggle('warn', left <= 0);
    }
  };
  tick();
  state.tickTimer = setInterval(tick, 1000);
}

const factorText = (factor) => {
  const value = factor === null || factor === undefined ? NaN : Number(factor);
  return Number.isFinite(value) ? (Math.round(value * 100) / 100).toFixed(2) + '×' : '—';
};

function factorBadge(factor) {
  const value = factor === null || factor === undefined ? NaN : Number(factor);
  const cls = !Number.isFinite(value)
    ? 'b-mid'
    : value < 0.7 || value > 1.4
      ? 'b-high'
      : value >= 0.9 && value <= 1.1
        ? 'b-low'
        : 'b-mid';
  return `<span class="badge ${cls}">${factorText(value)}</span>`;
}

function spaceText(space) {
  return space === 'high' ? 'highsec' : space === 'low' ? 'lowsec' : space === 'null' ? 'nullsec' : 'sin dato';
}

function calibrationTable(cal, view) {
  if (!cal || !cal.samples) {
    return '<div class="empty">Termina una sesión con ticks reales para empezar a calibrar.</div>';
  }
  if (view === 'system') {
    const rows = (cal.bySystem || [])
      .map(
        (s) => `<tr>
          <td><div class="aname">${esc(s.system)}</div><div class="sub">${spaceText(s.space)}</div></td>
          <td>${securityBadge({ security: s.security })}</td>
          <td class="num">${s.sessions}</td>
          <td class="num">${pct(s.hours)} h</td>
          <td class="num">${s.realIskPerHour === null ? '—' : isk(s.realIskPerHour)}</td>
          <td class="num">${s.expectedIskPerHour === null ? '—' : isk(s.expectedIskPerHour)}</td>
          <td>${factorBadge(s.factor)}</td>
        </tr>`,
      )
      .join('');
    return `<div class="tablewrap"><table class="htable"><thead><tr><th>Sistema</th><th>Seguridad</th><th>Sesiones</th><th>Horas</th><th>ISK/h real</th><th>ISK/h estimado</th><th>Factor</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  if (view === 'security') {
    const rows = (cal.bySecurity || [])
      .map(
        (s) => `<tr>
          <td><div class="aname">${spaceText(s.space)}</div></td>
          <td class="num">${s.sessions}</td>
          <td class="num">${pct(s.hours)} h</td>
          <td class="num">${s.realIskPerHour === null ? '—' : isk(s.realIskPerHour)}</td>
          <td class="num">${s.expectedIskPerHour === null ? '—' : isk(s.expectedIskPerHour)}</td>
          <td>${factorBadge(s.factor)}</td>
        </tr>`,
      )
      .join('');
    return `<div class="tablewrap"><table class="htable"><thead><tr><th>Seguridad</th><th>Sesiones</th><th>Horas</th><th>ISK/h real</th><th>ISK/h estimado</th><th>Factor</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  if (view === 'evolution') {
    const rows = (cal.evolution || [])
      .map(
        (s) => `<tr>
          <td>${shortDateTime(s.startedAt)}</td>
          <td><div class="aname">${esc(s.anomaly)}</div><div class="sub">${esc(s.ship)} · ${esc(s.system)}</div></td>
          <td class="num">${s.realIskPerHour === null ? '—' : isk(s.realIskPerHour)}</td>
          <td class="num">${s.expectedIskPerHour === null ? '—' : isk(s.expectedIskPerHour)}</td>
          <td>${factorBadge(s.factor)}</td>
          <td>${factorBadge(s.cumulativeFactor)}</td>
        </tr>`,
      )
      .join('');
    return `<div class="tablewrap"><table class="htable"><thead><tr><th>Inicio</th><th>Sesión</th><th>ISK/h real</th><th>ISK/h estimado</th><th>Factor</th><th>Acumulado</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  const rows = (cal.byAnomaly || [])
    .map(
      (a) => `<tr>
        <td><div class="aname">${esc(a.anomaly)}</div><div class="sub">${a.sessions} sesión(es) · ${pct(a.hours)} h</div></td>
        <td class="num">${a.realIskPerHour === null ? '—' : isk(a.realIskPerHour)}</td>
        <td class="num">${a.expectedIskPerHour === null ? '—' : isk(a.expectedIskPerHour)}</td>
        <td>${factorBadge(a.factor)}</td>
      </tr>`,
    )
    .join('');
  return `<div class="tablewrap"><table class="htable"><thead><tr><th>Anomalía</th><th>ISK/h real</th><th>ISK/h estimado</th><th>Factor</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderSessions(payload) {
  state.sessions = payload;
  const active = payload?.active;
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const byShip = Array.isArray(payload?.byShip) ? payload.byShip : [];
  const cal = payload?.calibration;
  const catalogFactor = Number.isFinite(Number(payload?.catalogFactor))
    ? Number(payload.catalogFactor)
    : Number.isFinite(Number(state.catalogFactor))
      ? Number(state.catalogFactor)
      : 1;
  state.catalogFactor = catalogFactor;
  const calView = ['anomaly', 'system', 'security', 'evolution'].includes(state.calibView)
    ? state.calibView
    : 'anomaly';

  let activeHtml = '';
  if (active) {
    activeHtml = `
      <div class="session active">
        <div class="sessiontop">
          <div>
            <div class="k">En curso</div>
            <div class="sessiontitle">${esc(active.ship)} · ${esc(active.anomaly)}</div>
            <div class="sub">${esc(active.system)} · empezada ${shortDateTime(active.startedAt)}</div>
          </div>
          <div class="timer" id="sessionElapsed">00:00</div>
        </div>
        <div class="sessionstats">
          <div><span class="k">Ticks</span><b>${active.ticks.length}</b></div>
          <div><span class="k">Próximo tick</span><b id="sessionNext">—</b></div>
          <div><span class="k">ISK/h estimado</span><b>${active.expectedIskPerHour === null ? '—' : isk(active.expectedIskPerHour)}</b></div>
          <div><span class="k">Ticks × 20 min</span><b>${pct(active.tickHours)} h</b></div>
        </div>
        <div class="sessionactions">
          <button class="btn primary" id="tickBtn">Marcar tick</button>
          <button class="btn" id="stopBtn">Terminar sesión</button>
        </div>
      </div>`;
  } else {
    const ship = state.data?.ship;
    const best = state.data?.anomalies?.[0];
    activeHtml = `
      <div class="session idle">
        <div>
          <div class="k">Sin sesión activa</div>
          <div class="sessiontitle">${ship && best ? `${esc(ship.name)} · ${esc(best.name)}` : 'Elige una nave y una anomalía para empezar'}</div>
          <div class="sub">${ship && best ? `Poder ${pct(ship.power)} · ${esc(best.iskPerHour?.[1] ? isk(best.iskPerHour[1]) + '/h estimado' : 'sin ISK/h')}` : 'La sesión guarda nave, sistema, anomalía y ticks.'}</div>
        </div>
        <button class="btn primary" id="startSessionBtn" ${ship && best ? '' : 'disabled'}>Empezar sesión</button>
      </div>`;
  }

  const history = sessions
    .filter((s) => s.endedAt)
    .slice(0, 12)
    .map((s) => {
      const real = s.journalIskPerHour === null ? '—' : isk(s.journalIskPerHour);
      const estimated = s.expectedIskPerHour === null ? '—' : isk(s.expectedIskPerHour);
      return `<tr>
        <td>${shortDateTime(s.startedAt)}</td>
        <td><div class="aname">${esc(s.ship)}</div><div class="sub">${esc(s.anomaly)} · ${esc(s.system)}</div></td>
        <td class="num">${pct(s.durationHours)} h</td>
        <td class="num">${s.ticks.length}</td>
        <td class="num">${real}</td>
        <td class="num">${estimated}</td>
      </tr>`;
    })
    .join('');

  const shipRows = byShip
    .map(
      (s) => `<tr>
        <td><div class="aname">${esc(s.ship)}</div></td>
        <td class="num">${s.sessions}</td>
        <td class="num">${pct(s.hours)} h</td>
        <td class="num">${s.journalIskPerHour === null ? '—' : isk(s.journalIskPerHour)}</td>
        <td class="num">${s.estimatedIskPerHour === null ? '—' : isk(s.estimatedIskPerHour)}</td>
        <td class="num">${s.bestIskPerHour === null ? '—' : isk(s.bestIskPerHour)}</td>
      </tr>`,
    )
    .join('');

  const calFactor = cal?.factor === null || cal?.factor === undefined ? NaN : Number(cal.factor);
  const calHint =
    cal?.samples > 0 && Number.isFinite(calFactor)
      ? calFactor < 0.9
        ? 'El catálogo está estimando por encima de tus sesiones reales.'
        : calFactor > 1.1
          ? 'El catálogo está estimando por debajo de tus sesiones reales.'
          : 'El catálogo está en línea con tus sesiones reales.'
      : 'Aún no hay suficientes sesiones con journal para calibrar.';
  const calTabs = [
    ['anomaly', 'Por anomalía'],
    ['system', 'Por sistema'],
    ['security', 'Por seguridad'],
    ['evolution', 'Evolución'],
  ]
    .map(
      ([id, label]) =>
        `<button class="btn small ${calView === id ? 'primary' : ''}" data-calview="${id}">${label}</button>`,
    )
    .join('');
  const activeFactor =
    catalogFactor === 1
      ? '<span class="badge b-low">1.00× · sin ajustar</span>'
      : factorBadge(catalogFactor);
  const applyLabel = Number.isFinite(calFactor)
    ? `Aplicar ${factorText(calFactor)} a las estimaciones`
    : 'Aplicar factor a las estimaciones';
  const calibrationHtml = `
    <div class="calibration">
      <div class="k sectionlabel">Calibración del catálogo con sesiones reales</div>
      <div class="calibstrip">
        <div><span class="k">Factor global real / estimado</span><b>${factorBadge(cal?.factor)}</b></div>
        <div><span class="k">Muestras</span><b>${Math.round(Number(cal?.samples) || 0)} sesión(es) · ${pct(cal?.hours)} h</b></div>
        <div><span class="k">ISK/h real</span><b>${cal?.realIskPerHour === null || cal?.realIskPerHour === undefined ? '—' : isk(cal.realIskPerHour)}</b></div>
        <div><span class="k">ISK/h estimado</span><b>${cal?.expectedIskPerHour === null || cal?.expectedIskPerHour === undefined ? '—' : isk(cal.expectedIskPerHour)}</b></div>
      </div>
      <p class="muted small calnote">${esc(calHint)} Un factor &lt;1× significa que el catálogo estima de más; &gt;1× que estima de menos. Solo cuentan sesiones cerradas con movimientos de bounty/ESS en el journal.</p>
      <div class="calibactions">
        <div class="calibactive"><span class="k">Factor activo en las estimaciones</span> ${activeFactor}</div>
        <div class="calibbuttons">
          <button class="btn primary" id="applyCalibBtn" ${cal?.samples ? '' : 'disabled'}>${applyLabel}</button>
          ${catalogFactor === 1 ? '' : '<button class="btn" id="resetCalibBtn">Quitar factor</button>'}
        </div>
      </div>
      <div class="calibtabs">${calTabs}</div>
      ${calibrationTable(cal, calView)}
    </div>`;

  $('sessionBox').innerHTML = `
    ${activeHtml}
    <div class="sessiongrid">
      <div>
        <div class="k sectionlabel">Historial reciente</div>
        ${history ? `<div class="tablewrap"><table class="htable"><thead><tr><th>Inicio</th><th>Sesión</th><th>Duración</th><th>Ticks</th><th>ISK/h journal</th><th>ISK/h estimado</th></tr></thead><tbody>${history}</tbody></table></div>` : '<div class="empty">Todavía no hay sesiones terminadas.</div>'}
      </div>
      <div>
        <div class="k sectionlabel">ISK/h real por nave</div>
        ${shipRows ? `<div class="tablewrap"><table class="htable"><thead><tr><th>Nave</th><th>Sesiones</th><th>Horas</th><th>Journal</th><th>Estimado</th><th>Mejor</th></tr></thead><tbody>${shipRows}</tbody></table></div>` : '<div class="empty">Termina una sesión para comparar naves.</div>'}
      </div>
    </div>
    ${calibrationHtml}
    <p class="muted small" style="margin:10px 0 0">El ISK/h real sale de las entradas de bounty/ESS del journal entre el inicio y el fin de la sesión. ESI puede tardar unos minutos en reflejar los últimos ticks.</p>`;

  if (active) {
    startSessionClock(active);
    $('tickBtn')?.addEventListener('click', () => void markTick(active.id));
    $('stopBtn')?.addEventListener('click', () => void finishSession(active.id));
  } else {
    stopSessionClock();
    $('startSessionBtn')?.addEventListener('click', () => void beginSession());
  }

  $('sessionBox').querySelectorAll('[data-calview]').forEach((button) => {
    button.addEventListener('click', () => {
      state.calibView = button.dataset.calview;
      renderSessions(state.sessions);
    });
  });
  $('applyCalibBtn')?.addEventListener('click', () => void applyCalibration());
  $('resetCalibBtn')?.addEventListener('click', () => void resetCalibration());
}

async function applyCalibration() {
  if (state.busy) return;
  const factor = Number(state.sessions?.calibration?.factor);
  if (!Number.isFinite(factor) || factor <= 0) {
    toast('Todavía no hay un factor de calibración calculado');
    return;
  }
  setBusy(true);
  try {
    const data = await api('/api/calibration/apply', {
      method: 'POST',
      body: JSON.stringify({ factor }),
      timeoutMs: 30_000,
    });
    renderSessions(data);
    await loadAnomalies($('shipSel').value || undefined, true);
    toast(`Factor ${factorText(data.factor)} aplicado a las estimaciones`);
  } catch (err) {
    toast('No se pudo aplicar el factor: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function resetCalibration() {
  if (state.busy) return;
  setBusy(true);
  try {
    const data = await api('/api/calibration/reset', { method: 'POST', timeoutMs: 30_000 });
    renderSessions(data);
    await loadAnomalies($('shipSel').value || undefined, true);
    toast('Factor de calibración eliminado: estimaciones base');
  } catch (err) {
    toast('No se pudo quitar el factor: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function loadSessions() {
  try {
    const data = await api('/api/sessions', { timeoutMs: 30_000 });
    renderSessions(data);
  } catch (err) {
    stopSessionClock();
    $('sessionBox').innerHTML =
      '<div class="empty">No se pudo cargar el registro de sesiones: ' + esc(err.message) + '</div>';
  }
}

async function beginSession() {
  if (state.busy) return;
  const ship = state.data?.ship;
  const best = state.data?.anomalies?.[0];
  if (!ship || !best) {
    toast('Selecciona una nave con una anomalía disponible');
    return;
  }
  setBusy(true);
  try {
    const data = await api('/api/sessions/start', {
      method: 'POST',
      body: JSON.stringify({ ship: ship.name, anomalyId: best.id, anomaly: best.name }),
      timeoutMs: 60_000,
    });
    renderSessions(data);
    toast(`Sesión iniciada: ${ship.name} en ${best.name}`);
  } catch (err) {
    toast('No se pudo iniciar la sesión: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function markTick(id) {
  if (state.busy) return;
  setBusy(true);
  try {
    const data = await api('/api/sessions/tick', {
      method: 'POST',
      body: JSON.stringify({ id }),
      timeoutMs: 30_000,
    });
    renderSessions(data);
    toast('Tick marcado');
  } catch (err) {
    toast('No se pudo marcar el tick: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function finishSession(id) {
  if (state.busy) return;
  if (!confirm('¿Terminar la sesión? Se leerá el wallet journal para calcular el ISK/h real.')) return;
  setBusy(true);
  try {
    const data = await api('/api/sessions/stop', {
      method: 'POST',
      body: JSON.stringify({ id }),
      timeoutMs: 120_000,
    });
    renderSessions(data);
    const rate = data.session?.journalIskPerHour;
    toast(
      rate === null || rate === undefined
        ? 'Sesión terminada. El journal aún no tiene datos para esta ventana.'
        : `Sesión terminada: ${isk(rate)}/h real`,
    );
  } catch (err) {
    toast('No se pudo terminar la sesión: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function loadFits() {
  try {
    const data = await api('/api/fits');
    renderFits(Array.isArray(data.fits) ? data.fits : []);
  } catch {
    /* los fits importados son opcionales */
  }
}

function renderFits(fits) {
  $('fitsCard').hidden = false;
  $('fitsList').innerHTML = fits.length
    ? fits
        .map(
          (f) => `<div class="frow">
            <div><b>${esc(f.name)}</b> <span class="muted">${esc(f.ship)} · ${Math.round(Number(f.modules) || 0)} piezas · importado ${shortDate(f.importedAt)}</span></div>
            <button class="btn small forgetfit" data-ship="${esc(f.ship)}" data-name="${esc(f.name)}">Olvidar</button>
          </div>`,
        )
        .join('')
    : '<div class="muted small">Todavía no has importado fits. Si una nave del hangar no tiene fitting guardado, pega aquí su EFT.</div>';

  $('fitsList').querySelectorAll('.forgetfit').forEach((b) => {
    b.addEventListener('click', () => void forgetFit(b.dataset.ship, b.dataset.name));
  });
}

function shortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' });
}

async function importFits(text) {
  setBusy(true);
  try {
    const data = await api('/api/fits', {
      method: 'POST',
      body: JSON.stringify({ text }),
      timeoutMs: 120_000,
    });
    renderFits(Array.isArray(data.fits) ? data.fits : []);
    $('fitPaste').value = '';
    await loadAnomalies($('shipSel').value || undefined);
    toast(`Fit importado: ${data.added} nuevo(s)`);
  } catch (err) {
    toast('No se pudo importar: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function forgetFit(ship, name) {
  setBusy(true);
  try {
    const data = await api('/api/fits/delete', {
      method: 'POST',
      body: JSON.stringify({ ship, name }),
    });
    renderFits(Array.isArray(data.fits) ? data.fits : []);
    await loadAnomalies($('shipSel').value || undefined);
    toast('Fit olvidado');
  } catch (err) {
    toast('Error: ' + err.message);
  } finally {
    setBusy(false);
  }
}

async function loadAnomalies(ship, force = false) {
  setBusy(true);
  try {
    const params = new URLSearchParams();
    if (ship) params.set('ship', ship);
    if (force) params.set('force', '1');
    const q = params.toString() ? '?' + params.toString() : '';
    const data = await api('/api/anomalies' + q);
    state.data = data;
    render(data);
    if (data.ship?.name) await loadNearby(data.ship.name);
  } catch (err) {
    toast('No se pudieron cargar las anomalías: ' + err.message);
    if (!state.data && !state.status?.loggedIn) {
      $('app').hidden = true;
      $('login').hidden = false;
    }
  } finally {
    setBusy(false);
  }
}

$('refreshBtn').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  try {
    await loadStatus();
    if (state.status?.loggedIn) {
      await loadAnomalies($('shipSel').value || undefined, true);
      await loadSessions();
    }
    toast('Perfil y recomendaciones actualizados');
  } catch (err) {
    toast('Error: ' + err.message);
  } finally {
    setBusy(false);
  }
});

$('logoutBtn').addEventListener('click', async () => {
  try {
    await api('/api/logout', { method: 'POST' });
  } catch (err) {
    toast('No se pudo cerrar la sesión: ' + err.message);
  }
  location.reload();
});

$('shipSel').addEventListener('change', (ev) => {
  if (state.busy) return;
  void loadAnomalies(ev.target.value);
});

for (const id of ['nearbyHops', 'nearbySpace', 'nearbyFaction']) {
  $(id).addEventListener('change', () => {
    if (state.busy) return;
    void loadNearby(state.data?.ship?.name);
  });
}

$('fitImportBtn').addEventListener('click', async () => {
  const text = $('fitPaste').value;
  if (!text.trim()) {
    toast('Pega primero el fit copiado en el juego o elige el XML');
    return;
  }
  await importFits(text);
});

$('fitFile').addEventListener('change', async (ev) => {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  ev.target.value = '';
  try {
    await importFits(await file.text());
  } catch (err) {
    toast('No se pudo leer el archivo: ' + err.message);
  }
});

(async function init() {
  try {
    const st = await loadStatus();
    if (st.loggedIn) {
      await loadAnomalies();
      await loadFits();
      await loadSessions();
    }
  } catch (err) {
    toast('Error al cargar: ' + err.message);
    $('login').hidden = false;
  }
})();
