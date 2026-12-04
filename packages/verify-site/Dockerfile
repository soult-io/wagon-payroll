# syntax=docker/dockerfile:1
# wagon-payroll-verify — serves the pre-generated static pay-verify dashboard
# (index.html + report/) via an unprivileged nginx. The dashboard is produced by
# the pay-verify-site workflow's generator (packages/verify-site) from the
# verify-summary history; this image only serves that static output — no app
# code, no data, PII-free/synthetic, same posture as ta-verify.
#
# There is NO build stage here: the workflow generates packages/verify-site/dist
# (validated + PII-guarded) and hands it to this image via the build context;
# the image just copies it. Build context is the repo root.
#
# SECURITY: nginx runs as the non-root `nginx` user (uid 101) on port 8080. Public
# exposure, TLS and the LAN/VPN access gate are the BCN NPM's job (chunk D); this
# server is reached by the proxy over the shared docker network.
#
# Why plain Alpine + Alpine's nginx package, not nginxinc/nginx-unprivileged:
# that image installs nginx.org's nginx and pins the exact version in
# /etc/apk/world (nginx=1.30.6-r1 + nginx-module-* pins), so `apk upgrade` can
# never move it. Upstream last rebuilt 1.30-alpine on 2026-10-19, still on
# 1.30.6, and four CRITICAL nginx CVEs fixed in 1.30.7 (CVE-2026-113425,
# -121810, -123007, -123633) failed the Trivy gate. Alpine's own nginx package
# is patched with the rest of Alpine main, so `apk upgrade` reaches it. (Before
# that: 1.27 stopped receiving rebuilds in 2025-06 and its OpenSSL failed the
# gate, CVE-2026-31789.) Pin the Alpine point release; bump it deliberately.
FROM alpine:3.24.4 AS runtime
# Alpine point releases are cut every few weeks, so a fixed CVE can sit in the
# base for days (brotli-libs CVE-2026-111497, fixed in 1.2.1-r0, failed the
# Trivy gate on 2026-10-31). Take Alpine's security fixes at build time; Trivy
# still scans the exact image before it is pushed. The workflow never reuses
# this stage from cache (no-cache-filters: runtime), so this runs every build.
# The package's stock site (http.d/default.conf) is replaced below. The nginx
# user is created first with a fixed uid 101 (the package's pre-install keeps an
# existing user): left to the package, the uid depends on which system users
# exist first, and 101 is what nginx-unprivileged used. (gid 101 is Alpine's
# klogd group, so the nginx group takes the next free system gid.)
RUN apk upgrade --no-cache \
 && addgroup -S nginx \
 && adduser -S -D -H -u 101 -G nginx -h /var/lib/nginx -s /sbin/nologin nginx \
 && apk add --no-cache nginx \
 && rm -f /etc/nginx/http.d/default.conf
# The QA stack runs this read-only with tmpfs on /tmp, /var/cache/nginx and /run;
# nginx.main.conf keeps every write (pid, temp files) in /tmp, the one tmpfs a
# non-root process can write (Docker mounts the others root-owned), and logs to
# stdout/stderr.
COPY packages/verify-site/nginx.main.conf /etc/nginx/nginx.conf
COPY packages/verify-site/nginx.conf /etc/nginx/http.d/default.conf
# dist/site is the generated document set only (index.html + report/); the
# compiled generator JS lives at dist/ root and is deliberately not served.
COPY packages/verify-site/dist/site /usr/share/nginx/html
USER 101
EXPOSE 8080
STOPSIGNAL SIGQUIT
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null 2>&1 || exit 1
# -e stderr: nginx opens its compiled-in error log (/var/lib/nginx/logs/
# error.log) before it reads nginx.conf; on a read-only root that logs an alert.
CMD ["nginx", "-e", "stderr", "-g", "daemon off;"]
