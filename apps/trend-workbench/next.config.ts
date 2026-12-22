import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // 禁止 next dev 在应用目录自动生成 AGENTS.md / CLAUDE.md 噪声文件。
  agentRules: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
