// Tarea diaria de HQ: facturas, vencidas, estados, sincronización con productos y aprobaciones vencidas.
import { db } from "./db";
import { SYSTEM } from "./audit";
import { ensureProducts } from "./catalog";
import { generateInvoices, markOverdue } from "./billing";
import { expireApprovals } from "./approvals";
import { recompute, type RecomputeResult } from "./subscriptions";
import { adapterFor } from "./products";
import { resumeInstallations } from "./installations";

export async function runDaily(today?: Date) {
  const startedAt = Date.now();
  await ensureProducts();
  const expired = await expireApprovals();
  const invoices = await generateInvoices(SYSTEM, today);
  const overdue = await markOverdue(today);
  const subs = await db.subscription.findMany({ where: { status: { not: "CANCELADA" } }, select: { id: true } });
  const results: RecomputeResult[] = [];
  const errors: { subscriptionId: string; error: string }[] = [];
  for (const s of subs) {
    try {
      results.push(await recompute(s.id, SYSTEM, { today }));
    } catch (e) {
      errors.push({ subscriptionId: s.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  // Altas de instalaciones que quedaron a medio camino (por ejemplo, si HQ se reinició).
  const installationsResumed = await resumeInstallations(SYSTEM).catch(() => -1);
  // Conexión con cada producto: deja en el log de la tarea diaria si HQ llega a su API.
  const products = await Promise.all(
    (await db.product.findMany({ orderBy: { code: "asc" } })).map(async (p) => ({ code: p.code, ...(await adapterFor(p).health(p)) })),
  );
  return {
    ok: errors.length === 0,
    products,
    installationsResumed,
    ms: Date.now() - startedAt,
    approvalsExpired: expired,
    invoicesCreated: invoices,
    invoicesOverdue: overdue,
    subscriptions: results.length,
    changed: results.filter((r) => r.from !== r.to).map((r) => ({ id: r.subscriptionId, from: r.from, to: r.to, synced: r.synced, syncError: r.syncError })),
    syncErrors: results.filter((r) => r.syncError).length,
    cancellationsProposed: results.filter((r) => r.proposedCancel).length,
    errors,
  };
}
