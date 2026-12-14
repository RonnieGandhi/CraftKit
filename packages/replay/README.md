# @craftkit/replay

Record and inspect HTTP interactions without a hosted service. All recordings are local JSON files under `.craftkit/recordings` (which should remain ignored by version control).

## Commands

```sh
# One explicit outbound request; no listener needed
craftkit replay capture --target http://127.0.0.1:3000/health
craftkit replay capture --target https://api.example.test/items \
  --method POST --body '{"name":"demo","token":"will-be-redacted"}' \
  -H 'Content-Type: application/json'

# Or run a loopback proxy and point an existing local client at the printed URL
craftkit replay record --target https://api.example.test --listen-port 8788
curl http://127.0.0.1:8788/items

craftkit replay list
craftkit replay play <id>                    # uses the recorded target
craftkit replay play <id> --target https://api.example.test/items
craftkit replay compare <older-id> <newer-id>
```

`capture` is the one-shot capture command for a command/workflow that can make its own HTTP request. `record` provides localhost reverse-proxy capture for an existing client. The listener binds to `127.0.0.1` only. The target must always be an absolute HTTP(S) URL; credentials and fragments are rejected. Playback never follows redirects. An explicit override replaces the complete destination URL. Redacted credentials are never sent as real credentials; use a replacement `-H` header only when deliberately required.

Bodies default to a 64 KiB request/response limit, oversized responses stop at the boundary and preserve `bodyTruncated`, requests time out after 15 seconds, and storage is pruned to 100 recordings. Destinations are explicit trust decisions, not SSRF-protected input. Limits are configurable and bounded. Sensitive authorization, API-key and cookie headers, and password/token/secret JSON fields are redacted before persistence and output. Add names with `--redact-header` and `--redact-field`. Redaction is deliberately irreversible: playing a recording containing redacted headers does not recover original credentials; supply replacement headers explicitly with `-H` where needed.

Programmatic exports include `capture`, `startRecordingProxy`, `listRecordings`, `loadRecording`, `playRecording`, `compareRecordings`, `requestTarget`, and `registerReplay`.
