#!/bin/sh
# Makes the key every release is signed with: scripts/signing-key.sh KEY.p12 PASSWORD-FILE
# An installed copy only accepts updates signed with the key it was signed with itself, so keep both files.
set -eu
[ "$#" = 2 ] || { echo "Usage: $0 KEY.p12 PASSWORD-FILE" >&2; exit 2; }
[ ! -e "$1" ] || { echo "$1 is already there" >&2; exit 1; }
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
openssl rand -hex 24 > "$2"
cat > "$work/request" <<'REQUEST'
[req]
distinguished_name = name
x509_extensions = usage
prompt = no
[name]
CN = ADO Pocket
[usage]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
REQUEST
openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 9125 -config "$work/request" -keyout "$work/key.pem" -out "$work/cert.pem" 2> /dev/null
legacy=""
if openssl pkcs12 -help 2>&1 | grep -q -- -legacy; then legacy="-legacy"; fi
openssl pkcs12 -export $legacy -name "ADO Pocket" -inkey "$work/key.pem" -in "$work/cert.pem" -passout "file:$2" -out "$1"
