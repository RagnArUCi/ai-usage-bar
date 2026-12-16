# Codex

Verificado el 2026-12-16 contra un plan **ChatGPT Plus**, con la sesión que
guarda la app de Codex (incluida en ChatGPT.app); el CLI de Codex usa el mismo
fichero.

## Credenciales

`~/.codex/auth.json` (o `$CODEX_HOME/auth.json`)

```
auth_mode                         "chatgpt"
OPENAI_API_KEY                    null
tokens.id_token                   JWT
tokens.access_token               JWT, caduca a los ~10 días (claim `exp`)
tokens.refresh_token              string
tokens.account_id                 UUID del espacio de trabajo de ChatGPT
tokens.oauth_provenance.client_id string
last_refresh                      ISO-8601
```

Con `auth_mode: "apikey"` (Codex con clave de API en vez de cuenta de ChatGPT)
no hay `tokens` ni límites de plan: el proveedor queda sin configurar.

El plan también viene dentro del JWT, en
`https://api.openai.com/auth.chatgpt_plan_type`, pero se usa el `plan_type` de
la respuesta, que es la fuente que manda.

## Consumo

```
GET https://chatgpt.com/backend-api/wham/usage
Authorization: Bearer <access_token>
ChatGPT-Account-Id: <tokens.account_id>
Accept: application/json
```

**Es GET, no POST**, aunque la nota que había antes en este repo decía POST.
`/backend-api/codex/usage` devuelve exactamente lo mismo; se usa `wham`, que es
el que llama Codex.

### Respuesta

```json
{
  "user_id": "...",
  "account_id": "...",
  "email": "...",
  "plan_type": "plus",
  "rate_limit": {
    "allowed": true,
    "limit_reached": false,
    "primary_window": {
      "used_percent": 0,
      "limit_window_seconds": 18000,
      "reset_after_seconds": 18000,
      "reset_at": 1797471286
    },
    "secondary_window": {
      "used_percent": 3,
      "limit_window_seconds": 604800,
      "reset_after_seconds": 583803,
      "reset_at": 1798037089
    }
  },
  "code_review_rate_limit": null,
  "additional_rate_limits": null,
  "model_usage": { "<modelo>": { "available": true, "available_at": null } },
  "credits": { "has_credits": false, "unlimited": false, "balance": "0", "...": "..." },
  "spend_control": { "reached": false, "individual_limit": null },
  "rate_limit_reached_type": null
}
```

### Lo que hay que saber del formato

1. **`used_percent` ya es el porcentaje consumido**, calculado por el servidor.
   No hay que invertir nada (al revés que Gemini).
2. **`reset_at` viene en SEGUNDOS**, como en Kiro.
3. **La duración manda, no el nombre.** `primary_window` fue la de 5 h y
   `secondary_window` la semanal en esta cuenta, pero el perfil de proyección
   se elige por `limit_window_seconds`, por si otro plan las ordena distinto.
4. **No hay severidad por ventana**: solo `limit_reached`. Se calcula con los
   umbrales locales, y una ventana al 100 % con `limit_reached` es crítica.
5. `code_review_rate_limit` y `additional_rate_limits` llegaron en `null`. **No
   se leen**: no se ha visto su forma con datos y no se interpreta un formato
   supuesto. Si aparecen con contenido, verificarlos y ampliar `normalize`.

## Renovación del token: NO se hace

Claude, Gemini y Kiro se renuevan desde la app. Codex no, a propósito:

- Codex **rota el refresh token** en cada renovación y escribe `auth.json`
  bajo su propio cerrojo (`auth.json.lock`).
- Si la app renovara a la vez que Codex, uno de los dos acabaría con un refresh
  token ya gastado y **Codex pediría volver a iniciar sesión**.
- El access token dura unos diez días y Codex lo renueva solo cada vez que se
  usa, así que leerlo basta.

Si el token está caducado (se mira el `exp` del JWT) o la API responde 401, el
panel pide abrir Codex. Un 403 se trata como rechazo de la cuenta y cita el
`detail` de la API.

## Actividad

Codex escribe sus sesiones en `~/.codex/sessions/`; el poller vigila esa
carpeta y `auth.json` para consultar más seguido solo cuando el número puede
moverse.
