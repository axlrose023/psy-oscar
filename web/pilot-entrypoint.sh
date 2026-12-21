#!/bin/sh
set -eu
case "$PILOT_SCHEME" in
    https) ;;
    http)
        case "$PILOT_AUTHORITY" in localhost|localhost:[0-9]*|127.0.0.1|127.0.0.1:[0-9]*) ;; *) exit 1 ;; esac
        ;;
    *) exit 1 ;;
esac
if ! printf '%s\n' "$PILOT_AUTHORITY" | grep -Eq '^[A-Za-z0-9]+([.-][A-Za-z0-9]+)*(:[0-9]{1,5})?$'; then
    echo "Invalid PILOT_AUTHORITY" >&2
    exit 1
fi
envsubst '${PILOT_AUTHORITY} ${PILOT_SCHEME}' < /etc/nginx/pilot.conf.template > /tmp/nginx.conf
exec nginx -c /tmp/nginx.conf -g 'daemon off;'
