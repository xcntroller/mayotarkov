#!/bin/sh
set -eu
case "$TARGETARCH" in
    arm64) arch=aarch64 ;;
    amd64) arch=x86_64 ;;
    *) echo "Unsupported image architecture: $TARGETARCH" >&2; exit 1 ;;
esac
root=/rootfs
mkdir -p "$root/etc/apk/keys"
cp -L /usr/share/apk/keys/"$arch"/*.pub "$root/etc/apk/keys/"
cp /etc/apk/repositories "$root/etc/apk/"
# Package scripts would execute target binaries on the build host. The runtime
# needs no service registration or package-manager triggers.
apk --root "$root" --arch "$arch" --initdb --no-scripts --no-cache add "$@" ca-certificates-bundle
cp /etc/alpine-release "$root/etc/alpine-release"
cp /etc/os-release "$root/etc/os-release"
printf 'root:x:0:0:root:/root:/sbin/nologin\njournal:x:10001:10001:Journal:/app:/sbin/nologin\ntls:x:10002:10002:HTTPS:/tmp:/sbin/nologin\n' > "$root/etc/passwd"
printf 'root:x:0:\njournal:x:10001:\ntls:x:10002:\n' > "$root/etc/group"
if [ -e "$root/usr/bin/python3" ] || [ -L "$root/usr/bin/python3" ]; then
    ln -sf python3 "$root/usr/bin/python"
    mkdir -p "$root/var/lib/mayotarkov"
    chown 10001:10001 "$root/var/lib/mayotarkov"
    chmod 700 "$root/var/lib/mayotarkov"
else
    # busybox's normal applet-link trigger was deliberately skipped above.
    for command in sh mkdir cp mv rm sleep mktemp; do
        [ -e "$root/bin/$command" ] || ln -sf busybox "$root/bin/$command"
    done
    mkdir -p "$root/data" "$root/certs"
    chown 10002:10002 "$root/data" "$root/certs"
    chmod 700 "$root/data" "$root/certs"
fi
