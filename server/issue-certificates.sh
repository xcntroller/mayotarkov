#!/bin/sh
set -eu
umask 077
storage=${MAYOTARKOV_CA_STORAGE:-/data}
certs=${MAYOTARKOV_LEAF_STORAGE:-/certs}
host=${MAYOTARKOV_HOST:?Set MAYOTARKOV_HOST to the journal hostname}
case "$host" in
    ''|*[!0-9A-Za-z.-]*|.*|*..*|*.) echo "Invalid journal hostname" >&2; exit 1 ;;
esac
case "$host" in
    *[!0-9.]*) san=DNS; check=-verify_hostname ;;
    *) san=IP; check=-verify_ip ;;
esac
private_key_matches() {
    cert_public=$(openssl x509 -in "$1" -noout -pubkey) || return 1
    key_public=$(openssl pkey -in "$2" -pubout) || return 1
    [ "$cert_public" = "$key_public" ]
}
ca=$storage/authority
if [ ! -d "$ca" ]; then
    tmp=$(mktemp -d "$storage/.issuer.XXXXXX")
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -sha256 -days 3650 \
        -subj '/CN=Mayotarkov private journal CA' -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
        -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout "$tmp/root.key" -out "$tmp/root.crt"
    mv -T "$tmp" "$ca"
fi
if ! private_key_matches "$ca/root.crt" "$ca/root.key"; then
    echo "Incomplete private CA files; restore the TLS volume from backup." >&2
    exit 1
fi
cp "$ca/root.crt" "$certs/.root.crt"
mv "$certs/.root.crt" "$certs/root.crt"

issue() {
    stage=$(mktemp -d "$certs/.leaf.XXXXXX") || return 1
    trap 'rm -rf "$stage"' EXIT
    if [ ! -s "$certs/leaf.key" ]; then
        openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$stage/leaf.key" || return 1
        mv "$stage/leaf.key" "$certs/leaf.key" || return 1
    fi
    openssl req -new -sha256 -key "$certs/leaf.key" -subj "/CN=$host" -out "$stage/leaf.csr" || return 1
    printf 'subjectAltName=%s:%s\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n' "$san" "$host" > "$stage/extensions"
    serial=$(openssl rand -hex 16) || return 1
    openssl x509 -req -sha256 -days 90 -in "$stage/leaf.csr" -CA "$ca/root.crt" -CAkey "$ca/root.key" \
        -set_serial "0x$serial" -extfile "$stage/extensions" -out "$stage/leaf.crt" || return 1
    openssl verify -CAfile "$ca/root.crt" "$stage/leaf.crt" >/dev/null || return 1
    mv "$stage/leaf.crt" "$certs/leaf.crt" || return 1
    rm -rf "$stage"
    trap - EXIT
    echo "Issued journal certificate for $host"
}

while :; do
    # verify_hostname / verify_ip fails with a nonzero exit if the hostname changed.
    if [ ! -s "$certs/leaf.key" ] || [ ! -s "$certs/leaf.crt" ] || ! private_key_matches "$certs/leaf.crt" "$certs/leaf.key" \
        || ! openssl verify "$check" "$host" -CAfile "$ca/root.crt" "$certs/leaf.crt" >/dev/null 2>&1 \
        || ! openssl x509 -checkend 2592000 -noout -in "$certs/leaf.crt" >/dev/null; then
        issue || { echo "Journal certificate issuance failed; check the clock and CA volume." >&2; exit 1; }
    fi
    [ "${1:-}" = --once ] && exit 0
    sleep 86400 &
    wait "$!"
done
