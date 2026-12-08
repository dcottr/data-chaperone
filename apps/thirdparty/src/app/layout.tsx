import "~/styles/globals.css";

import { type Metadata } from "next";
import { Geist } from "next/font/google";

import { DemoOverlay } from "~/app/_components/demo-overlay";
import { TRPCReactProvider } from "~/trpc/react";

export const metadata: Metadata = {
  title: "Third-party app",
  description: "Sample third-party integrator for the Chaperone demo.",
  icons: [{ rel: "icon", url: "/favicon.ico" }],
};

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${geist.variable}`}>
      <body>
        <TRPCReactProvider>{children}</TRPCReactProvider>
        <DemoOverlay />
      </body>
    </html>
  );
}
