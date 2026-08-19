# github/ — GitHub account integration

One connected GitHub account, and the repositories it can reach turned into local working copies an agent session can edit. The token lives in the credential seam; the domain owns no session state and performs no model request.

| Package | Role | ctx key |
|---|---|---|
| [`github/`](github/README.md) | Device-flow connection, repo listing, working-copy provisioning | `ctx.github` |

The subsystem reference — the device flow, the stored token, provisioning and its failures — is [docs/subsystems/github.md](../../docs/subsystems/github.md).
