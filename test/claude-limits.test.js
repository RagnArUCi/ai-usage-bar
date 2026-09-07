// Fijado contra la respuesta real de una cuenta Max el 2026-09-07.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { parseLimits } = require('../src/providers/claude');

// Recorte fiel: la cuenta Max trae un limite acotado por modelo.
const REAL = {
  limits: [
    { kind: 'session', group: 'session', percent: 11, severity: 'normal',
      resets_at: '2026-09-07T19:09:59Z', scope: null, is_active: true },
    { kind: 'weekly_all', group: 'weekly', percent: 4, severity: 'normal',
      resets_at: '2026-09-08T21:59:59Z', scope: null, is_active: false },
    { kind: 'weekly_scoped', group: 'weekly', percent: 0, severity: 'normal',
      resets_at: null,
      scope: { model: { id: null, display_name: 'Fable' }, surface: null },
      is_active: false },
  ],
};

test('el limite acotado se nombra con el modelo que dice la API', () => {
  const l = parseLimits(REAL).find((x) => x.kind === 'weekly_scoped');
  assert.strictEqual(l.label, 'Semana · Fable');
});

// Es el punto del ejercicio: si Anthropic cambia de modelo, la etiqueta debe
// seguirlo sin tocar la app.
test('un modelo distinto sale con su nombre, sin tocar codigo', () => {
  for (const nombre of ['Opus', 'Sonnet', 'Modelo Futuro X']) {
    const datos = { limits: [{ kind: 'weekly_scoped', group: 'weekly', percent: 5,
      severity: 'normal', resets_at: null,
      scope: { model: { display_name: nombre } } }] };
    assert.strictEqual(parseLimits(datos)[0].label, `Semana · ${nombre}`);
  }
});

test('los limites conocidos conservan su etiqueta de siempre', () => {
  const porKind = Object.fromEntries(parseLimits(REAL).map((l) => [l.kind, l.label]));
  assert.strictEqual(porKind.session, 'Sesión');
  assert.strictEqual(porKind.weekly_all, 'Semana');
});

test('los tres limites llegan por separado', () => {
  const res = parseLimits(REAL);
  assert.strictEqual(res.length, 3);
  assert.strictEqual(new Set(res.map((l) => l.label)).size, 3, 'ninguna etiqueta repetida');
});

// Antes salia el kind crudo: "weekly scoped".
test('sin scope, se traduce la ventana en vez de mostrar el kind crudo', () => {
  const datos = { limits: [{ kind: 'weekly_algo_nuevo', group: 'weekly', percent: 3,
    severity: 'normal', resets_at: null, scope: null }] };
  const l = parseLimits(datos)[0];
  assert.strictEqual(l.label, 'Semana · algo nuevo');
  assert.ok(!/weekly/.test(l.label), 'no debe filtrarse el kind en ingles');
});

test('un resets_at nulo no rompe el parseo', () => {
  const l = parseLimits(REAL).find((x) => x.kind === 'weekly_scoped');
  assert.strictEqual(l.resetsAt, null);
  assert.strictEqual(l.pct, 0);
});

test('el scope se conserva en el limite normalizado', () => {
  const l = parseLimits(REAL).find((x) => x.kind === 'weekly_scoped');
  assert.strictEqual(l.scope.model.display_name, 'Fable');
});
