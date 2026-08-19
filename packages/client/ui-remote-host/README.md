# dsh-client-ui-remote-host

Browser surfaces for the [`@deepseek-ai/dsh-remote-host`](../../remote-host/remote-host/README.md) domain: the **Sandbox Environments** entry (order 70) of the Settings `settings.section` list, and the execution-target step that occupies [ui-workspace](../ui-workspace/README.md)'s two execution-target holes. The Settings page owns the machines; the step chooses among them for the Workspace being added. The host domain is the only authority for stored configurations; this package holds no store and no session binding.

## Surface

- **Sandbox Environments.** A list of the configured machines, each showing its name, `user@host:port`, and whether its connection is currently verified — never a credential, which no result type this package receives could carry. **Add Sandbox** opens a form for the name, endpoint, login user, either a password or a PEM private key with an optional passphrase, and an optional remote working directory.
- **Save is earned, not offered.** The Save button stays disabled until a **Test Connection** with the values currently in the fields has passed, and editing any field the test covered withdraws that result. Renaming does not: nothing about a display name can make a machine unreachable. A passing test shows the remote's own `uname -sr` answer; a refusal is rendered beside the fields that produced it as "Failed to connect: …", with the reason the host classified. The host enforces the same rule on `create`, so this is the affordance for it rather than the enforcement of it.
- **Execution environment.** When a Workspace is added, the step asks where its agent commands run: **Local Machine** (the default) or **Remote Sandbox** with a list of the configured machines. It renders only where there is a choice — with nothing configured it answers `local` and draws nothing at all, which is what keeps adding a Workspace a one-step flow for every deployment that never configures a sandbox. A list that cannot be read is treated the same way: the operator gets the local default rather than a blocked add. Dismissing the step abandons the whole add, because adopting the directory under an unanswered target would silently pick one.
- **Configuring is not choosing.** The step picks among machines the Settings page owns; it never offers a second form that creates one.

## Composition

`apply` registers one `settings.section` entry, one execution-target step into each of the two holes, and one locale namespace (`remoteHost`). All are `ctx.effect()` registrations, so unloading the plugin removes every surface and frees the namespace — and empties both holes, which is exactly what makes the add-workspace flow skip the step. The pair installs through nested `slots.inject()` calls because either declaring ui-workspace entry may activate later or replace its declaration. The step carries no `locale:` declaration of its own — it renders inside another package's slot — so its copy arrives through the injected face. Every verb rides `ctx.remote.remoteHosts`, declared as an explicit `remote.remoteHosts` injection, so the surfaces load only once the generated Remote contribution is mounted.

## Model Experience

None, as the plugin is browser chrome: it registers a settings section, one flow occupant per hole, and one locale namespace, and every verb it drives is a host Remote call.

#### KV Cache effect

Independent: nothing these surfaces render or call reaches a model request, so they cannot invalidate a reusable prefix.

## Known Limitations and Deferred Work

- The Settings page adds and deletes configurations; revising a stored one (the host's `update`) has no surface yet, so changing a machine's address or credential means removing and re-adding it — and a Workspace pointing at the removed configuration then fails its commands.
- Removing a configuration is immediate and unconfirmed, and the page does not say which Workspaces referenced it.
- The execution-target step lists every configured machine without saying whether each is currently reachable; a machine that has gone down is discovered by the first command that fails.
- A Workspace's execution target is chosen once, at creation: neither this step nor the Settings page can move an existing Workspace between local and remote execution.
