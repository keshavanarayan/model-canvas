import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    {
      name: 'strip-ifc-sourcemaps',
      transform(code, id) {
        if (id.includes('@ifc-lite/geometry')) {
          return {
            code: code.replace(/\/\/# sourceMappingURL=.*/g, ''),
            map: null,
          };
        }
      },
    },
  ],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    entries: ['index.html'],
    // Explicitly include rhino3dm to ensure it is pre-bundled correctly
    include: ['rhino3dm']
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',

    },
    fs: {
      // Allow serving files from one level up to the project root
      allow: ['..'],
    },
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 8000,
    rollupOptions: {
      input: {
        main: 'index.html',
      },
      output: {
        manualChunks: (id) => {
          if (id.includes('node_modules/three') || id.includes('three/examples')) {
            return 'vendor-three';
          }
          if (id.includes('@thatopen/components') || id.includes('@thatopen/fragments')) {
            return 'vendor-thatopen';
          }
          if (id.includes('openskp')) {
            return 'vendor-skp';
          }
          if (id.includes('mapbox-gl') || id.includes('@mapbox')) {
            return 'vendor-mapbox';
          }
          if (id.includes('@supabase')) {
            return 'vendor-supabase';
          }
        },
      },
    },
  },
});
