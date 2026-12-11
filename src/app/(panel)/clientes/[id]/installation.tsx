import type { Installation } from "@prisma/client";
import { AutoRefresh } from "@/components/auto-refresh";
import { btn } from "@/components/ui";
import { formatDateTime } from "@/lib/dates";
import { PASOS, pasoIndex } from "@/lib/installations/plan";
import { resendWelcomeAction, retryInstallationAction } from "../../actions";

/** Avance del alta de la instalación propia de una suscripción, con reintento y correo de bienvenida. */
export function InstallationPanel({ installation: i, productName, adminEmail }: { installation: Installation; productName: string; adminEmail: string }) {
  const index = pasoIndex(i.step);
  const label = PASOS[index].label;

  if (i.status === "PENDIENTE" || i.status === "EN_CURSO") {
    return (
      <div className="mt-3 rounded-xl bg-brand-soft px-3 py-3 text-sm" data-testid="instalacion" data-status={i.status}>
        <AutoRefresh />
        <p className="font-semibold">
          Creando la instalación de {productName} · paso {index + 1} de {PASOS.length}
        </p>
        <p className="text-muted">{label}…</p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={PASOS.length} aria-valuenow={index}>
          <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.max(4, Math.round((index / PASOS.length) * 100))}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted">Tarda entre 5 y 10 minutos. Podés cerrar esta página: el alta sigue sola y el avance queda acá.</p>
      </div>
    );
  }

  if (i.status === "ERROR") {
    return (
      <div className="mt-3 rounded-xl bg-bad-soft px-3 py-3 text-sm" data-testid="instalacion" data-status="ERROR">
        <p className="font-semibold text-bad">
          El alta se detuvo en el paso {index + 1} de {PASOS.length}: {label.toLowerCase()}
        </p>
        <p className="mt-1 break-words">{i.lastError ?? "Error sin detalle."}</p>
        <form action={retryInstallationAction} className="mt-2">
          <input type="hidden" name="installationId" value={i.id} />
          <button className={btn.secondary} type="submit">Reintentar</button>
        </form>
        <p className="mt-2 text-xs text-muted">Reintentar sigue desde este paso: no vuelve a crear lo que ya está hecho.</p>
      </div>
    );
  }

  if (i.status === "ELIMINADA") {
    return (
      <p className="mt-3 rounded-xl bg-canvas px-3 py-2 text-sm text-muted" data-testid="instalacion" data-status="ELIMINADA">
        La instalación se cerró y su proyecto de Railway quedó programado para borrarse.
      </p>
    );
  }

  return (
    <div className="mt-3 rounded-xl bg-ok-soft px-3 py-3 text-sm" data-testid="instalacion" data-status="LISTA">
      <p className="font-semibold">Instalación lista</p>
      {i.url && (
        <a href={i.url} target="_blank" rel="noreferrer noopener" className="break-all text-brand hover:underline">
          {i.url} ↗
        </a>
      )}
      <p className="mt-2 text-xs text-muted">
        {i.inviteSentAt
          ? `Correo de bienvenida enviado a ${adminEmail} el ${formatDateTime(i.inviteSentAt)}.`
          : `Correo de bienvenida sin enviar a ${adminEmail}.`}
        {i.inviteError && <span className="block text-bad">{i.inviteError}</span>}
      </p>
      <form action={resendWelcomeAction} className="mt-2">
        <input type="hidden" name="installationId" value={i.id} />
        <button className={btn.secondary + " h-8"} type="submit">{i.inviteSentAt ? "Enviar de nuevo" : "Enviar correo de bienvenida"}</button>
      </form>
      <p className="mt-2 text-xs text-muted">El correo lleva un enlace de un solo uso para que el administrador defina su contraseña. Sirve hasta que entra por primera vez.</p>
    </div>
  );
}
