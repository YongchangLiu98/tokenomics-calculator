import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tokenomics Calculator",
  description: "连接实时模型价格、推理吞吐与基础设施成本，计算 AI Factory 的收入、利润和盈亏平衡点。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
