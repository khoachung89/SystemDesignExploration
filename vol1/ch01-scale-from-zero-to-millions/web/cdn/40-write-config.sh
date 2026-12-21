#!/bin/sh
# Runs at container start (nginx image, /docker-entrypoint.d). Writes the
# runtime config, so one image works in every environment.
set -eu
cat > /usr/share/nginx/html/config.js <<JS
window.__APP_CONFIG__ = { apiBase: "${API_BASE:-}" };
JS
echo "config.js: apiBase=${API_BASE:-(same origin)}"
