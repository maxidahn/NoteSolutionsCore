import type { Metadata, Viewport } from "next";
import "./globals.css";
import { COMPANY_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: { default: `${COMPANY_NAME} · HQ`, template: `%s · ${COMPANY_NAME} HQ` },
  description: "Admin central de Note Solutions: clientes, suscripciones, cobros, soporte y aprobaciones.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2f3aa8" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
