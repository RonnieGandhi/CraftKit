# @craftkit/webhook-inspector

A local webhook receiver and inspector. Captures are stored as redacted JSON in `.craftkit/webhooks` and should not be committed.

```sh
craftkit webhook listen                         # http://127.0.0.1:8787
craftkit webhook listen --port 9000 --method POST,PUT --path '/hooks/*' --status 204
craftkit webhook list --limit 20 --method POST
craftkit webhook show <id>
craftkit webhook replay <id> --target http://127.0.0.1:3000/hooks/incoming
```

Listening is loopback-only. `--method` is an allowlist; nonmatching methods receive 405. `--path` accepts an exact path or a prefix ending in `*`; nonmatching paths receive 404. Captures include an ISO timestamp, method, path/query, headers, body and configured response status. Request bodies default to 64 KiB and oversized requests receive 413 rather than being stored. The 100 most recent captures are retained by default.

Authorization, cookies, API keys, common token/password/secret body fields and recognizable inline secrets are redacted. Use `--redact-header` and `--redact-field` for application-specific fields. Replay requires an explicit absolute HTTP(S) target, has a bounded timeout/response body limit, and does not follow redirects. Redacted values cannot be recovered during replay.

Programmatic exports include `startWebhookListener`, `listWebhooks`, `loadWebhook`, `replayWebhook`, and `registerWebhook`. A listener's `close()` method gracefully stops it in tests or embedding applications.
