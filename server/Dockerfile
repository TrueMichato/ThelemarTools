FROM node:24.20.0-bookworm-slim@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e AS dependencies

ARG NPM_REGISTRY=https://registry.npmjs.org/

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm config set registry "${NPM_REGISTRY}" \
	&& npm ci --omit=dev --ignore-scripts \
		--fetch-retries=5 \
		--fetch-retry-mintimeout=2000 \
		--fetch-retry-maxtimeout=60000 \
	&& npm cache clean --force

FROM node:24.20.0-bookworm-slim@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e AS runtime

ARG VCS_REF=unknown
ARG VERSION=dev
ARG MIN_PCRE2_VERSION=10.42-1+deb12u1
ARG MIN_PERL_BASE_VERSION=5.36.0-7+deb12u4
ARG MIN_APT_VERSION=2.6.2
ARG MIN_PAM_VERSION=1.5.2-6+deb12u3
ARG MIN_ZSTD_VERSION=1.5.4+dfsg2-5+deb12u1
ARG MIN_ZLIB_VERSION=1:1.2.13.dfsg-1+deb12u1

LABEL org.opencontainers.image.source="https://github.com/TrueMichato/ThelemarTools" \
	org.opencontainers.image.revision="${VCS_REF}" \
	org.opencontainers.image.version="${VERSION}" \
	org.opencontainers.image.title="ThelemarTools Campaign Hub BFF"

ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
	&& apt-get install --yes --no-install-recommends libpcre2-8-0 perl-base \
		apt libapt-pkg6.0 libpam-modules libpam-modules-bin libpam-runtime libpam0g libzstd1 zlib1g \
	&& actual_pcre2="$(dpkg-query -W -f='${Version}' libpcre2-8-0)" \
	&& { dpkg --compare-versions "$actual_pcre2" ge "$MIN_PCRE2_VERSION" \
		|| { printf 'libpcre2-8-0 %s is below required minimum %s\n' "$actual_pcre2" "$MIN_PCRE2_VERSION" >&2; exit 1; }; } \
	&& actual_perl="$(dpkg-query -W -f='${Version}' perl-base)" \
	&& { dpkg --compare-versions "$actual_perl" ge "$MIN_PERL_BASE_VERSION" \
		|| { printf 'perl-base %s is below required minimum %s\n' "$actual_perl" "$MIN_PERL_BASE_VERSION" >&2; exit 1; }; } \
	&& for pkg in apt libapt-pkg6.0; do \
		actual="$(dpkg-query -W -f='${Version}' "$pkg")" || exit 1; \
		dpkg --compare-versions "$actual" ge "$MIN_APT_VERSION" \
			|| { printf '%s %s is below required minimum %s\n' "$pkg" "$actual" "$MIN_APT_VERSION" >&2; exit 1; }; \
	done \
	&& for pkg in libpam-modules libpam-modules-bin libpam-runtime libpam0g; do \
		actual="$(dpkg-query -W -f='${Version}' "$pkg")" || exit 1; \
		dpkg --compare-versions "$actual" ge "$MIN_PAM_VERSION" \
			|| { printf '%s %s is below required minimum %s\n' "$pkg" "$actual" "$MIN_PAM_VERSION" >&2; exit 1; }; \
	done \
	&& actual_zstd="$(dpkg-query -W -f='${Version}' libzstd1)" \
	&& { dpkg --compare-versions "$actual_zstd" ge "$MIN_ZSTD_VERSION" \
		|| { printf 'libzstd1 %s is below required minimum %s\n' "$actual_zstd" "$MIN_ZSTD_VERSION" >&2; exit 1; }; } \
	&& actual_zlib="$(dpkg-query -W -f='${Version}' zlib1g)" \
	&& { dpkg --compare-versions "$actual_zlib" ge "$MIN_ZLIB_VERSION" \
		|| { printf 'zlib1g %s is below required minimum %s\n' "$actual_zlib" "$MIN_ZLIB_VERSION" >&2; exit 1; }; } \
	&& rm -rf /var/lib/apt/lists/* \
	&& groupadd --system --gid 10001 hub \
	&& useradd --system --uid 10001 --gid hub --home-dir /app --shell /usr/sbin/nologin hub \
	&& rm -rf \
		/usr/local/lib/node_modules \
		/usr/local/bin/corepack \
		/usr/local/bin/npm \
		/usr/local/bin/npx \
		/usr/local/bin/yarn \
		/usr/local/bin/yarnpkg \
		/opt/yarn-v*

COPY --from=dependencies --chown=hub:hub /app/node_modules ./node_modules
COPY --chown=hub:hub package.json ./
COPY --chown=hub:hub server ./server
COPY --chown=hub:hub js/hub/hub-json-patch.js ./js/hub/hub-json-patch.js
COPY --chown=hub:hub js/hub/hub-carry-authority.js ./js/hub/hub-carry-authority.js
COPY --chown=hub:hub js/hub/hub-carry-contract.js ./js/hub/hub-carry-contract.js
COPY --chown=hub:hub js/hub/hub-capabilities.js ./js/hub/hub-capabilities.js
COPY --chown=hub:hub js/hub/hub-campaign-rules.js ./js/hub/hub-campaign-rules.js
COPY --chown=hub:hub js/hub/hub-content-policy.js ./js/hub/hub-content-policy.js
COPY --chown=hub:hub js/hub/hub-brew-summary.js ./js/hub/hub-brew-summary.js
COPY --chown=hub:hub js/hub/hub-campaign-rule-evaluator.js ./js/hub/hub-campaign-rule-evaluator.js
COPY --chown=hub:hub js/hub/hub-character-view.js ./js/hub/hub-character-view.js
COPY --chown=hub:hub js/hub/hub-effect-groups.js ./js/hub/hub-effect-groups.js
COPY --chown=hub:hub js/hub/hub-effect-presentation.js ./js/hub/hub-effect-presentation.js
COPY --chown=hub:hub js/hub/hub-healing-word-spells.js ./js/hub/hub-healing-word-spells.js
COPY --chown=hub:hub js/hub/hub-lay-on-hands.js ./js/hub/hub-lay-on-hands.js
COPY --chown=hub:hub js/hub/hub-inventory-contract.js ./js/hub/hub-inventory-contract.js
COPY --chown=hub:hub js/hub/hub-inventory-equivalence.js ./js/hub/hub-inventory-equivalence.js
COPY --chown=hub:hub js/hub/hub-multi-target-operations.js ./js/hub/hub-multi-target-operations.js
COPY --chown=hub:hub js/hub/hub-reviewed-peer-spells.js ./js/hub/hub-reviewed-peer-spells.js
COPY --chown=hub:hub js/hub/hub-roll-history.js ./js/hub/hub-roll-history.js
COPY --chown=hub:hub js/hub/hub-semantic-hp.js ./js/hub/hub-semantic-hp.js
COPY --chown=hub:hub js/hub/hub-semantic-operations.js ./js/hub/hub-semantic-operations.js
COPY --chown=hub:hub js/hub/hub-source-costs.js ./js/hub/hub-source-costs.js
COPY --chown=hub:hub js/hub/hub-store-error.js ./js/hub/hub-store-error.js
# Character projections read derived statistics from the authoritative Character Sheet
# calculation rather than reimplementing it, so the server needs those modules. All five
# are pure JavaScript on this path; `lib/ace.js` is behind a lazy import that the server
# never reaches.
COPY --chown=hub:hub js/parser.js ./js/parser.js
COPY --chown=hub:hub js/utils.js ./js/utils.js
COPY --chown=hub:hub js/charactersheet/charactersheet-state.js ./js/charactersheet/charactersheet-state.js
COPY --chown=hub:hub js/charactersheet/charactersheet-class-utils.js ./js/charactersheet/charactersheet-class-utils.js
COPY --chown=hub:hub js/rules/rules-critical-rolls.js ./js/rules/rules-critical-rolls.js
COPY --chown=hub:hub js/rules/rules-exhaustion.js ./js/rules/rules-exhaustion.js
COPY --chown=hub:hub js/rules/rules-linguistics.js ./js/rules/rules-linguistics.js

USER 10001:10001
EXPOSE 5052

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
	CMD ["node", "-e", "fetch('http://127.0.0.1:5052/api/live').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "server/src/index.js"]
