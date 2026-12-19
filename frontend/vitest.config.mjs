export default {
  server: { fs: { allow: ['.', '../assets/icons/main_navigation'] } },
  test: {
    environment: 'jsdom',
    globals: true,
    pool: 'threads',
    setupFiles: ['./src/test/setup.ts'],
  },
}
