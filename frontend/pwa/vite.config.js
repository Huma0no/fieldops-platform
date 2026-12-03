import 'dotenv/config';

export default {
  css: {
    postcss: {},
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // The API port comes from the root .env, so a worktree with its own server follows it.
      '/api': `http://localhost:${process.env.PORT || 3001}`,
    },
  },
};
