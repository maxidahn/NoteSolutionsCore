// Servicio cron de Railway: llama a la tarea diaria del servicio web.
import "dotenv/config";

async function main() {
  const url = `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/api/cron/daily`;
  const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` } });
  console.log(res.status, await res.text());
  if (!res.ok) process.exit(1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
