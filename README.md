# Note Solutions · HQ

HQ es el admin central de Note Solutions. Es la fuente de verdad de los **clientes**, los **productos que tiene asignados cada uno** (AlDía, Payroll), sus **suscripciones, vencimientos y cobros**, los **tickets de soporte**, las **aprobaciones** y la **bitácora**.

Los productos no deciden nada sobre la suscripción: HQ calcula el estado de cada cliente y se lo manda al producto por su API de plataforma firmada. Los agentes (Gerente General, Contact Center, Pagos) no tocan ni los productos ni los cobros: le piden las acciones a HQ con un token y permisos por rol. Toda acción sensible queda frenada hasta que la aprueba el dueño.

```
Agentes ──(token + permiso por rol)──▶ HQ ──(firma HMAC + idempotencia)──▶ AlDía / Payroll
                                       ▲
                          Dueño: aprueba y decide
```

## Qué hace

- **Inicio**: cobrado contra facturado del mes, clientes por estado, vencimientos de los próximos 7 días, facturas vencidas, aprobaciones pendientes, tickets abiertos y errores de sincronización.
- **Clientes**: lista con filtros (texto, país, estado) y alta. *Vincular existente* conecta a HQ una inmobiliaria que ya existía en AlDía sin pasar por HQ.
- **Shopify**: qué SKU de la tienda corresponde a qué producto y plan, los últimos avisos recibidos (con *Reprocesar* para los que fallaron) y los datos para conectar la tienda.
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

## Instalaciones de Payroll (alta automática)

Payroll no es compartido: **cada cliente tiene su instalación propia**, un proyecto de Railway con su base, sus archivos y sus claves. Los datos de un cliente nunca conviven con los de otro.

Al asignarle Payroll a un cliente, HQ hace el alta sola en 11 pasos (5 a 10 minutos) y el avance se ve en la ficha del cliente:

1. Crea el proyecto en Railway, sus siete servicios, los dos discos de datos y la dirección web.
2. Genera claves nuevas para esa instalación y publica la aplicación desde el repositorio del producto (Librería de productos).
3. Espera a que arranque y a que la instalación conteste.
4. Crea al administrador del cliente por la puerta de plataforma (`POST /api/platform/instance`) y guarda la dirección en la suscripción.
5. Le manda el **correo de bienvenida** con la dirección, su usuario y un enlace de un solo uso (24 horas) para definir la contraseña.

Lo que conviene saber:

- **Si un paso falla**, el alta se detiene y la ficha muestra en qué paso y por qué. *Reintentar* sigue desde ahí: nunca crea dos veces lo mismo.
- **Si HQ se reinicia a mitad de un alta**, se retoma sola al abrir la ficha del cliente o en la tarea diaria (como mucho 5 minutos después).
- **Estado, uso y exportación** van contra la instalación de ese cliente, igual que en AlDía (*Sincronizar*, *Exportar datos*).
- **Borrar los datos** (suscripción dada de baja + aprobación) cierra la instalación y le pide a Railway que borre el proyecto, con sus 48 horas de gracia.
- **Ninguna clave se guarda en HQ.** La clave de plataforma de cada instalación se calcula a partir de `PAYROLL_PLATFORM_SECRET` y el id de la suscripción. Por eso ese secreto **no se cambia**: si cambia, HQ deja de poder entrar a las instalaciones ya creadas.
- Una suscripción de Payroll anterior (dada de alta a mano) sigue igual; en su ficha aparece *Crear instalación* por si se la quiere pasar a una propia.
- El estado de la configuración se ve en *Productos → Payroll → Alta automática*.

El contrato de la puerta está en `docs/PLATAFORMA.md` del repositorio Payroll-base.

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
| Baja aprobada y después **borrado aprobado** | CANCELADA + datos borrados | AlDía borra la inmobiliaria; Payroll cierra la instalación y se borra su proyecto de Railway. Solo aceptan si está CANCELADA y si HQ repite su referencia |

Antes de pedir el borrado, conviene descargar *Exportar datos* para entregárselos al cliente.

## Variables de entorno

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | PostgreSQL de HQ (propio, separado de los productos) |
| `OWNER_EMAILS` | Mails que pueden entrar a HQ, separados por coma. Nunca se escriben en el código |
| `APP_URL` | URL pública de HQ (para los links de ingreso) |
| `RESEND_API_KEY` | Envío de mails. Sin esta variable, los mails se escriben en la consola |
| `EMAIL_FROM` | Remitente, por ejemplo `Note Solutions <avisos@tudominio.com>` |
| `CRON_SECRET` | Secreto de la tarea diaria |
| `ALDIA_API_URL` | URL de la instalación compartida de AlDía |
| `ALDIA_PLATFORM_SECRET` | Mismo valor que `PLATFORM_SECRET` en AlDía |
| `PAYROLL_PLATFORM_SECRET` | Secreto maestro de Payroll: de él sale la clave de cada instalación. Largo, al azar, y **no se cambia** |
| `RAILWAY_API_TOKEN` | Token de Railway (del espacio de trabajo donde viven las instalaciones) para crear y borrar los proyectos de los clientes |
| `RAILWAY_WORKSPACE_ID` | Id del espacio de trabajo de Railway donde se crean los proyectos |
| `SHOPIFY_WEBHOOK_SECRET` | Secreto de la app de Shopify con el que se firman los avisos. Sin esta variable, `/api/webhooks/shopify` responde 404 |
| `SHOPIFY_SHOP_DOMAIN` | Dominio `*.myshopify.com` de la tienda. Los avisos de otra tienda se rechazan |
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

## Pedidos de Shopify

Shopify cobra la suscripción (Shopify Subscriptions) y el cliente la gestiona desde su cuenta de Shopify. HQ sigue siendo la fuente de verdad y trabaja **solo con pedidos pagados**:

- **Primera compra** de un SKU: crea el cliente (si no existe), la licencia con *cobra Shopify*, una factura pagada y su pago, y da el alta en el producto. En AlDía crea la inmobiliaria e invita al mail del comprador. En Payroll empieza a crear la instalación propia del cliente y le manda el correo de bienvenida al terminar.
- **Cada renovación pagada** extiende *pagado hasta* desde la fecha mayor entre el *pagado hasta* vigente y hoy, por los meses del SKU.
- **Si no llega la renovación**, corre el ciclo de vida de siempre contando desde el día siguiente a *pagado hasta*. HQ no genera facturas por período para estas licencias.
- **Cancelaciones y reembolsos no cortan nada**: crean una aprobación *Revisar reembolso de Shopify* para que el dueño decida (aprobarla no cambia nada; la baja o la anulación se piden aparte).
- El cliente se busca por su id de cliente de Shopify y, si no está, por el mail de contacto.
- Cada pedido se aplica una sola vez (por línea del pedido) y cada aviso se cuenta una vez (por `X-Shopify-Webhook-Id`). Se guarda la moneda del pedido.
- Un SKU sin mapear deja el aviso en **Error** con el texto *SKU sin mapear*: se mapea en la pantalla Shopify y se aprieta *Reprocesar*.
- Del pedido se guarda solo lo necesario (id, nombre, mail, empresa, país, moneda, líneas). Nunca dirección ni teléfono.

Para conectar la tienda:

1. En el Dev Dashboard de Shopify, crear una app para la tienda con el permiso `read_orders` e instalarla.
2. Suscribir los temas `orders/paid`, `orders/cancelled` y `refunds/create` a `APP_URL/api/webhooks/shopify` (formato JSON). Cualquier otro tema responde 200 y se ignora.
3. Cargar en HQ `SHOPIFY_WEBHOOK_SECRET` (el secreto de la app) y `SHOPIFY_SHOP_DOMAIN`.
4. En la pantalla **Shopify**, cargar cada SKU con su producto, plan, meses que paga y límite de propiedades.

## Vincular una inmobiliaria existente

*Clientes → Vincular existente* lista las inmobiliarias de AlDía que no tienen referencia de HQ. Por cada una se cargan los datos del cliente, el plan, el precio, quién cobra (HQ o Shopify), el estado y hasta cuándo está pagada. Al vincular, HQ crea el cliente y la licencia, AlDía guarda la referencia (`POST /api/platform/organizations/:id/link`, responde 409 si ya estaba vinculada a otra) y se le manda el estado. Si AlDía rechaza el vínculo, HQ no deja nada creado. Solo el dueño puede vincular y queda en la bitácora.

## Desplegar en Railway

1. Un proyecto nuevo con **PostgreSQL** y un servicio **web** conectado a este repositorio. `railway.json` ya define build, arranque (aplica las migraciones) y el chequeo de salud en `/api/health`.
2. En el servicio web, cargar las variables de la tabla. `DATABASE_URL` se toma del Postgres del proyecto.
3. Un servicio **cron** con el mismo repositorio, comando `npm run cron` y horario diario (por ejemplo `0 9 * * *`, 6 de la mañana en Argentina). Necesita `APP_URL` y `CRON_SECRET`.
4. En AlDía, cargar `PLATFORM_SECRET` con el mismo valor que `ALDIA_PLATFORM_SECRET`.
5. Para Shopify, cargar `SHOPIFY_WEBHOOK_SECRET` y `SHOPIFY_SHOP_DOMAIN` (ver *Pedidos de Shopify*).
6. Para el alta automática de Payroll, cargar `PAYROLL_PLATFORM_SECRET`, `RAILWAY_API_TOKEN` y `RAILWAY_WORKSPACE_ID` (ver *Instalaciones de Payroll*). El espacio de trabajo de Railway tiene que tener acceso al repositorio de Payroll en GitHub.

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
