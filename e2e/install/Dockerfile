# Virgin-environment install/use test for ONE agent host (AGENT=pi|claude|opencode).
# Build context: e2e/install (run.sh stages .artifacts/ first).
ARG AGENT=pi
FROM node:22-bookworm-slim

ARG AGENT
ARG PI_CLI_VERSION=latest
ARG CLAUDE_CLI_VERSION=latest
ENV AGENT=${AGENT}
ENV DEBIAN_FRONTEND=noninteractive

# A stock Node image plus the utilities the hosts' official installers need, plus the one
# runtime the shipped default backend requires: DEFAULT_REPL is `lua`, so a machine without a
# Lua interpreter cannot execute anything (the tool then answers RF-08 with an install hint).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git tar gzip xz-utils unzip procps lua5.4 python3 \
 && rm -rf /var/lib/apt/lists/*

# 1. The agent, through its own public installer.
RUN case "$AGENT" in \
      pi) npm install -g @earendil-works/pi-coding-agent@${PI_CLI_VERSION} ;; \
      claude) npm install -g @anthropic-ai/claude-code@${CLAUDE_CLI_VERSION} ;; \
      opencode) curl -fsSL https://opencode.ai/v2/install | bash \
                && ln -sf /root/.opencode/bin/opencode /usr/local/bin/opencode ;; \
      *) echo "unsupported AGENT=$AGENT" >&2; exit 1 ;; \
    esac

# 2. The artifacts under test: the exact npm tarball `npm publish` would upload, plus
#    the two plugin bundles exactly as they ship in the repository.
COPY .artifacts/polyrepl.tgz /tmp/polyrepl.tgz
COPY .artifacts/plugin/ /dist-artifacts/plugin/
COPY .artifacts/plugin-opencode/ /dist-artifacts/plugin-opencode/
COPY .artifacts/marketplace/ /dist-artifacts/marketplace/
COPY verify/ /verify/

# No network provisioning of Julia/SBCL inside the test container; narratives off (no model).
ENV POLYREPL_AUTOINSTALL_BINARIES=0
ENV POLYREPL_CLM=0

RUN mkdir -p /opt/pkgs/polyrepl \
 && tar xzf /tmp/polyrepl.tgz -C /opt/pkgs/polyrepl --strip-components=1 \
 && chmod +x /verify/entry.sh

WORKDIR /work
ENTRYPOINT ["/verify/entry.sh"]
