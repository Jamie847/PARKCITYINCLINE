import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The image optimizer only needs our own photos. Refuse every other path.
  images: { localPatterns: [{ pathname: "/images/**", search: "" }] },
};

export default nextConfig;
