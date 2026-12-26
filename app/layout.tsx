import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Approval Intelligence — Agency WhatsApp Sign-Off Extractor",
  description:
    "Extract evidence-backed client approval records from messy WhatsApp threads with hard code guardrails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
