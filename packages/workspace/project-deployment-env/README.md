# @deepseek-ai/dsh-project-deployment-env

The Consumer half of workspace deployment variables: what a workspace stored through [`ctx.projectDeployment`](../project-deployment/README.md) reaches the environment of every shell command its sessions run.

The package registers one ordinary-environment contributor on [`ctx.shellEnv`](../../shell/shell-env/README.md) and nothing else. It has no configuration: which variables reach a command is the workspace's answer, not a deployment's.

## What it resolves

Which workspace a command belongs to is read from the calling session, on the same terms the remote-execution target is. A session inside a workspace receives exactly that workspace's variables; a session inside none — a subagent run outside any workspace, a tool call with no agent — receives nothing.

Values are resolved on every call rather than cached, because that is the credential seam's contract: a value changed in the Deployment surface reaches the next command without a restart.

Every resolved value is also reported as a secret, so the shell tools redact it from captured output before the result is rendered or logged. The child process gets the real value — a command handed a masked one fails — while the transcript gets `••••••`.

## Composition

The contributor is only read by the model-facing shell tools that build a `ShellExecRequest`: [`dsh-tool-bash`](../../shell/tool-bash/README.md) and [`dsh-tool-pwsh`](../../shell/tool-pwsh/README.md). Mounting this package beside a composition that runs commands through anything else has no effect.

## Model Experience

Indirectly, through the shell tools: the variables become part of a command's environment, so a command that reads one behaves differently, while the injected values themselves are removed from every captured result before the model sees it.

#### KV Cache effect

Independent: no entry contributes request tokens, and the redacted result text is what the log and the next request carry, so nothing here can invalidate a reusable prefix.

## Known Limitations and Deferred Work

- **Persistent shells receive nothing** — [`dsh-tool-bash-persistent`](../../shell/tool-bash-persistent/README.md) and the terminal seam spawn one long-lived shell per agent rather than one process per call, and that seam carries no environment channel. A composition that runs commands through a persistent shell gets no workspace variables and no diagnostic saying so.
- **Redaction is exact-substring** — a value the command transformed before printing it (base64, URL-encoded, split across a line break) is not recognized, so a command that deliberately re-encodes a secret can still surface it.
- **One workspace per session** — the first workspace whose account holds the session supplies the variables; a session listed by two workspace records would silently take the first.
