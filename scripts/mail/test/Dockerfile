FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN echo "postfix postfix/main_mailer_type select No configuration" | debconf-set-selections \
 && apt-get update -qq && apt-get install -y -qq --no-install-recommends postfix dovecot-core dovecot-imapd python3 bsdutils ca-certificates >/dev/null \
 && rm -rf /var/lib/apt/lists/*
RUN groupadd -g 5000 vmail && useradd -u 5000 -g vmail -d /var/mail/vhosts -s /usr/sbin/nologin vmail || true
RUN printf "compatibility_level = 3.6\ninet_interfaces = loopback-only\nmydestination = localhost\nmaillog_file = /var/log/postfix.log\n" > /etc/postfix/main.cf && touch /etc/dovecot/passwd && chown dovecot:dovecot /etc/dovecot/passwd
# For the sudo path test: the app user and the real sudoers rule.
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends sudo >/dev/null && rm -rf /var/lib/apt/lists/* \
 && useradd -r -s /usr/sbin/nologin appuser
