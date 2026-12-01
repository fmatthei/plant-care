import { defineConfig } from 'vite'
export default defineConfig({
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    rollupOptions: {
      input: 'index.html',
      output: {
        // Keep supabase-js in its own file so an app update doesn't make phones
        // re-download the library (its file name only changes with its version).
        manualChunks(id) {
          if (id.includes('node_modules/@supabase/')) return 'supabase';
        },
      },
    },
  },
})
