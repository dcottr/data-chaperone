import "~/styles/globals.css";

import { type Metadata } from "next";
import { Geist } from "next/font/google";

import { DemoOverlay } from "~/app/_components/demo-overlay";
import { Shell } from "~/app/_components/shell";
import { env } from "~/env";
import { TRPCReactProvider } from "~/trpc/react";

export const metadata: Metadata = {
  title: "Chaperone",
  description: "Policy middleware for third-party access to Google Calendar.",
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
        <TRPCReactProvider>
          <Shell>{children}</Shell>
        </TRPCReactProvider>
        {env.NEXT_PUBLIC_DEMO_OVERLAY !== "off" && (
          <DemoOverlay resetUrl="/api/demo/reset-all" />
        )}
      </body>
    </html>
  );
}
