import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function manualChunks(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined;
  if (id.includes('xlsx') || id.includes('jszip')) return 'vendor-office-sheets';
  if (id.includes('pdfjs-dist') || id.includes('pdf-lib')) return 'vendor-pdf';
  if (id.includes('docx') || id.includes('mammoth') || id.includes('pptxgenjs')) return 'vendor-docs';
  if (id.includes('monaco-editor')) return 'vendor-monaco';
  if (id.includes('maplibre-gl')) return 'vendor-map';
  if (id.includes('three')) return 'vendor-three';
  if (id.includes('marked')) return 'vendor-markdown';
  if (id.includes('react') || id.includes('scheduler')) return 'vendor-react';
  return 'vendor-misc';
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5280,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: { manualChunks },
    },
  },
});
