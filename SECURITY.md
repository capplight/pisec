# Security

Pisec keeps your whole AI chat history in one place, so it is a target. Please report
vulnerabilities privately via GitHub Security Advisories of this repository (not public issues).

## Threat model (v0.1)
| Threat | Protection now | Planned |
|---|---|---|
| A malicious web page calls the local server (`127.0.0.1`) | Listens on loopback only; random token required in the `X-Pisec-Token` header for every API call (a custom header forces a CORS preflight, which is refused); the page itself needs the token or a `SameSite=Strict` cookie; no CORS headers; CSP; `frame-ancestors 'none'` | — |
| DNS rebinding | `Host` header must be `127.0.0.1:<port>` or `localhost:<port>` | — |
| Personal data leaking to a cloud AI via MCP or "copy context" | Regex PII filter on by default: e-mails, phones, cards (Luhn), API keys/secrets | Stop-word list, local NER for names |
| Malware on the computer reads the archive | Not protected: the archive is not encrypted. Use full-disk encryption | Password-encrypted archive and backups (stage 4) |
| Malicious zip (zip bomb, path traversal) | Entries are read in memory only, never extracted to disk by name; attachments are stored by sha256 | Size limits per entry |
| Real data committed to the repo | `scripts/guard-real-data.ts` in CI, fixtures are generated | gitleaks in CI |
| Network exfiltration by the program itself | No outgoing network code; a test traps all network APIs during the full flow | — |

MCP tools are read-only. `pisec connect claude-desktop` writes a timestamped backup before
changing the Claude Desktop config and refuses to touch an invalid config file.
