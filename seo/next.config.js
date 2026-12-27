const path = require('path');

// The brand registry lives at the repo root (../brand.registry.json): the
// build must be allowed to read one level up, and the standalone output must
// trace from there.
const repoRoot = path.join(__dirname, '..');

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  turbopack: { root: repoRoot },
  outputFileTracingRoot: repoRoot,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'dumuwaks.co.ke',
      },
      {
        protocol: 'https',
        hostname: 'api.ementech.co.ke',
      },
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
    ],
  },
  async rewrites() {
    return [
      // Proxy API calls to the backend
      {
        source: '/api/:path*',
        destination: 'https://dumuwaks.co.ke/api/:path*',
      },
    ];
  },
};

module.exports = nextConfig;
