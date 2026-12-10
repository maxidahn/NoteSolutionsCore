# MD Solutions · HQ

HQ es el admin central de la empresa. Es la fuente de verdad de los **clientes**, los **productos que tiene asignados cada uno** (AlDía, Payroll), sus **suscripciones, vencimientos y cobros**, los **tickets de soporte**, las **aprobaciones** y la **bitácora**.

Los productos no deciden nada sobre la suscripción: HQ calcula el estado de cada cliente y se lo manda al producto por su API de plataforma firmada. Los agentes (Gerente General, Contact Center, Pagos) no tocan ni los productos ni los cobros: le piden las acciones a HQ con un token y permisos por rol. Toda acción sensible queda frenada hasta que la aprueba el dueño.

```
Agentes ──(token + permiso por rol)──▶ HQ ──(firma HMAC + idempotencia)──▶ AlDía / Payroll
                                       ▲
                          Dueño: aprueba y decide
```

## Qué hace

- **Inicio**: cobrado contra facturado del mes, clientes por estado, vencimientos de los próximos 7 días, facturas vencidas, aprobaciones pendientes, tickets abiertos y errores de sincronización.
- **Clientes**: lista con filtros (texto, país, estado) y alta.
- **Ficha del cliente**: productos con su estado, alta en el producto, botón *Sincronizar*, *Exportar datos* (descarga el JSON completo del cliente en AlDía), *Pedir baja*, *Pedir borrado de datos* (solo con la baja hecha), facturas con *Registrar pago*, pagos, tickets y bitácora del cliente.
- **Aprobaciones**: aprobar (y ejecutar en el momento) o rechazar lo que piden los agentes o la tarea diaria.
- **Bitácora**: todo lo que hizo cada persona, agente y tarea automática.
- **Agentes**: tokens por agente (se muestran una sola vez y se guardan solo como hash).

## Librería de productos

En **Productos** están AlDía y Payroll. De cada uno se administra:

- **Precio de lista mensual por país** (Argentina, México), con su moneda (ARS, MXN o USD) y si está vigente. Cada cambio queda en la bitácora con el valor anterior y el nuevo.
- **Repositorio en GitHub** y rama principal. Cada producto tiene su propio repositorio: HQ no deja repetirlo.
- Nombre, descripción y si está disponible para asignar.

A un cliente se le asignan uno o más productos desde su ficha. El precio sale de la lista de su país (o un precio especial). Si después cambia la lista, la ficha lo avisa y ofrece **Aplicar precio de lista**.

Para sumar un país nuevo hay que agregarlo al enum `Country` (con su zona horaria en `src/lib/dates.ts`). Para sumar un producto nuevo hay que agregar su código al enum `ProductCode` y a `PRODUCT_DEFAULTS`; si no tiene adaptador propio, HQ lo gestiona como manual.

## Ciclo de vida de una suscripción

La regla está en un solo lugar, `src/lib/lifecycle.ts`, y tiene pruebas (`npm test`).

| Situación | Estado | En el producto |
|---|---|---|
| Prueba vigente | PRUEBA | Acceso completo |
| Sin deuda vencida | ACTIVA | Acceso completo |
| Vencido 1 a 7 días (configurable) | GRACIA | Acceso completo con aviso |
| Vencido hasta 30 días | SUSPENDIDA | Solo lectura |
| Vencido 31 a 90 días | BLOQUEADA | Sin acceso |
| Vencido 91 días o más | BLOQUEADA + **se propone la baja** | La baja exige aprobación del dueño: nunca es automática |
| Pago que cubre la deuda | ACTIVA | Se reactiva solo |
| Baja aprobada y después **borrado aprobado** | CANCELADA + datos borrados | AlDía borra la inmobiliaria. Solo acepta si está CANCELADA y si HQ repite su referencia |

Antes de pedir el borrado, conviene descargar *Exportar datos* para entregárselos al cliente.

## Variables de entorno

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | PostgreSQL de HQ (propio, separado de los productos) |
| `OWNER_EMAILS` | Mails que pueden entrar a HQ, separados por coma. Nunca se escriben en el código |
| `APP_URL` | URL pública de HQ (para los links de ingreso) |
| `RESEND_API_KEY` | Envío de mails. Sin esta variable, los mails se escriben en la consola |
| `EMAIL_FROM` | Remitente, por ejemplo `HQ <avisos@tudominio.com>` |
| `CRON_SECRET` | Secreto de la tarea diaria |
| `ALDIA_API_URL` | URL de la instalación compartida de AlDía |
| `ALDIA_PLATFORM_SECRET` | Mismo valor que `PLATFORM_SECRET` en AlDía |
| `ALLOW_TIME_TRAVEL` | Solo para pruebas: permite `?today=AAAA-MM-DD` en la tarea diaria en producción. No usar |

## Correrlo en local

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npx prisma migrate deploy
```

```bash
npm run dev
```

Pruebas y controles:

```bash
npm test
```

```bash
npm run typecheck && npm run lint
```

## Desplegar en Railway

1. Un proyecto nuevo con **PostgreSQL** y un servicio **web** conectado a este repositorio. `railway.json` ya define build, arranque (aplica las migraciones) y el chequeo de salud en `/api/health`.
2. En el servicio web, cargar las variables de la tabla. `DATABASE_URL` se toma del Postgres del proyecto.
3. Un servicio **cron** con el mismo repositorio, comando `npm run cron` y horario diario (por ejemplo `0 9 * * *`, 6 de la mañana en Argentina). Necesita `APP_URL` y `CRON_SECRET`.
4. En AlDía, cargar `PLATFORM_SECRET` con el mismo valor que `ALDIA_PLATFORM_SECRET`.

## API para agentes

Todas las rutas piden `Authorization: Bearer <token del agente>`.

| Ruta | Permiso | Roles |
|---|---|---|
| `GET /api/agents/me` | — | todos |
| `GET /api/agents/customers?q=` · `GET /api/agents/customers/:id` | customers:read | todos |
| `GET /api/agents/products` | products:read | Gerente, Contact Center (solo lectura) |
| `GET /api/agents/subscriptions/:id/usage` | usage:read | Gerente, Contact Center |
| `GET /api/agents/invoices?status=` | invoices:read | Gerente, Pagos |
| `POST /api/agents/invoices/:id/reminder` | invoices:remind | Pagos (uno cada 3 días por factura) |
| `GET/POST /api/agents/tickets` · `PATCH /api/agents/tickets/:id` · `POST /api/agents/tickets/:id/messages` | tickets:* | Gerente, Contact Center |
| `GET/POST /api/agents/approvals` | approvals:* | pedir según rol |
| `POST /api/agents/approvals/:id/execute` | approvals:create | solo si ya está APROBADA |

Acciones que se piden y decide el dueño: `subscription.cancel`, `grace.extend`, `invoice.void`, `customer.update`. El borrado de datos (`borrar_datos`) solo lo pide el dueño desde la ficha: ningún rol de agente puede pedirlo.
