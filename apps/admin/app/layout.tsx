import type { Metadata, Viewport } from "next";
import {
  PwaInstallButton,
  PwaRegister,
  PwaUpdatePrompt,
  Toaster,
} from "@bbspos/ui";
import "./globals.css";

export const metadata: Metadata = {
  title: "BBSPOS Admin — Panel del restaurante",
  description: "Panel de administración de BBSPOS Drinks.",
  applicationName: "BBSPOS Admin",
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
    title: "BBSPOS Admin",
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
      <body className="min-h-screen font-sans antialiased">
        {children}
        <Toaster />
        <PwaRegister />
        <PwaUpdatePrompt />
        <PwaInstallButton appName="Admin" />
      </body>
    </html>
  );
}
