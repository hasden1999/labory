/** @type {import('next').NextConfig} */
const path = require('path');
const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

// SECURITY: never trace local runtime data, temp directories, or secrets into the standalone bundle.
// `data/` holds patient stores, SQLite databases, backups and local device state.
const SENSITIVE_TRACE_PATTERNS = [
  '**/apps/web/data/**/*',
  '**/apps/web/prisma/**/*.db',
  '**/apps/web/prisma/**/*.db-*',
  '**/apps/web/prisma/**/*.db.*',
  '**/apps/desktop/**/data/**/*',
  '**/apps/desktop/**/standalone/**/data/**/*',
  '**/.env',
  '**/.env.*',
  '**/AppData/**/*',
  '**/Temp/**/*',
  '**/*.tmp',
];

const nextConfig = {
  output: 'standalone',
  reactStrictMode: false,
  poweredByHeader: false,
  compress: true,
  productionBrowserSourceMaps: false,
  // AUD-128: Disable Next.js Image Optimization API completely (local LIMS serves static/data assets)
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['@whiskeysockets/baileys', 'qrcode', 'pino'],
  outputFileTracingRoot: path.join(__dirname, '../../'),
  outputFileTracingExcludes: {
    '*': SENSITIVE_TRACE_PATTERNS,
  },
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
  // AUD-88: Defense-in-depth security headers even on static routes bypassing Edge Middleware
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
  async rewrites() {
    if (API_URL) {
      return [
        {
          source: '/api/:path*',
          destination: `${API_URL}/:path*`,
        },
      ];
    }
    return [];
  },
};

module.exports = nextConfig;
