#!/command/with-contenv bash
# shellcheck shell=bash

# While passthrough hosts exist, the stream module listens on port 443 and the HTTPS hosts
# listen on a unix socket instead (see backend/lib/sni-passthrough.js). The host configs in
# /data remember that, but the listen directives of the baked-in default HTTPS server are part
# of the image and come back as "listen 443" whenever the container is recreated. Two listeners
# on 443 would stop nginx from starting, so put the socket back before it does.

set -e

log_info 'SNI Passthrough ...'

LISTENFILE='/etc/nginx/conf.d/include/listen-https-default.conf'

if [ -f '/data/nginx/stream/sni_passthrough.conf' ]; then
	if is_mounted "$LISTENFILE"; then
		echo "WARNING: skipping ${LISTENFILE} — mounted file" >&2
	else
		echo 'listen unix:/run/nginx/npm-https.sock ssl proxy_protocol;' > "$LISTENFILE"
		chown "$PUID:$PGID" "$LISTENFILE"
		log_info 'SNI Passthrough is active'
	fi
fi
