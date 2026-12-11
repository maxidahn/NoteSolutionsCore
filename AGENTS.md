<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Reglas de HQ

HQ maneja plata y acceso de clientes. Estas reglas valen para cualquier persona o agente que toque el código.

## Reglas de negocio

1. **El ciclo de vida se decide en un solo lugar:** `src/lib/lifecycle.ts` (`nextStatus`). Ninguna pantalla, ruta ni tarea calcula estados por su cuenta. Si cambia una regla, se cambia ahí y en `src/lib/lifecycle.test.ts`.
2. **La baja nunca es automática.** La tarea diaria solo la propone. La decide el dueño en Aprobaciones.
3. **El estado se cambia en HQ y después se sincroniza** con `sync()` de `src/lib/subscriptions.ts`. Los productos no deciden su propia suscripción.
4. **Las fechas usan la zona horaria del cliente** (`todayFor(country)` de `src/lib/dates.ts`), nunca la del servidor.
5. **Shopify solo suma con pedidos pagados.** `orders/paid` crea o extiende licencias (`src/lib/shopify/process.ts`). `orders/cancelled` y `refunds/create` solo crean la aprobación `shopify.revisar_reembolso`, que no cambia nada al aprobarse. Nunca se corta acceso por un aviso de Shopify: si no hay renovación, decide el ciclo de vida.
6. **Las licencias con `billingSource = SHOPIFY` no generan facturas por período** y su deuda corre desde el día siguiente a `currentPeriodEnd`. Cada pedido se aplica una sola vez (`ShopifyOrderLine.lineItemId` único) y cada aviso una vez (`ShopifyEvent.webhookId` único).
7. **Librería de productos** (`/productos`): cada producto tiene un precio de lista **mensual** por país (`ProductPrice`) y un repositorio de GitHub propio (`Product.repoUrl`, único: relación 1 a 1, sin distinguir mayúsculas). Las reglas de precio están en `src/lib/pricing.ts`.
8. **El precio de la suscripción es una foto.** Al asignar un producto se copia el precio de lista del país del cliente (anual = 12 meses) o el precio especial que ponga el dueño. Cambiar la lista **no** cambia suscripciones: solo "Aplicar precio de lista" en la ficha, con bitácora, y rige desde la próxima factura (las emitidas no cambian).
9. **Un cliente puede tener varios productos, pero una sola suscripción no cancelada de cada uno.** Se controla en `createSubscriptionAction`.
10. **Payroll tiene una instalación propia por cliente** (un proyecto de Railway por suscripción, modelo `Installation`). El alta es un proceso por pasos en `src/lib/installations` (`engine.ts` decide qué hace cada paso; `index.ts` guarda el avance, el candado y la bitácora). **Cada paso se tiene que poder repetir sin duplicar nada**: antes de crear algo en Railway, mira si ya existe. Las claves internas se generan una sola vez, antes de publicar, y nunca se regeneran. La receta de servicios (`plan.ts`) es un espejo de `deploy/railway/instalacion.json` de Payroll-base: se cambian juntas.

## Seguridad

1. **Toda página y toda acción del panel empieza con `requireOwner()`.** El `proxy.ts` solo mira si existe la cookie: no alcanza.
2. **El ingreso es solo para los mails de `OWNER_EMAILS`.** Nunca se escribe un mail en el código.
3. **Las acciones sensibles pasan por aprobaciones.** Se registran en `ACTIONS` de `src/lib/approvals.ts` y se ejecutan solo con `executeApproval()`, que llama a `exigirAprobacion()`. No hay otro camino para dar de baja, extender una gracia, anular una factura, cambiar datos de un cliente o **borrar los datos de un cliente en el producto** (`borrar_datos`: solo con la suscripción CANCELADA, y AlDía exige además que se repita su `hqRef`).
4. **No se guardan secretos en la base.** `Product.secretEnv` guarda el *nombre* de la variable de entorno, no su valor. La clave de plataforma de cada instalación de Payroll **se calcula** (`platformSecretFor`: secreto maestro + id de la suscripción) y sus claves internas van directo a Railway: HQ no se queda con ninguna. El token de Railway vive solo en `RAILWAY_API_TOKEN`. Los tokens de agentes y los links de ingreso se guardan solo como hash SHA-256.
5. **Los agentes nunca reciben secretos** ni datos que su rol no necesita. Los permisos están en `src/lib/agents/permissions.ts`. Un token puede tener menos permisos que su rol, nunca más.
6. **Las llamadas a productos van firmadas** con `PlatformClient` (HMAC-SHA256 sobre `timestamp\nMÉTODO\nruta\nsha256(cuerpo)`) y con `Idempotency-Key` en POST, PATCH y DELETE.
7. **Los avisos de Shopify se verifican** con `verifyShopifyHmac()` (HMAC-SHA256 en base64 del cuerpo crudo) y el dominio de la tienda antes de guardar nada. Del pedido se guarda solo `summarize()`: nunca dirección ni teléfono.
8. **Todo cambio deja rastro** en la bitácora con `audit()`, diciendo quién lo hizo: dueño, agente o sistema.

## Código y textos

- Los textos de la interfaz, los mails, los mensajes de error para el dueño y los commits van en **español**.
- Antes de subir cambios: `npm run typecheck`, `npm run lint` y `npm test` limpios.
- Los cambios de base se hacen con migraciones de Prisma (`prisma/migrations`), nunca a mano.
