# PROOVRA — the monitoring stack

## What was actually wrong

The repository carried 32 alert rules and 13 dashboards, and the previous
release matrix recorded monitoring as **FAIL (not wired)** on the grounds that
nothing evaluated them. Exercising it on 2026-09-24 found that description too
generous in one direction and wrong in another.

**The rules could not be loaded by any Grafana at all.** Provisioning aborts on
the first one:

```
Failed to provision alerting
error="alert rules: invalid alert query api_down:
[alerting.alert-rule.invalidRelativeTime]
Invalid alert rule query api_down: invalid relative time range [From: 0s, To: 0s]"
```

Every query was missing `relativeTimeRange`. A file that cannot be provisioned
is not a set of alert rules; it is a document that resembles one.

**The comparisons filtered instead of returning a boolean.**
`avg_over_time(up{job="proovra-api"}[2m]) < 0.5` returns the value of `up` —
which is **0** when the API is down — and Grafana reads 0 as "not firing". The
single most important rule in the file was written so that it stayed silent
during exactly the outage it exists to report. Now `< bool 0.5`, which returns
1.

**`or` chains dropped every arm but the first.** With label-less 1/0 arms,
`a or b` returns `a` alone, so six multi-condition rules were quietly
single-condition rules. They now sum their arms: any true arm makes the total
non-zero.

**Every rule paged on an empty database.** Grafana's default `noDataState`
turns NoData into a firing alert, and most of these rules query counters that
have no series until their first increment. Measured: a cold start with nothing
scraped yet delivered **21 alerts**. After setting `noDataState: OK` on the 30
counter-based rules, the same cold start delivers **0**. The two `up{...}`
rules keep `noDataState: Alerting`, because there NoData means the scraper lost
the target, which is the outage.

## What now exists

| file | role |
|---|---|
| `infra/prometheus/prometheus.yml` | scrape config; the job names are load-bearing because the rules name them |
| `infra/grafana/provisioning/datasources/prometheus.yml` | data source pinned to `uid: prometheus`, which every rule references |
| `infra/grafana/provisioning/dashboards/proovra.yml` | loads the 13 dashboards that nothing loaded |
| `infra/grafana/provisioning/alerting/contact-points.yaml` | the destination, from `PROOVRA_ALERT_WEBHOOK_URL` |
| `infra/grafana/provisioning/alerting/notification-policies.yaml` | grouping, repeat, and a faster path for `severity=critical` |
| `infra/docker/docker-compose.monitoring.yml` | Prometheus + Grafana + redis-exporter, loopback-bound |

It runs as its own project, joined to the production network. Do not merge it
with `docker-compose.prod.yml`: this document used to say to, and under the
overlay's old project name that started a second API, worker, Redis and Caddy.

On the host:

1. Put the same value as `METRICS_SCRAPE_TOKEN` in
   `infra/prometheus/secrets/metrics-scrape-token`. A deployed API answers 503
   to `/metrics` until the token is set.
2. Set `REDIS_ADDR` to the Redis the API actually uses. It has no default, because
   the old default watched the compose-local Redis whatever `REDIS_URL` said.
3. Set `PROOVRA_ENVIRONMENT`, `PROOVRA_ALERT_WEBHOOK_URL` and
   `GRAFANA_ADMIN_PASSWORD`.
4. Start it:

```
docker compose -p proovra-monitoring --env-file /opt/proovra/app/.env \
  -f infra/docker/docker-compose.monitoring.yml up -d
```

`PROOVRA_PROD_NETWORK` overrides the network if the production project is not
called `docker`. Check `docker compose ls`: there is exactly one API.

## Proof of delivery

Exercised against a disposable stack with a synthetic target standing in for
the API — deliberately NOT the real API, because `services/api/.env` holds
production credentials and booting it locally would reach production.

1. Prometheus scraped the synthetic target: `up{job="proovra-api"} = 1`.
2. All 32 rules provisioned and evaluated: 32 `inactive`.
3. The target was killed. `up` went to 0, the rule moved to `pending`, then
   `firing`, and the webhook receiver recorded:

```
2026-09-24T02:24:38.025Z  status=firing  alerts=1  receiver=proovra-oncall
   - API down | critical | PROOVRA API is not responding to scrapes.
```

4. `Redis unavailable` delivered separately, via the NoData→Alerting policy,
   because no redis-exporter runs in the disposable stack.
5. The target was restored and the **recovery** notification arrived:
   `API down -> resolved` at 02:26:38.
6. `Redis unavailable` then repeated at roughly five-minute intervals, which
   is `repeat_interval` doing its job rather than a duplicate-delivery bug.

The ten deliveries were taken from the receiver's own log, not a
transcription.

### The cold-start measurement

| | deliveries on a start with nothing scraped yet |
|---|---|
| before the `noDataState` policy | **21** |
| after | **0** |

## What this does NOT prove

* **No production destination is configured.** `PROOVRA_ALERT_WEBHOOK_URL` is
  deliberately without a default and the compose file refuses to start Grafana
  without it — a placeholder would provision cleanly and swallow every alert.
  The owner supplies the real destination.
* **The `traces_spanmetrics_*` rules cannot evaluate in this stack.** Four
  rules query metrics produced by an OpenTelemetry collector's spanmetrics
  connector, and nothing deploys one. They are `noDataState: OK`, so they are
  silent rather than noisy — silent is the honest state for a rule whose data
  source does not exist, but it is not coverage.
* **It has never run against the real API.** The exposition format and the
  `/metrics` bearer-token gate were read from source, not exercised.

## The protected `/metrics` endpoint: required deployment configuration (OA-11)

`GET /metrics` on the API is the only thing Prometheus scrapes, and it is
closed by default. This is the intended behaviour and must not be changed to
make a 503 go away:

| API configuration | `GET /metrics` without credentials | with `Authorization: Bearer <token>` |
|---|---|---|
| `METRICS_SCRAPE_TOKEN` unset, deployed environment | `503 METRICS_SCRAPE_TOKEN_NOT_CONFIGURED` | `503` (nothing to compare against) |
| `METRICS_SCRAPE_TOKEN` set, shorter than 16 characters | `503 METRICS_SCRAPE_TOKEN_TOO_WEAK` | `503` |
| `METRICS_SCRAPE_TOKEN` set, 16 characters or more | `401 unauthorized` | `200`, Prometheus exposition |
| unset, unambiguous development or test environment | `200` | `200` |

Never expose `/metrics` publicly, never proxy it without the bearer token, and
never set a short token to "get it working".

### What the deployment needs

Both are protected deployment settings. Neither is created by the application,
by a release, or in a chat; the owner sets them on the host.

1. **`METRICS_SCRAPE_TOKEN`** in the API's environment file (the one
   `docker-compose.prod.yml` reads): a random value of 16 characters or more.
   The same value goes in `infra/prometheus/secrets/metrics-scrape-token` for
   the scraper (step 1 of "On the host" above). The API reads it at request
   time; recreate the API container after changing the env file.
2. **`OPS_ALERT_WEBHOOK_URL`** in the same file: the receiver's webhook address
   for the API's own alerts (the outage watchdog: worker down, restart loop,
   backup / off-host copy / restore drill missing, disk low). Without it every
   such alert is dropped without being sent. `OPS_ALERT_WEBHOOK_FORMAT`
   (`auto | discord | slack | generic`) overrides receiver detection. This is a
   different setting from Grafana's `PROOVRA_ALERT_WEBHOOK_URL` above; the two
   may point at the same receiver.

A missing value is a **deployment prerequisite**, not something the code can
supply. Until both are set, external monitoring is not possible and outage
alerts reach nobody.

### How to check, without reading a secret

* Console: **Platform admin → System health → Monitoring readiness**
  (`GET /v1/admin/platform/monitoring`, platform administrators only). It shows
  the metrics endpoint's configuration and what an unauthenticated request
  gets, the outage watchdog's last evaluation and the signals it holds, and
  whether an alert channel is configured. It lists each missing setting under
  "Deployment prerequisites outstanding". It never shows a token or an address.
* From outside: `curl -s -o /dev/null -w '%{http_code}\n' https://<api-host>/metrics`
  must print `401` once the token is set (and `503` before). `200` without a
  token on a deployed host is a fault.
* Alert delivery: `services/api/src/scripts/ops-alert-delivery-test.ts` sends a
  synthetic alert and recovery through the same transport the watchdog uses and
  reads them back. It posts to the real receiver, so the owner runs it.

### What the console does and does not claim

* "Protected by a scrape token" means the endpoint is configured so a scraper
  can attach. Whether one is attached is **not measured** by the API.
* The watchdog is "Healthy" only when it recorded an evaluation in the last 15
  minutes (it runs with the five-minute platform maintenance sweep) and holds
  no signal. No recorded evaluation is "Not measured"; an old one is "Stale";
  an unreadable or unanswering state store is "Unavailable". The read is
  bounded, so a Redis that accepts the connection and never answers cannot hang
  the page.
* Alert delivery is "Healthy" only when this API process saw the receiver
  accept its most recent alert within 24 hours. "Configured" with nothing sent
  is "Not measured". A receiver's acceptance is not proof that anyone read it.
