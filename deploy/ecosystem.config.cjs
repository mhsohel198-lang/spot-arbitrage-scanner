module.exports = {
  apps: [
    {
      name: 'spot-scanner-backend',
      cwd: '../backend',
      script: '.venv/bin/uvicorn',
      args: 'app.main:app --host 0.0.0.0 --port 8000 --ws-ping-interval 20',
      interpreter: 'none',
      autorestart: true,
      max_restarts: 1000,
      restart_delay: 3000,
      max_memory_restart: '1G',
      env: {
        PYTHONUNBUFFERED: '1',
      },
    },
  ],
};
