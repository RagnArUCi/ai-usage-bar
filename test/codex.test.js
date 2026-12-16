// Fijado contra la respuesta real de /backend-api/wham/usage en un plan Plus.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { normalize, planTitle } = require('../src/providers/codex');

// Recorte fiel de lo que devolvió la API (sin user_id, account_id ni email).
const REAL = {
  plan_type: 'plus',
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: {
      used_percent: 0,
      limit_window_seconds: 18000,
      reset_after_seconds: 18000,
      reset_at: 1797471286,
    },
    secondary_window: {
      used_percent: 3,
      limit_window_seconds: 604800,
      reset_after_seconds: 583803,
      reset_at: 1798037089,
    },
  },
  code_review_rate_limit: null,
  additional_rate_limits: null,
  credits: { has_credits: false, unlimited: false, balance: '0' },
  rate_limit_reached_type: null,
};

test('lee las dos ventanas de rate_limit', () => {
  const [ses, sem] = normalize(REAL);
  assert.strictEqual(ses.label, 'Sesión');
  assert.strictEqual(ses.sublabel, 'ventana de 5 horas');
  assert.strictEqual(ses.group, 'session');
  assert.strictEqual(ses.pct, 0);
  assert.strictEqual(sem.label, 'Semana');
  assert.strictEqual(sem.group, 'weekly');
  assert.strictEqual(sem.pct, 3);
  assert.strictEqual(sem.severity, 'normal');
});

test('reset_at viene en segundos', () => {
  const [, sem] = normalize(REAL);
  assert.strictEqual(sem.resetsAt, new Date(1798037089 * 1000).toISOString());
});

test('el perfil sale de la duración, no de primary/secondary', () => {
  const data = {
    rate_limit: {
      primary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: 1 },
      secondary_window: null,
    },
  };
  const [l] = normalize(data);
  assert.strictEqual(l.group, 'weekly');
  assert.strictEqual(l.label, 'Semana');
});

test('límite alcanzado es crítico', () => {
  const data = {
    rate_limit: {
      limit_reached: true,
      primary_window: { used_percent: 100, limit_window_seconds: 18000, reset_at: 1 },
    },
  };
  assert.strictEqual(normalize(data)[0].severity, 'critical');
});

test('sin rate_limit no hay número', () => {
  assert.deepStrictEqual(normalize({ plan_type: 'plus', rate_limit: null }), []);
  assert.deepStrictEqual(normalize(null), []);
});

test('nombre del plan', () => {
  assert.strictEqual(planTitle(REAL), 'Plus');
  assert.strictEqual(planTitle({ plan_type: 'nuevo' }), 'nuevo');
  assert.strictEqual(planTitle({}), null);
});
