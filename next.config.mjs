/** @type {import('next').NextConfig} */
const nextConfig = {
  // Compilar la auditoría sin pisar los módulos del servidor de desarrollo.
  distDir: process.env.DV_AUDIT_BUILD === '1' ? '.next-audit' : '.next',
  reactStrictMode: true,
  // El service worker de la PWA nunca se tiene que quedar viejo en el
  // navegador: si no, los celulares siguen con la version anterior.
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' }
        ]
      },
      {
        source: '/manifest.webmanifest',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json' }]
      },
      {
        source: '/admin.webmanifest',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json' }]
      }
    ];
  },
  images: {
    // Las imagenes ya estan optimizadas como .webp y servidas desde Supabase Storage CDN.
    // unoptimized: true evita que Vercel consuma el limite mensual de transformaciones (5K).
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'revrbrrzlnweuxwhpgei.supabase.co',
        pathname: '/storage/v1/object/public/**'
      }
    ]
  }
};

export default nextConfig;
