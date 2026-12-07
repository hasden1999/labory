// Batch 6 (AUD-105): Safe single-instance SQLite + Baileys PM2 configuration (no cluster mode, no obsolete apps/server)
module.exports = {
  apps: [
    {
      name: 'labryo-web-app',
      cwd: './apps/web',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 127.0.0.1 -p 8080',
      instances: 1, // CRITICAL: SQLite single-writer + Baileys WhatsApp require strictly 1 instance (fork mode)
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        PORT: 8080,
      },
    },
  ],
};
