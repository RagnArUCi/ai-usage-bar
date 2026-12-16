// Proveedor: Codex (OpenAI).
//
// Reutiliza la sesión de ChatGPT que Codex (la app o el CLI) guarda en
// ~/.codex/auth.json y consulta el mismo endpoint de uso que muestra Codex en
// su pantalla de límites. El plan se mide en ventanas con porcentaje ya
// calculado por el servidor: una de 5 horas y otra semanal.
//
// A diferencia de Claude, Gemini y Kiro, aquí NO se renueva el token. Codex
// rota el refresh token en cada renovación y escribe auth.json bajo su propio
// cerrojo (auth.json.lock); si la app renovara a la vez que Codex, uno de los
// dos se quedaría con un refresh token ya gastado y Codex pediría volver a
// iniciar sesión. El access token dura unos diez días y Codex lo renueva solo
// al usarse, así que basta con leerlo.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { severityFor } = require('./severity');

const AUTH_FILE = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json');
const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';

const PLANS = {
  free: 'Free',
  go: 'Go',
  plus: 'Plus',
  pro: 'Pro',
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
  edu: 'Edu',
};

function readAuth() {
  try {
    const a = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    return a && a.tokens && a.tokens.access_token ? a : null;
  } catch {
    return null;
  }
}

/** Caducidad del access token, leída del propio JWT (claim `exp`). */
function expiresAt(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function clampPct(v) {
  return Math.max(0, Math.min(100, Math.round(v)));
}

/**
 * El perfil de proyección sale de la duración real de la ventana, no de si es
 * `primary` o `secondary`: según el plan, la ventana principal puede no ser
 * la de 5 horas.
 */
function groupFor(secs) {
  if (!secs) return 'session';
  if (secs <= 6 * 3600) return 'session';
  if (secs <= 26 * 3600) return 'daily';
  if (secs <= 8 * 86400) return 'weekly';
  return 'monthly';
}

function labelsFor(secs) {
  const g = groupFor(secs);
  const horas = secs ? Math.round(secs / 3600) : null;
  if (g === 'session') return { label: 'Sesión', sublabel: horas ? `ventana de ${horas} horas` : null };
  if (g === 'daily') return { label: 'Día', sublabel: null };
  if (g === 'weekly') return { label: 'Semana', sublabel: null };
  return { label: 'Mes', sublabel: null };
}

function windowLimit(w, reached) {
  if (!w || typeof w.used_percent !== 'number') return null;
  const secs = w.limit_window_seconds;
  const pct = clampPct(w.used_percent);
  const { label, sublabel } = labelsFor(secs);
  // `reset_at` viene en SEGUNDOS, como en Kiro.
  const resetsAt =
    typeof w.reset_at === 'number'
      ? new Date(w.reset_at * 1000).toISOString()
      : typeof w.reset_after_seconds === 'number'
        ? new Date(Date.now() + w.reset_after_seconds * 1000).toISOString()
        : null;
  return {
    kind: groupFor(secs),
    group: groupFor(secs),
    label,
    sublabel,
    pct,
    // La API no reporta severidad por ventana, solo si el límite se alcanzó.
    severity: reached && pct >= 100 ? 'critical' : severityFor(pct),
    resetsAt,
  };
}

/**
 * Solo se lee `rate_limit`, que es lo verificado. `code_review_rate_limit` y
 * `additional_rate_limits` llegaron en null en la cuenta de prueba: no se
 * interpreta un formato que no se ha visto.
 */
function normalize(data) {
  const rl = data && data.rate_limit;
  if (!rl) return [];
  const reached = !!rl.limit_reached;
  const out = [];
  for (const w of [rl.primary_window, rl.secondary_window]) {
    const l = windowLimit(w, reached);
    if (l) out.push(l);
  }
  // Dos ventanas de la misma duración no deberían compartir `kind`.
  const seen = new Map();
  for (const l of out) {
    const n = (seen.get(l.kind) || 0) + 1;
    seen.set(l.kind, n);
    if (n > 1) l.kind = `${l.kind}_${n}`;
  }
  return out;
}

function planTitle(data) {
  const p = data && data.plan_type;
  if (!p) return null;
  return PLANS[p] || String(p);
}

async function detect() {
  return !!readAuth();
}

async function fetchUsage() {
  const auth = readAuth();
  if (!auth) return { error: 'no-credentials', retryable: false };

  const token = auth.tokens.access_token;
  const exp = expiresAt(token);
  if (exp && Date.now() > exp - 60 * 1000) return { error: 'expired', retryable: false };

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  // Sin esta cabecera, una cuenta con varios espacios de trabajo puede
  // responder con el plan de otro espacio.
  if (auth.tokens.account_id) headers['ChatGPT-Account-Id'] = auth.tokens.account_id;

  let res;
  try {
    res = await fetch(USAGE_URL, { headers });
  } catch {
    return { error: 'network', retryable: true };
  }

  if (res.status === 401) return { error: 'expired', retryable: false };
  if (res.status === 403) {
    let detail = null;
    try {
      const body = await res.json();
      detail = (body && body.detail && (body.detail.message || body.detail)) || null;
      if (detail && typeof detail !== 'string') detail = null;
    } catch {
      // Sin cuerpo legible: se informa solo del código.
    }
    return { error: 'sin-permiso', retryable: false, detail };
  }
  if (res.status === 429) {
    const ra = Number(res.headers.get('retry-after'));
    return { error: 'rate-limit', retryable: true, retryAfterMs: ra > 0 ? ra * 1000 : undefined };
  }
  if (res.status >= 500) return { error: `http-${res.status}`, retryable: true };
  if (!res.ok) return { error: `http-${res.status}`, retryable: false };

  let data;
  try {
    data = await res.json();
  } catch {
    return { error: 'parse', retryable: true };
  }

  const limits = normalize(data);
  if (!limits.length) return { error: 'formato', retryable: false };
  return { limits, plan: planTitle(data) };
}

module.exports = {
  id: 'codex',
  name: 'Codex',
  glyph: 'codex',
  hint: 'Abre Codex e inicia sesión con tu cuenta de ChatGPT.',
  detect,
  fetch: fetchUsage,
  normalize,
  planTitle,
};
