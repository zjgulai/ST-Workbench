import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";
import { APP_NAME } from "@/lib/navigation";
import { buildThemeDensityInitScript } from "@/lib/interaction/theme-density-script";

export const metadata: Metadata = {
  title: APP_NAME,
  description: "欧洲母婴社媒选词与脚本工作台",
};

const INIT_SCRIPT = buildThemeDensityInitScript();

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      data-theme="light"
      data-density="comfortable"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: INIT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
