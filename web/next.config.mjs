/** @type {import('next').NextConfig} */
const API_ORIGIN = process.env.API_ORIGIN || 'http://localhost:4000';
export default {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone',
  // In production a reverse proxy (see Caddyfile) routes /api directly to the API; this rewrite covers dev and simple setups.
  async rewrites() { return [{ source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` }]; },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ] }];
  },
};
