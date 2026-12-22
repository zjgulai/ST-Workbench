import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";
import { APP_NAME } from "@/lib/navigation";

export const metadata: Metadata = {
  title: APP_NAME,
  description: "面向全球社媒负责人与内容策略师的内容趋势观星台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
