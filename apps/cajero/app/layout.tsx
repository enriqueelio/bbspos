import type { Metadata, Viewport } from "next";
import {
  PwaInstallButton,
  PwaRegister,
  PwaUpdatePrompt,
} from "@bbspos/ui";
import "./globals.css";

export const metadata: Metadata = {
  title: "BBSPOS Cajero — Mostrador",
  description: "Pantalla del cajero: preparar, entregar y reporte del día.",
  applicationName: "BBSPOS Cajero",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/icon-192.png",
  },
  appleWebApp: {
    capable: true,
    title: "BBSPOS Cajero",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#0f1729",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <body className="h-dvh overflow-hidden bg-slate-950 font-sans text-slate-50 antialiased">
        {children}
        <PwaRegister />
        <PwaUpdatePrompt />
        <PwaInstallButton appName="Cajero" />
      </body>
    </html>
  );
}
